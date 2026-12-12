import { rebuildPatientArm } from "./scene/rebuildPatientArm";
import { buildFittedCuff } from "./scene/buildFittedCuff";
import { Scene } from "@babylonjs/core/scene";
import { Engine } from "@babylonjs/core/Engines/engine";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { SceneLoaderFlags } from "@babylonjs/core/Loading/sceneLoaderFlags";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node as SceneNode } from "@babylonjs/core/node";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { HavokPlugin } from "@babylonjs/core/Physics/v2/Plugins/havokPlugin";
import XR from "./scripts/xr";
import { removeAccessoryTrayFrame, raiseChairArmrest, posePatientRightArm } from "./scene/adjustChairAndPatientArm";
import { planPatientDressing } from "./scene/dressPatient";
import { buildSupplyProps } from "./scene/buildSupplyProps";
import { buildClinicalRoom } from "./scene/buildClinicalRoom";
import { clinicalLayout, teleportFloorBounds, type StationId } from "./scene/clinicalLayout";

const { patientStationOffset, supplyTableCenter, supplyPositions } = clinicalLayout;

// Bundle source models independently of the Editor-managed public/scene export.
const clinicalModelUrls = {
	"hospital_examination_and_treatment_chair.glb": new URL("../assets/Models/hospital_examination_and_treatment_chair.glb", import.meta.url).href,
	"sphygmomanometer_low_poly.glb": new URL("../assets/Models/sphygmomanometer_low_poly.glb", import.meta.url).href,
	"rigged_stethoscope.glb": new URL("../assets/Models/rigged_stethoscope.glb", import.meta.url).href,
	"hand_sanitizer.glb": new URL("../assets/Models/hand_sanitizer.glb", import.meta.url).href,
	"sitting_mannequin.glb": new URL("../assets/Models/sitting_mannequin.glb", import.meta.url).href,
};

import HavokPhysics from "@babylonjs/havok";

import "@babylonjs/core/Loading/loadingScreen";
import "@babylonjs/core/Loading/Plugins/babylonFileLoader";

import "@babylonjs/core/Cameras/camera";
import "@babylonjs/core/Collisions/collisionCoordinator";

import "@babylonjs/core/Meshes/groundMesh";

import "@babylonjs/core/Lights/directionalLight";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent";
import "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";

import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import "@babylonjs/core/Materials/standardMaterial";
import "@babylonjs/core/Materials/imageProcessingConfiguration";
import "@babylonjs/core/Materials/Node/Blocks";

import "@babylonjs/core/XR/features/WebXRDepthSensing";

import "@babylonjs/core/Rendering/depthRendererSceneComponent";
import "@babylonjs/core/Rendering/prePassRendererSceneComponent";

import "@babylonjs/core/Helpers/sceneHelpers";

import "@babylonjs/core/Physics";

import "@babylonjs/materials/sky";
import "@babylonjs/materials/sky/sky.vertex";
import "@babylonjs/materials/sky/sky.fragment";

import "@babylonjs/core/Shaders/postprocess.vertex";
import "@babylonjs/core/Shaders/rgbdDecode.fragment";
import "@babylonjs/core/Shaders/pbr.vertex";
import "@babylonjs/core/Shaders/pbr.fragment";
import "@babylonjs/core/Shaders/shadowMap.vertex";
import "@babylonjs/core/Shaders/shadowMap.fragment";
import "@babylonjs/core/Shaders/lightProxy.vertex";
import "@babylonjs/core/Shaders/lightProxy.fragment";
import "@babylonjs/core/Shaders/default.vertex";
import "@babylonjs/core/Shaders/default.fragment";
import "@babylonjs/core/Shaders/color.fragment";
import "@babylonjs/core/Shaders/color.vertex"

import "@babylonjs/core/XR/features/WebXRHandTracking";

import "@babylonjs/loaders/glTF";

import { SimulationController } from "./simulation/SimulationController";
import type { DialogueTopic, GuidanceMode, InteractionEvent, ScenarioConfig, SessionState } from "./simulation/types";
import { StartMenu } from "./ui/StartMenu";
import { InteractionManager } from "./interaction/InteractionManager";

export class App {
	private _canvas: HTMLCanvasElement;
	private _engine: Engine | null = null;
	private _scene: Scene | null = null;
	private _simulation: SimulationController | null = null;
	private _interactionManager: InteractionManager | null = null;
	private _xr: XR | null = null;
	private _simulatedOffsetMs = 0;
	private _guidanceMode: GuidanceMode = "tutorial";
	/** Initial state of instruments that accepted actions move or hide. */
	private _movableItems: { node: TransformNode; parent: SceneNode | null; position: Vector3; rotation: Vector3; enabled: boolean }[] = [];
	private _menu: StartMenu | null = null;
	private _loading = false;
	private _disposed = false;
	private _handleResize = (): void => { this._engine?.resize(); };

	public constructor() {
		// The start menu owns the loading feedback; Babylon's global overlay can
		// remain visible while a scene waits for every resource to become ready.
		SceneLoaderFlags.ShowLoadingScreen = false;
		const canvasElement = document.getElementById("canvas") as HTMLCanvasElement;
		if (!canvasElement) {
			throw new Error("Canvas element not found");
		}
		this._canvas = canvasElement;
	}

	public init(): void {
		const root = document.getElementById("interface");
		if (!root) throw new Error("Interface element not found");
		this._menu = new StartMenu(root, this._canvas, {
			start: (config, mode) => this.startSimulation(config, mode),
			restart: () => this.restartSimulation(),
			back: () => this.returnToMenu(),
			moveToStation: station => this.moveToStation(station),
		});
		window.addEventListener("resize", this._handleResize);
	}

	public getSimulationSnapshot(): SessionState | null {
		return this._simulation?.getSnapshot() ?? null;
	}

	public getCurrentSimulationAction() {
		return this._simulation?.getCurrentAction() ?? null;
	}

	public isPressureDeflationActive(): boolean {
		return this._simulation?.isDeflationActive() ?? false;
	}

	public isPressureDeflationPaused(): boolean {
		return this._simulation?.isDeflationPaused() ?? false;
	}

	public togglePressureDeflation(): void {
		this._simulation?.toggleDeflationPause(this.getSimulatedTime());
		this._interactionManager?.refreshGuidance();
	}

	public advanceSimulatedTime(ms: number): void {
		this._simulatedOffsetMs += ms;
	}

	public getSimulatedTime(): number {
		return performance.now() + this._simulatedOffsetMs;
	}

	/** Vibrates the XR controllers, when the learner uses them instead of tracked hands. */
	public pulseHaptics(intensity: number, durationMs: number): void {
		this._xr?.pulseHaptics(intensity, durationMs);
	}

	public getInteractionManager(): InteractionManager | null {
		return this._interactionManager;
	}

	// Future scene adapters submit validated interactions through this entry point.
	public dispatchSimulationEvent(event: InteractionEvent) {
		if (this._loading || !this._simulation) return null;
		const result = this._simulation.dispatch(event);
		if (result && result.accepted) {
			this._interactionManager?.refreshGuidance();
		}
		return result;
	}

	/** Quiet rest the unguided dialogue waits for, covering any recent intake or exercise the patient reported. */
	public getRequiredRestMs(): number {
		return this._simulation?.getRequiredRestMs() ?? 300_000;
	}

	public dispatchLateralDialogue(topicId: DialogueTopic) {
		if (this._loading || !this._simulation) return null;
		const result = this._simulation.dispatchLateralDialogue(topicId);
		if (result && result.accepted) {
			this._interactionManager?.refreshGuidance();
		}
		return result;
	}

	public getCommunicationEvaluation() {
		return this._simulation?.getCommunicationEvaluation() ?? [];
	}

	public getGuidanceMode(): GuidanceMode {
		return this._guidanceMode;
	}

	public async startSimulation(config: ScenarioConfig, mode: GuidanceMode = this._guidanceMode): Promise<void> {
		if (this._loading || this._disposed) throw new Error("A sessão não pode ser iniciada agora.");
		this._loading = true;
		this._clearSession();
		this._guidanceMode = mode;
		try {
			this._simulatedOffsetMs = 0;
			const simulation = new SimulationController(config, () => this.getSimulatedTime(), true, mode === "tutorial");
			if (!this._engine) {
				this._engine = new Engine(this._canvas, true, {
					stencil: true, antialias: true, audioEngine: true,
					adaptToDeviceRatio: true, disableWebGL2Support: false,
					useHighPrecisionFloats: true, powerPreference: "high-performance",
					failIfMajorPerformanceCaveat: false,
				});
			}
			this._scene = new Scene(this._engine);
			await this._handleLoad(config);
			// Clear a loading UI that may have been opened before the flag took effect
			// (for example during hot reload), before the session canvas is revealed.
			this._engine.hideLoadingUI();
			if (this._disposed) throw new Error("A aplicação foi encerrada.");
			this._simulation = simulation;
			this._interactionManager = new InteractionManager(this._scene, this);
			this._xr?.setStethoscopeInteractionHandlers(
				() => this._interactionManager?.canGrabStethoscope() ?? false,
				position => this._interactionManager?.handleStethoscopeRelease(position) ?? false,
				position => this._interactionManager?.handleHandGrabInteraction(position) ?? false
			);
			this._xr?.setInstrumentHandHandlers(
				frame => this._interactionManager?.handleInstrumentHandFrame(frame) ?? false,
				handId => this._interactionManager?.handleInstrumentHandLost(handId),
			);
			this._engine.runRenderLoop(() => {
				const now = this.getSimulatedTime();
				this._simulation?.advancePressure(now);
				if (this._simulation) this._interactionManager?.updatePressureDisplay(this._simulation.getCuffPressure());
				this._scene?.render();
			});
			// The menu reveals the canvas after this promise settles.
			requestAnimationFrame(this._handleResize);
		} catch (error) {
			this._clearSession();
			throw error;
		} finally {
			this._engine?.hideLoadingUI();
			this._loading = false;
		}
	}

	/**
	 * Restarts the session in place, keeping the loaded scene so an immersive
	 * session continues. Used by the restart panel on the wall.
	 */
	public completeSpokenDialogue(topic: "identify-patient" | "check-readiness" | "explain-and-rest" | "inform-patient"): boolean {
		return this._simulation?.completeSpokenDialogue(topic) ?? false;
	}

	public resetSession(mode: GuidanceMode = this._guidanceMode): void {
		if (this._loading || !this._simulation || !this._scene) return;
		const config = this._simulation.getSnapshot().config;
		this._guidanceMode = mode;
		this._simulatedOffsetMs = 0;
		this._interactionManager?.dispose();
		for (const item of this._movableItems) {
			item.node.setParent(item.parent as TransformNode | null);
			item.node.position.copyFrom(item.position);
			item.node.rotation.copyFrom(item.rotation);
			item.node.setEnabled(item.enabled);
		}
		this._simulation = new SimulationController(config, () => this.getSimulatedTime(), true, mode === "tutorial");
		this._interactionManager = new InteractionManager(this._scene, this);
		this._menu?.showActiveSession(config.patient.name, mode);
	}

	public async restartSimulation(): Promise<void> {
		const config = this._simulation?.getSnapshot().config;
		if (!config) throw new Error("Nenhuma sessão ativa para reiniciar.");
		await this.startSimulation(config);
	}

	public async returnToMenu(): Promise<void> {
		if (this._loading) return;
		if (this._xr) {
			try {
				await this._xr.exit();
			} catch (error) {
				console.warn("Falha ao sair do modo XR:", error);
			}
		}
		this._clearSession();
		this._menu?.showMenu();
	}

	private _clearSession(): void {
		this._engine?.stopRenderLoop();
		this._interactionManager?.dispose();
		this._interactionManager = null;
		this._xr = null;
		this._movableItems = [];
		this._simulatedOffsetMs = 0;
		this._scene?.dispose();
		this._scene = null;
		this._simulation = null;
	}

	private async _handleLoad(config: ScenarioConfig): Promise<void> {
		if (!this._engine || !this._scene) {
			return;
		}

		const scene = this._scene;
		const havok = await HavokPhysics();
		if (scene.isDisposed) throw new Error("O carregamento foi interrompido.");
		const physicsPlugin = new HavokPlugin(true, havok);
		physicsPlugin.setVelocityLimits(200, 100);
		scene.enablePhysics(new Vector3(0, -9.81, 0), physicsPlugin);

		// Clinical background color and lighting
		scene.clearColor = new Color4(0.92, 0.94, 0.93, 1.0);

		const fill = new HemisphericLight("clinical-fill", new Vector3(0, 1, 0), scene);
		fill.intensity = 0.9;
		fill.groundColor = Color3.FromHexString("#83998B");

		const dirLight = new DirectionalLight("clinical-dir-light", new Vector3(-0.4, -1, -0.5), scene);
		dirLight.intensity = 0.5;

		const clipboard = buildClinicalRoom(scene);
		const desktopY = clinicalLayout.supplyTable.height;

		// Load clinical examination and treatment chair
		const chair = await this._loadModel(
			"hospital_examination_and_treatment_chair.glb",
			"treatment-chair-root",
			clinicalLayout.chair.scale,
			Vector3.FromArray(clinicalLayout.chair.position),
			clinicalLayout.chair.rotationY,
			"chair"
		);

		// Meshes are grouped by material: 2, 3, 10, and 11 include chair structure.
		// Hide the unused accessory tray and its contents. The measured cuff is already fitted.
		for (const id of [4, 5, 6, 7, 8, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]) {
			scene.getMeshByName(`chair_Object_${id}`)?.setEnabled(false);
		}
		const chairBounds = chair.getHierarchyBoundingVectors(true, mesh => mesh.isEnabled());
		chair.position.y -= chairBounds.min.y;
		removeAccessoryTrayFrame(chair);
		raiseChairArmrest(chair);

		// Enable physical collision detection on all active chair meshes
		for (const mesh of chair.getChildMeshes()) {
			if (mesh.isEnabled()) {
				mesh.checkCollisions = true;
			}
		}

		// Load patient mannequin seated on the examination chair with arm at heart level
		const patient = await this._loadModel(
			"sitting_mannequin.glb",
			"patient-root",
			clinicalLayout.patient.scale,
			Vector3.FromArray(clinicalLayout.patient.position),
			clinicalLayout.patient.rotationY,
			"patient"
		);
		// Classify the clothing regions on the original vertices, before the arm is re-posed.
		const dressing = planPatientDressing(scene, patient);
		posePatientRightArm(patient);
		for (const mesh of patient.getChildMeshes()) {
			mesh.checkCollisions = true;
			mesh.metadata = { assetId: "patient", logicalTarget: "patient" };
		}
		// Apply clothing materials to the posed body so they move with it.
		dressing?.dress();
		rebuildPatientArm(patient);

		const trayTopY = desktopY + 0.02;

		// Load instruments onto the consultation desk / tray
		const sphygmo = await this._loadModel(
			"sphygmomanometer_low_poly.glb",
			"sphygmo-root",
			0.11,
			Vector3.Zero(),
			0,
			"sphygmo"
		);
		const stethoscope = await this._loadModel(
			"rigged_stethoscope.glb",
			"stethoscope-root",
			1.0,
			Vector3.Zero(),
			Math.PI / 4,
			"stethoscope"
		);
		const sanitizer = await this._loadModel(
			"hand_sanitizer.glb",
			"sanitizer-root",
			0.0004,
			Vector3.Zero(),
			clinicalLayout.sanitizerRotationY,
			"sanitizer"
		);

		this._placeModelOnSurface(sphygmo, new Vector3(supplyTableCenter[0], trayTopY, supplyTableCenter[1]), "gauge");
		this._placeModelOnSurface(stethoscope, new Vector3(supplyPositions.stethoscope[0], trayTopY, supplyPositions.stethoscope[1]), "stethoscope");
		this._placeModelOnSurface(sanitizer, new Vector3(supplyPositions.sanitizer[0], desktopY, supplyPositions.sanitizer[1]), "hygiene-station");

		// Alcohol 70% and cotton for the stethoscope.
		buildSupplyProps(scene, trayTopY);

		// Teleport only onto the room interior.
		const teleportArea = teleportFloorBounds();
		const teleportFloor = CreateGround("teleport-floor", {
			width: teleportArea.maxX - teleportArea.minX,
			height: teleportArea.maxZ - teleportArea.minZ,
		}, scene);
		teleportFloor.position.set(
			(teleportArea.minX + teleportArea.maxX) / 2,
			0.005,
			(teleportArea.minZ + teleportArea.maxZ) / 2
		);
		teleportFloor.visibility = 0;
		teleportFloor.isPickable = false;

		const tray = CreateBox("tray", { width: clinicalLayout.supplyTray.width, height: 0.02, depth: clinicalLayout.supplyTray.depth }, scene);
		tray.position.set(clinicalLayout.supplyTray.x, desktopY + 0.01, supplyTableCenter[1]);
		tray.metadata = { assetId: "tray", logicalTarget: "tray" };
		const trayMat = new PBRMaterial("tray-material", scene);
		trayMat.albedoColor = new Color3(0.92, 0.94, 0.96);
		trayMat.metallic = 0.85;
		trayMat.roughness = 0.25;
		tray.material = trayMat;
		tray.isPickable = true;

		const armL = CreateSphere("patient-forearm-esquerdo", { diameter: 0.15 }, scene);
		armL.position.fromArray(clinicalLayout.anchors.forearm.esquerdo);
		armL.visibility = 0;
		armL.isPickable = true;
		armL.metadata = { assetId: "patient-forearm-esquerdo", logicalTarget: "patient-arm", arm: "esquerdo" };

		const armR = CreateSphere("patient-forearm-direito", { diameter: 0.15 }, scene);
		armR.position.fromArray(clinicalLayout.anchors.forearm.direito);
		armR.visibility = 0;
		armR.isPickable = true;
		armR.metadata = { assetId: "patient-forearm-direito", logicalTarget: "patient-arm", arm: "direito" };

		const wristL = CreateSphere("patient-wrist-esquerdo", { diameter: 0.12 }, scene);
		wristL.position.fromArray(clinicalLayout.anchors.wrist.esquerdo);
		wristL.visibility = 0;
		wristL.isPickable = true;
		wristL.metadata = { assetId: "patient-wrist-esquerdo", logicalTarget: "patient-wrist", arm: "esquerdo" };

		const wristR = CreateSphere("patient-wrist-direito", { diameter: 0.12 }, scene);
		wristR.position.fromArray(clinicalLayout.anchors.wrist.direito);
		wristR.visibility = 0;
		wristR.isPickable = true;
		wristR.metadata = { assetId: "patient-wrist-direito", logicalTarget: "patient-wrist", arm: "direito" };
		const selectedArmAnchor = config.arm === "esquerdo" ? armL : armR;
		const selectedWristAnchor = config.arm === "esquerdo" ? wristL : wristR;

		const cuffSleeve = buildFittedCuff(scene, patient);

		// Translate the complete, already posed patient station as one assembly.
		// Pose helpers intentionally run before this because they inspect source coordinates.
		const patientStation = new TransformNode("patient-station-root", scene);
		for (const node of [chair, patient, armL, armR, wristL, wristR, cuffSleeve]) {
			node?.setParent(patientStation);
		}
		patientStation.position.set(...patientStationOffset);
		patientStation.computeWorldMatrix(true);
		for (const node of patientStation.getChildMeshes()) node.computeWorldMatrix(true);
		patient.computeWorldMatrix(true);
		const camera = new UniversalCamera("clinical-camera", Vector3.FromArray(clinicalLayout.spawn.position), scene);
		camera.setTarget(Vector3.FromArray(clinicalLayout.spawn.lookAt));
		camera.speed = 0.45;
		camera.inertia = 0.25;
		camera.minZ = 0.025;
		camera.maxZ = 40;
		camera.checkCollisions = true;
		camera.ellipsoid.set(0.18, 0.5, 0.18);
		camera.keysUp = [87, 38]; camera.keysDown = [83, 40];
		camera.keysLeft = [65, 37]; camera.keysRight = [68, 39];
		camera.keysUpward = []; camera.keysDownward = [];
		scene.activeCamera = camera;

		const eyeHeight = camera.position.y;
		camera.onAfterCheckInputsObservable.add(() => {
			if (scene.activeCamera !== camera) return;
			camera.position.y = eyeHeight;
			const horizLen = Math.hypot(camera.cameraDirection.x, camera.cameraDirection.z);
			if (horizLen > 0.0001) {
				const totalMag = camera.cameraDirection.length();
				const scale = totalMag / horizLen;
				camera.cameraDirection.x *= scale;
				camera.cameraDirection.z *= scale;
			}
			camera.cameraDirection.y = 0;
		});
		camera.attachControl();

		scene.metadata = {
			clinicalRoom: {
				version: 1,
				units: "meters",
				status: "runtime-room",
				anchors: [
					{ name: "hygiene-station", position: [supplyPositions.sanitizer[0], desktopY + 0.12, supplyPositions.sanitizer[1]], logicalTarget: "hygiene-station" },
					{ name: "soap-dispenser", position: clinicalLayout.soapDispenser, logicalTarget: "hygiene-station" },
					{ name: "record", position: clipboard.getAbsolutePosition().asArray(), logicalTarget: "record" },
					{ name: "table", position: [supplyTableCenter[0], desktopY, supplyTableCenter[1]], logicalTarget: "table" },
					{ name: "treatment-chair", position: patient.getAbsolutePosition().asArray(), logicalTarget: "patient" },
					{ name: "tray", position: tray.position.asArray(), logicalTarget: "tray" },
					{ name: "sphygmomanometer", position: sphygmo.getAbsolutePosition().asArray(), logicalTarget: "gauge" },
					{ name: "sanitizer", position: sanitizer.getAbsolutePosition().asArray(), logicalTarget: "hygiene-station" },
					{ name: "stethoscope", position: stethoscope.getAbsolutePosition().asArray(), logicalTarget: "stethoscope" },
					{ name: "patient-arm", position: selectedArmAnchor.getAbsolutePosition().asArray(), logicalTarget: "patient-arm" },
					{ name: "patient-wrist", position: selectedWristAnchor.getAbsolutePosition().asArray(), logicalTarget: "patient-wrist" },
				],
			},
			scripts: [{ enabled: true, key: "scripts/xr.ts", _id: "clinical-room-xr", debugOnly: false }],
		};

		this._movableItems = [sphygmo, stethoscope].map(node => ({
			node,
			parent: node.parent,
			position: node.position.clone(),
			rotation: node.rotation.clone(),
			enabled: node.isEnabled(false),
		}));

		// Initialize WebXR (hand tracking, teleportation, motion controllers)
		this._xr = new XR(scene);
		await this._xr.onStart();
	}

	private _placeModelOnSurface(root: TransformNode, center: Vector3, logicalTarget: string): void {
		const bounds = root.getHierarchyBoundingVectors(true);
		root.position.addInPlace(new Vector3(
			center.x - (bounds.min.x + bounds.max.x) / 2,
			center.y - bounds.min.y,
			center.z - (bounds.min.z + bounds.max.z) / 2,
		));
		for (const mesh of root.getChildMeshes()) {
			mesh.metadata = { ...mesh.metadata, assetId: root.name, logicalTarget };
			mesh.computeWorldMatrix(true);
		}
	}

	private async _loadModel(
		fileName: keyof typeof clinicalModelUrls,
		rootName: string,
		scale: number,
		position: Vector3,
		rotationY = 0,
		prefix = ""
	): Promise<TransformNode> {
		if (!this._scene) throw new Error("Scene not initialized");
		const prevMeshes = new Set(this._scene.meshes);
		await SceneLoader.AppendAsync("", clinicalModelUrls[fileName], this._scene, undefined, ".glb");
		const newMeshes = this._scene.meshes.filter(m => !prevMeshes.has(m) && m.name !== "__root__");
		const gltfRoot = this._scene.getMeshByName("__root__");
		const rootNode = new TransformNode(rootName, this._scene);
		if (gltfRoot) {
			const children = [...gltfRoot.getChildren()];
			for (const child of children) {
				if (child instanceof TransformNode) {
					child.setParent(rootNode);
				} else {
					child.parent = rootNode;
				}
			}
			gltfRoot.dispose();
		}
		rootNode.scaling.scaleInPlace(scale);
		rootNode.position.copyFrom(position);
		rootNode.rotation.y = rotationY;

		for (const mesh of newMeshes) {
			if (prefix) mesh.name = `${prefix}_${mesh.name}`;
			mesh.isPickable = true;
		}
		return rootNode;
	}

	public moveToStation(station: StationId): void {
		if (!this._scene) return;
		const camera = this._scene.activeCamera;
		const target = station === "direito" ? clinicalLayout.measurementDesktopView : clinicalLayout.stations[station];
		if (!camera || !target) return;
		if (camera instanceof UniversalCamera) {
			camera.position.fromArray(target.position);
			camera.setTarget(Vector3.FromArray(target.lookAt));
		}
	}

	public dispose(): void {
		this._disposed = true;
		window.removeEventListener("resize", this._handleResize);
		this._menu?.dispose();
		this._clearSession();
		this._engine?.dispose();
		this._engine = null;
	}
}

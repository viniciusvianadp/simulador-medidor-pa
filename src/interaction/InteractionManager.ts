import dialoguePhrases from "./dialoguePhrases.json";
import { DialogueAudio } from "./DialogueAudio";
import { naturalIdentity, naturalPatient, naturalProfessional } from "./dialogueNatural";
import { patientCases } from "../simulation/patientCases";
import { HandInstruments, type InstrumentHandFrame } from "./HandInstruments";
import { connectCuffInstrument } from "../scene/connectCuffInstrument";
import { Scene } from "@babylonjs/core/scene";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { WebXRCamera } from "@babylonjs/core/XR/webXRCamera";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { PointerEventTypes, PointerInfo } from "@babylonjs/core/Events/pointerEvents";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Nullable } from "@babylonjs/core/types";
import type { App } from "../App";
import { splitSphygmomanometer } from "../scene/splitSphygmomanometer";
import { ChestpieceVisual } from "../scene/ChestpieceVisual";
import { clinicalLayout, type StationId } from "../scene/clinicalLayout";
import { SimulationAudio } from "./SimulationAudio";
import { PatientReactions } from "../scene/PatientReactions";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
// Side effect: mesh.renderOverlay needs the outline renderer component.
import "@babylonjs/core/Rendering/outlineRenderer";
import { RestartPanel } from "./RestartPanel";
import { renderDebriefHtml, timingLabel } from "./debriefView";
import { buildDebrief, type DebriefReport } from "../simulation/debrief";
import { auscultatoryScenario } from "../simulation/auscultatoryScenario";
import { clinicalParameters, eligibleCuffs, requiredMaterials } from "../simulation/clinicalParameters";
import type { ActionDefinition, CommunicationRecord, DialogueTopic, InteractionEvent, MeasurementRecord, SessionState, StepDefinition } from "../simulation/types";
import { readinessObservationKeys } from "../simulation/readiness";

interface TargetMeta {
	label: string;
	icon: string;
	station: StationId;
}

const targetInfo: Record<string, TargetMeta> = {
	"hygiene-station": { label: "Dispensador de Higiene das Mãos", icon: "🧴", station: "mesa" },
	"stethoscope": { label: "Estetoscópio", icon: "🩺", station: "mesa" },
	"tray": { label: "Bandeja de Instrumentos", icon: "📥", station: "mesa" },
	"patient": { label: "Paciente", icon: "👤", station: "cadeira" },
	"patient-arm": { label: "Braço do Paciente", icon: "💪", station: "direito" },
	"patient-wrist": { label: "Pulso Radial", icon: "✋", station: "direito" },
	"cuffs": { label: "Manguitos na Bandeja", icon: "🩹", station: "cadeira" },
	"cuff": { label: "Manguito de Pressão no Braço", icon: "🩹", station: "direito" },
	"gauge": { label: "Manômetro Aneroide", icon: "⏱️", station: "mesa" },
	"measuring-tape": { label: "Fita Métrica", icon: "📏", station: "mesa" },
	"record": { label: "Prontuário no Balcão", icon: "📋", station: "prontuario" },
	"dialogue-trigger": { label: "Diálogo com o Paciente", icon: "💬", station: "cadeira" },
};

const spokenTopics = ["identify-patient", "check-readiness", "explain-and-rest", "inform-patient"] as const;
type SpokenTopic = typeof spokenTopics[number];

const unguidedHeadline = "Modo sem orientação";
const unguidedDetail = "Realize a próxima etapa do procedimento conforme o checklist.";

const pressureInteractionSteps = [
	"inflate-for-auscultation", "start-deflation", "identify-systolic", "identify-diastolic", "confirm-disappearance", "persistent-sounds",
];

/** Palpatory estimate actions during which the cuff is pumped and deflated (item 14). */
const valveActions = ["inflation-stopped", "deflation-started", "slow-deflation-performed", "estimation-air-released", "remaining-air-released"];
const palpatoryPressureActions = ["pulse-disappeared", "slow-deflation-performed", "pulse-reappearance-recorded", "estimation-air-released"];

/** Highest pressure the gauge shows; the palpatory inflation stops there. */
const maxGaugePressure = 300;

/** Radial pulse cue on the pressure board, left of the gauge (texture pixels, 768 × 512). */
const boardPulse = { x: 128, y: 180, labelY: 272 };

/** Meshes of rigged_stethoscope.glb, named by the loader as "<prefix>_<node>". */
const stethoscopeParts = {
	bell: ["stethoscope_Object_7"],
	earpiece: ["stethoscope_Object_9", "stethoscope_Object_11"],
} as const;
type StethoscopePart = keyof typeof stethoscopeParts;

/** Confirmations the guided mode adds to a correct palpation. */
const tutorialSuccessCues: Record<string, string> = {
	"radial-pulse-palpated": "Pulso radial palpável. Agora infle com a pera até ele desaparecer.",
	"cubital-artery-palpated": "Pulso braquial palpável na fossa cubital.",
};

/** Topics of the unguided dialogue panel; preparation is split into its three questions. */
const evaluationDialogueTopics: Array<{ id: DialogueTopic; title: string; short: string; description: string }> = [
	{ id: "identify-patient", title: "👤 Identificação do Paciente", short: "Identificação", description: "Apresentar-se e confirmar nome completo e data de nascimento." },
	{ id: "readiness-bladder", title: "🚻 Preparo: bexiga", short: "Preparo: bexiga", description: "Perguntar se a bexiga está vazia." },
	{ id: "readiness-exercise", title: "🏃 Preparo: exercício", short: "Preparo: exercício", description: "Perguntar sobre exercício, caminhada ou fisioterapia recentes." },
	{ id: "readiness-intake", title: "☕ Preparo: café, álcool, comida ou cigarro", short: "Preparo: café/fumo", description: "Perguntar sobre café, bebida alcoólica, alimentos ou tabaco recentes." },
	{ id: "explain-and-rest", title: "⏳ Orientações e Repouso", short: "Orientações", description: "Explicar o exame, orientar silêncio e aguardar o repouso." },
	{ id: "inform-patient", title: "📢 Comunicação de Resultados", short: "Informar valores", description: "Informar os valores de pressão aferidos ao paciente." },
];

/** Dialogue slate grid (texture pixels): two columns of three topic cells. */
const dialogueGrid = { top: 118, rowHeight: 72, rowGap: 12, columns: [28, 520], columnWidth: 476, close: { x: 840, y: 26, width: 156, height: 52 } };
/** Converts slate texture pixels (1024×512) to the slate's local metres (0.95 × 0.50). */
const slateLocal = (px: number, py: number): [number, number] => [(px / 1024 - 0.5) * 0.95, (0.5 - py / 512) * 0.5];

/** Fingertip touches: how close (m) and how long (ms) the index must stay on a site. */
const touchRadius = { wrist: 0.06, fossa: 0.05, cotton: 0.06, bell: 0.05, earpiece: 0.05 } as const;
const touchHoldMs = { wrist: 1000, fossa: 1000, cotton: 400, bell: 400, earpiece: 400 } as const;
type TouchSite = keyof typeof touchRadius;
/** An interactable this close (m) to a fingertip or palm is highlighted. */
const proximityRadius = 0.12;
/** Pressure board control row, in texture pixels (768 × 512 on a 0.54 × 0.36 surface). */
const boardRow = { top: 372, height: 112, left: 36, width: 696, gap: 16 };
/** Fingertip press on a board button: how close to the surface (m) counts as touching, and as hovering. */
const boardPressDepth = 0.015;
const boardHoverDepth = 0.07;
/** Pressure above the patient's systolic at which they complain about the cuff. */
const complaintMargin = 40;

export class InteractionManager {
	/** Chestpiece resting on the cubital fossa during auscultation (the real stethoscope is worn). */
	private _chestpiece: ChestpieceVisual;
	private _visualMotions: Array<{ node: TransformNode | Mesh; from: Vector3; to: Vector3; startedAt: number; duration: number }> = [];
	private _scene: Scene;
	private _app: App;
	private _arrowRoot: TransformNode | null = null;
	private _targetLerpPosition = new Vector3(0, 1.5, 0);
	private _xrSlateRoot: TransformNode | null = null;
	private _xrSlatePlane: Mesh | null = null;
	private _xrSlateTexture: DynamicTexture | null = null;
	private _xrConfirmationTarget: Mesh | null = null;
	private _xrInflateTarget: Mesh | null = null;
	private _xrDeflationPauseTarget: Mesh | null = null;
	private _xrPressureBoardRoot: TransformNode | null = null;
	private _xrPressureBoardTexture: DynamicTexture | null = null;
	/** Pickable button targets under the board's control row, reused for whichever controls it shows. */
	private _xrPressureBoardTargets: Mesh[] = [];
	private _xrPressureBoardControls: Array<{ label: string; logicalTarget: string }> = [];
	private _xrPressureBoardActive = false;
	private _xrPressureBoardInstruction = "";
	/** Board button each hand's fingertip is touching (-1 for none), so a press fires once. */
	private _boardPressByHand = new Map<string, number>();
	private _boardHoverByHand = new Map<string, number>();
	private _xrPressureBoardHover = -1;
	private _boardPressedAt = 0;
	private _xrPressureBoardLastPressure = Number.NaN;
	private _sphygmomanometerPositioned = false;
	private _instrumentControls: Mesh[] = [];
	private _valveFullyOpen = false;
	private _instrumentFeedback: { mesh: Mesh; rest: Vector3; rotation: Quaternion; startedAt: number } | null = null;
	private _cuffHoses: TransformNode | null = null;
	private _handInstruments: HandInstruments | null = null;
	private _xrDialogueTargets: Mesh[] = [];
	private _xrDialogueSkipTarget: Mesh | null = null;
	private _xrDialogueSkipRoot: TransformNode | null = null;
	private _xrDialogueSkipTexture: DynamicTexture | null = null;
	private readonly _skipTouches = new Set<string>();
	private _dialogueTriggerRoot: TransformNode | null = null;
	private _dialogueTriggerMesh: Mesh | null = null;
	private _guidanceCard: HTMLElement | null = null;
	private _dialogueOpen = false;
	private _speaking = false;
	private _spokenSubtitle = "";
	/** Line spoken just before the current one, shown dimmed above it on the dialogue slate. */
	private _previousSpokenLine = "";
	private _spokenSkipNotice = "";
	private _spokenSkipPending = false;
	private _spokenSkipNoticeTimeout: ReturnType<typeof setTimeout> | null = null;
	private _speechTimer: ReturnType<typeof setTimeout> | null = null;
	private _speechUtterance: SpeechSynthesisUtterance | null = null;
	private _cancelSpeech: (() => void) | null = null;
	private _slateRestPosition: Vector3 | null = null;
	private _slateRestRotation: Vector3 | null = null;
	private _lastDialogueText: string | null = null;
	private _disposed = false;
	private _audio = new SimulationAudio();
	private _dialogueAudio = new DialogueAudio();
	private _restartPanel: RestartPanel | null = null;
	private _pointerObserver: Nullable<Observer<PointerInfo>> = null;
	private _renderObserver: Nullable<Observer<Scene>> = null;
	private _feedbackTimeout: ReturnType<typeof setTimeout> | null = null;
	private _patientReactions: PatientReactions;
	/** Fingertip and palm of each tracked hand, refreshed every XR frame. */
	private _handPoints = new Map<string, { tip: Vector3 | null; palm: Vector3; seenAt: number }>();
	private _touchHold: { site: TouchSite; handId: string; startedAt: number } | null = null;
	/** Sites a hand must leave before it can hold them again, keyed "hand:site". */
	private _touchRearm = new Set<string>();
	private _touchRing: Mesh | null = null;
	private _touchRingTexture: DynamicTexture | null = null;
	private _touchRingDrawn = -1;
	/** Radial pulse felt during the palpatory estimate, beating on the wrist. */
	private _pulseIndicator: Mesh | null = null;
	/** The radial pulse is felt (cuff below the systolic) during the palpatory estimate. */
	private _pulsePalpable = false;
	/** The board shows the radial pulse cue (palpatory estimate). */
	private _xrPressureBoardPulse = false;
	/** The learner has soaked cotton in 70% alcohol for the stethoscope (item 2). */
	private _cottonReady = false;
	private _proximityMeshes: Mesh[] = [];
	private _flash: { meshes: Mesh[]; until: number } | null = null;
	private _overlaid = new Set<Mesh>();
	private _fossaPosition: Vector3 | null = null;
	private _complaintArmed = true;
	private _feedbackState: { message: string; isSuccess: boolean; until: number } | null = null;

	public constructor(scene: Scene, app: App) {
		this._scene = scene;
		this._app = app;
		this._chestpiece = new ChestpieceVisual(scene);
		this._patientReactions = new PatientReactions(scene);
		this._initTouchFeedback();
		this._initTargetArrow();
		this._initXrSlate();
		this._initXrPressureBoard();
		if (this._isEvaluationMode()) this._initDialogueTrigger();
		this._initGuidanceHUD();
		// Defer the reset: it disposes this manager, which is still handling the pick.
		this._restartPanel = new RestartPanel(scene, app.getGuidanceMode(),
			mode => setTimeout(() => this._app.resetSession(mode), 0),
			() => setTimeout(() => this._app.returnToMenu(), 0));
		this._initPointerInteractions();
		this._moveSphygmomanometerNearPatient();
		this._updateGuidance();
	}

	private _isEvaluationMode(): boolean {
		return this._app.getGuidanceMode() === "evaluation";
	}

	public updatePressureDisplay(pressure: number): void {
		const snapshot = this._app.getSimulationSnapshot();
		this._audio.updateKorotkoff(snapshot, pressure);
		this._checkOverInflation(snapshot, pressure);
		const pulseState = this._guidanceCard?.querySelector("#hud-pulse-state");
		if (pulseState && snapshot) pulseState.textContent = pressure < snapshot.config.pressure.systolic ? "palpável" : "ausente";
		const rounded = Math.round(pressure * 4) / 4;
		if (!Number.isFinite(this._xrPressureBoardLastPressure) || Math.abs(rounded - this._xrPressureBoardLastPressure) >= 0.25) {
			this._xrPressureBoardLastPressure = rounded;
			this._renderXrPressureBoard(rounded);
		}
		const liveValue = this._guidanceCard?.querySelector("#hud-cuff-pressure-value");
		if (liveValue) liveValue.textContent = `${Math.round(pressure)} mmHg`;
	}

	private _animatePosition(node: TransformNode | Mesh, destination: Vector3): void {
		this._visualMotions = this._visualMotions.filter(motion => motion.node !== node);
		this._visualMotions.push({ node, from: node.position.clone(), to: destination, startedAt: performance.now(), duration: 900 });
	}

	private _updateVisualMotions(): void {
		const now = performance.now();
		this._visualMotions = this._visualMotions.filter(motion => {
			const progress = Math.min(1, (now - motion.startedAt) / motion.duration);
			const eased = progress * progress * (3 - 2 * progress);
			Vector3.LerpToRef(motion.from, motion.to, eased, motion.node.position);
			return progress < 1;
		});
	}

	private _applyAcceptedVisual(event: InteractionEvent): void {
		const stethoscope = this._scene.getTransformNodeByName("stethoscope-root");
		switch (event.type) {
			case "estimation-air-released":
			case "remaining-air-released":
				this._valveFullyOpen = true;
				break;
			case "estimation-inflation-increment":
			case "rapid-inflation-increment":
				this._valveFullyOpen = false;
				break;
			case "chestpiece-disinfected":
				this._flashMeshes(this._stethoscopePartMeshes("bell"));
				break;
			case "earpieces-disinfected":
				this._flashMeshes(this._stethoscopePartMeshes("earpiece"));
				this._cottonReady = false;
				break;
			case "cuff-removed":
				// The measurement is over: put away everything used with the cuff (gauge, bulb,
				// valve, hoses, their stand and the pressure board) so only what the last
				// steps need stays in the room. A reset brings them all back.
				this._handInstruments?.release();
				this._scene.getMeshByName("fitted-cuff-sleeve")?.setEnabled(false);
				this._cuffHoses?.setEnabled(false);
				this._scene.getTransformNodeByName("sphygmo-root")?.setEnabled(false);
				this._xrPressureBoardRoot?.setEnabled(false);
				break;
			case "earpieces-placed":
				// The learner wears the earpieces; there is no learner avatar to render them on.
				stethoscope?.setEnabled(false);
				break;
			case "chestpiece-placed":
				this._chestpiece.show(this._cubitalFossaPosition());
				break;
			case "remaining-air-released":
			case "three-values-recorded":
				// Auscultation is over: the chestpiece leaves the arm before the cuff comes off.
				this._chestpiece.hide();
				break;
		}
	}

	/**
	 * The cubital fossa lies just below the cuff (2-3 cm under its lower edge, toward the
	 * elbow). The fitted cuff is already aligned to the posed arm, so measure from it; the
	 * forearm anchors are only approximate. The cuff's local up axis runs toward the shoulder.
	 */
	private _cubitalFossaPosition(): Vector3 {
		const cuff = this._scene.getMeshByName("fitted-cuff-sleeve");
		if (!cuff) return this._resolveTargetPosition("patient-arm", "chestpiece-placed");
		cuff.computeWorldMatrix(true);
		const towardShoulder = cuff.getDirection(Vector3.Up()).normalize();
		const halfCuff = 0.065;
		const belowCuff = 0.045;
		// Keep the listener distal to the cuff and lift it into view above the forearm.
		const towardLearner = this._scene.activeCamera?.getDirection(Vector3.Forward()).scale(-1) ?? Vector3.Forward();
		towardLearner.y = 0;
		towardLearner.normalize();
		return cuff.getAbsolutePosition()
			.subtract(towardShoulder.scale(halfCuff + belowCuff))
			.add(towardLearner.scale(0.035))
			.add(Vector3.Up().scale(0.018));
	}
	private _moveSphygmomanometerNearPatient(): void {
		if (this._sphygmomanometerPositioned) return;
		const snapshot = this._app.getSimulationSnapshot();
		const sphygmomanometer = this._scene.getTransformNodeByName("sphygmo-root");
		const arm = snapshot && this._scene.getMeshByName(`patient-forearm-${snapshot.config.arm}`);
		if (!sphygmomanometer || !arm) return;
		arm.computeWorldMatrix(true);

		this._sphygmomanometerPositioned = true;
		this._instrumentControls = splitSphygmomanometer(sphygmomanometer);
		const bulb = this._instrumentControls.find(mesh => mesh.name === "instrument-bulb");
		const valve = this._instrumentControls.find(mesh => mesh.name === "instrument-valve");
		this._valveFullyOpen = false;
		if (valve) valve.rotation.y = 0;
		if (bulb && valve) this._handInstruments = new HandInstruments(
			bulb, valve, () => this._useInstrumentControl("instrument-bulb"),
			() => this._useInstrumentControl("instrument-valve"),
			// A put-away instrument (after the cuff comes off) cannot be grabbed by an unseen hand.
			() => Boolean(sphygmomanometer.isEnabled() && this._app.getSimulationSnapshot() && !this._app.getSimulationSnapshot()?.completed && this._app.getCurrentSimulationAction()?.type !== "earpieces-placed"),
			() => this._finishInstrumentFeedback(),
		);
		const cuff = this._scene.getMeshByName("fitted-cuff-sleeve");
		if (cuff instanceof Mesh) {
			cuff.setEnabled(true);
			this._cuffHoses = connectCuffInstrument(cuff, sphygmomanometer,
				arm.getAbsolutePosition().add(Vector3.FromArray(clinicalLayout.measurementStandOffset)));
		}
	}

	public handleInstrumentHandFrame(frame: InstrumentHandFrame): boolean {
		if (frame.gesture.tracked) {
			this._handPoints.set(frame.handId, { tip: frame.indexTip?.clone() ?? null, palm: frame.palm.clone(), seenAt: performance.now() });
		} else this._handPoints.delete(frame.handId);
		this._updateTouchHold(frame);
		this._updateBoardPoke(frame);
		const target = this._xrDialogueSkipTarget;
		if (frame.gesture.tracked && frame.indexTip && target) {
			const tip = Vector3.TransformCoordinates(frame.indexTip, target.computeWorldMatrix(true).clone().invert());
			// A broad, world-fixed target above the patient; point and touch with
			// the index finger, without requiring a thumb-index pinch.
			const inside = Math.abs(tip.x) <= 0.22 && Math.abs(tip.y) <= 0.03;
			if (target.isEnabled() && inside && Math.abs(tip.z) <= 0.035 && frame.indexExtended && !this._skipTouches.has(frame.handId)) {
				this._skipTouches.add(frame.handId);
				this._skipSpokenLine();
				return true;
			}
			if (!inside || Math.abs(tip.z) > 0.055) this._skipTouches.delete(frame.handId);
		} else if (!frame.gesture.tracked) {
			this._skipTouches.delete(frame.handId);
		}
		return this._handInstruments?.update(frame) ?? false;
	}

	public handleInstrumentHandLost(handId: string): void {
		this._handPoints.delete(handId);
		this._boardPressByHand.delete(handId);
		this._boardHoverByHand.delete(handId);
		this._refreshBoardHover();
		if (this._touchHold?.handId === handId) this._cancelTouchHold();
		this._skipTouches.delete(handId);
		this._handInstruments?.handLost(handId);
	}

	/**
	 * Pressing a board button with a pointing fingertip: hovering lights the button,
	 * touching its surface presses it once, and the finger must leave before it presses again.
	 */
	private _updateBoardPoke(frame: InstrumentHandFrame): void {
		const root = this._xrPressureBoardRoot;
		const tip = frame.indexTip;
		let hover = -1;
		let touching = -1;
		if (frame.gesture.tracked && tip && frame.indexExtended !== false && root?.isEnabled() && this._xrPressureBoardActive) {
			const scale = root.scaling.x;
			const halfHeight = (boardRow.height / 512) * 0.36 / 2;
			this._xrPressureBoardTargets.forEach((target, index) => {
				if (!target.isEnabled()) return;
				// Plane space: x spans ±0.5 of the button, y ±halfHeight, z points away from the readable side.
				const local = Vector3.TransformCoordinates(tip, target.computeWorldMatrix(true).clone().invert());
				if (Math.abs(local.x) > 0.55 || Math.abs(local.y) > halfHeight * 1.3) return;
				const depth = local.z * scale; // negative in front of the surface
				if (depth < -boardHoverDepth || depth > 0.04) return;
				hover = index;
				if (depth > -boardPressDepth) touching = index;
			});
		}
		this._boardHoverByHand.set(frame.handId, hover);
		this._refreshBoardHover();
		const previous = this._boardPressByHand.get(frame.handId) ?? -1;
		this._boardPressByHand.set(frame.handId, touching);
		if (touching < 0 || touching === previous || frame.now - this._boardPressedAt < 350) return;
		this._boardPressedAt = frame.now;
		this._app.pulseHaptics(0.3, 25);
		this.handleMeshInteraction(this._xrPressureBoardTargets[touching]);
	}

	private _refreshBoardHover(): void {
		const hover = [...this._boardHoverByHand.values()].find(index => index >= 0) ?? -1;
		if (hover === this._xrPressureBoardHover) return;
		this._xrPressureBoardHover = hover;
		if (!this._xrPressureBoardActive) return;
		const pressure = Number.isFinite(this._xrPressureBoardLastPressure)
			? this._xrPressureBoardLastPressure
			: this._app.getSimulationSnapshot()?.instruments.cuffPressure ?? 0;
		this._renderXrPressureBoard(pressure);
	}

	/** Hands seen in the last few frames; empty on desktop and with controllers. */
	private _freshHands(): Array<{ id: string; tip: Vector3 | null; palm: Vector3 }> {
		const now = performance.now();
		return [...this._handPoints].filter(([, hand]) => now - hand.seenAt < 250).map(([id, hand]) => ({ id, ...hand }));
	}

	private _initTouchFeedback(): void {
		const ring = CreatePlane("touch-hold-ring", { size: 0.07 }, this._scene);
		ring.billboardMode = Mesh.BILLBOARDMODE_ALL;
		ring.isPickable = false;
		ring.renderingGroupId = 1;
		const texture = new DynamicTexture("touch-hold-ring-texture", { width: 128, height: 128 }, this._scene, false);
		texture.hasAlpha = true;
		const material = new StandardMaterial("touch-hold-ring-material", this._scene);
		material.diffuseTexture = texture;
		material.useAlphaFromDiffuseTexture = true;
		material.emissiveColor = Color3.White();
		material.disableLighting = true;
		material.backFaceCulling = false;
		ring.material = material;
		ring.setEnabled(false);
		this._touchRing = ring;
		this._touchRingTexture = texture;

		// The scene cue marks the palpation point in the tutorial.
		const pulse = CreateTorus("radial-pulse-indicator", { diameter: 0.058, thickness: 0.009, tessellation: 32 }, this._scene);
		const pulseMaterial = new StandardMaterial("radial-pulse-indicator-material", this._scene);
		pulseMaterial.diffuseColor = Color3.FromHexString("#ff5b55");
		pulseMaterial.emissiveColor = Color3.FromHexString("#c62828");
		pulseMaterial.disableLighting = true;
		pulse.material = pulseMaterial;
		pulse.isPickable = false;
		pulse.renderingGroupId = 1;
		pulse.setEnabled(false);
		this._pulseIndicator = pulse;
	}

	private _drawTouchRing(progress: number): void {
		const texture = this._touchRingTexture;
		if (!texture || Math.abs(progress - this._touchRingDrawn) < 0.02) return;
		this._touchRingDrawn = progress;
		const ctx = texture.getContext() as unknown as CanvasRenderingContext2D;
		ctx.clearRect(0, 0, 128, 128);
		ctx.lineWidth = 12;
		ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
		ctx.beginPath();
		ctx.arc(64, 64, 48, 0, Math.PI * 2);
		ctx.stroke();
		ctx.strokeStyle = "#00E5FF";
		ctx.lineCap = "round";
		ctx.beginPath();
		ctx.arc(64, 64, 48, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
		ctx.stroke();
		texture.update();
	}

	private _cancelTouchHold(): void {
		this._touchHold = null;
		this._touchRing?.setEnabled(false);
		this._touchRingDrawn = -1;
	}

	/**
	 * Places on the patient and the stethoscope that a pointing fingertip can hold.
	 * A site stays available until its own action is done, so touching it earlier
	 * still counts (as an error, without guidance) but resting fingers later do not.
	 */
	private _touchSites(snapshot: SessionState): Array<{ site: TouchSite; position: Vector3; mesh: Mesh }> {
		const sites: Array<{ site: TouchSite; position: Vector3; mesh: Mesh }> = [];
		const done = (key: string) => snapshot.observations[key] !== undefined;
		const arm = snapshot.config.arm;
		const wrist = this._scene.getMeshByName(`patient-wrist-${arm}`) as Mesh | null;
		const forearm = this._scene.getMeshByName(`patient-forearm-${arm}`) as Mesh | null;
		if (wrist && !done("estimate-systolic:radial-pulse-palpated")) sites.push({ site: "wrist", position: wrist.getAbsolutePosition(), mesh: wrist });
		if (forearm && !done("place-bell:chestpiece-placed")) sites.push({ site: "fossa", position: this._cubitalFossa(), mesh: forearm });
		if (snapshot.steps["disinfect-stethoscope"]?.status !== "completed") {
			const cotton = this._cottonMeshes()[0];
			if (cotton) sites.push({ site: "cotton", position: this._cottonPosition(), mesh: cotton });
			for (const part of ["bell", "earpiece"] as const) {
				for (const mesh of this._stethoscopePartMeshes(part)) {
					if (mesh.isEnabled()) sites.push({ site: part, position: mesh.getBoundingInfo().boundingBox.centerWorld.clone(), mesh });
				}
			}
		}
		return sites;
	}

	/** Holding a pointing fingertip on a site for a moment acts like clicking it. */
	private _updateTouchHold(frame: InstrumentHandFrame): void {
		const snapshot = this._app.getSimulationSnapshot();
		const tip = frame.indexTip;
		const ownHold = this._touchHold?.handId === frame.handId;
		if (!snapshot || snapshot.completed || !frame.gesture.tracked || !tip || this._isSpokenStep()) {
			if (ownHold) this._cancelTouchHold();
			return;
		}
		const sites = this._touchSites(snapshot);
		// Re-arm sites this hand has left.
		for (const key of [...this._touchRearm]) {
			const [handId, site] = key.split(":");
			if (handId !== frame.handId) continue;
			const near = sites.some(item => item.site === site && Vector3.Distance(tip, item.position) < touchRadius[item.site] * 1.6);
			if (!near) this._touchRearm.delete(key);
		}
		const candidate = frame.indexExtended === false ? undefined : sites
			.map(item => ({ ...item, distance: Vector3.Distance(tip, item.position) }))
			.filter(item => item.distance <= touchRadius[item.site] && !this._touchRearm.has(`${frame.handId}:${item.site}`))
			.sort((a, b) => a.distance - b.distance)[0];
		if (!candidate) {
			if (ownHold) this._cancelTouchHold();
			return;
		}
		if (!this._touchHold || this._touchHold.site !== candidate.site || !ownHold) {
			if (this._touchHold && !ownHold) return; // the other hand is already holding a site
			this._touchHold = { site: candidate.site, handId: frame.handId, startedAt: frame.now };
		}
		const progress = Math.min(1, (frame.now - this._touchHold.startedAt) / touchHoldMs[candidate.site]);
		if (this._touchRing) {
			this._touchRing.position.copyFrom(candidate.position);
			this._touchRing.setEnabled(true);
		}
		this._drawTouchRing(progress);
		if (progress < 1) return;
		this._touchRearm.add(`${frame.handId}:${candidate.site}`);
		this._cancelTouchHold();
		this._app.pulseHaptics(0.3, 30);
		this.handleMeshInteraction(candidate.mesh);
	}

	private _cubitalFossa(): Vector3 {
		// The fitted cuff does not move during a session.
		this._fossaPosition ??= this._cubitalFossaPosition();
		return this._fossaPosition;
	}

	/** The patient complains once per inflation when the cuff squeezes far beyond their systolic. */
	private _checkOverInflation(snapshot: SessionState | null, pressure: number): void {
		if (!snapshot) return;
		const { systolic } = snapshot.config.pressure;
		if (pressure < systolic) this._complaintArmed = true;
		if (!this._complaintArmed || pressure <= systolic + complaintMargin) return;
		this._complaintArmed = false;
		this._patientSays("Ai, está apertando bastante o meu braço!");
	}

	/** A short unscripted line from the patient: subtitle on the panel and, when available, speech. */
	private _patientSays(text: string): void {
		this._showFeedback(`Paciente: "${text}"`, false);
		if (this._speaking || !("speechSynthesis" in window)) return;
		try {
			const utterance = new SpeechSynthesisUtterance(text);
			utterance.lang = "pt-BR";
			utterance.voice = window.speechSynthesis.getVoices().find(voice => voice.lang === "pt-BR") ?? null;
			window.speechSynthesis.speak(utterance);
		} catch {
			// The subtitle already carries the line.
		}
	}

	/**
	 * The radial pulse, shown on the pressure board next to the gauge so the learner
	 * reads both together. Throughout the palpatory estimate the ring stays in place:
	 * it beats in red while the cuff is below the systolic and turns grey and still when the pulse is gone.
	 */
	private _updatePulseIndicator(): void {
		const indicator = this._pulseIndicator;
		const board = this._xrPressureBoardRoot;
		if (!indicator || !board) return;
		const snapshot = this._app.getSimulationSnapshot();
		const action = this._app.getCurrentSimulationAction();
		const feeling = Boolean(snapshot && snapshot.currentStepId === "estimate-systolic"
			&& action && palpatoryPressureActions.includes(action.type) && action.type !== "estimation-air-released");
		this._pulsePalpable = feeling && snapshot!.instruments.cuffPressure < snapshot!.config.pressure.systolic;
		const tutorial = this._app.getGuidanceMode() === "tutorial";
		const findingWrist = tutorial && snapshot?.currentStepId === "estimate-systolic"
			&& action?.type === "radial-pulse-palpated";
		indicator.setEnabled(tutorial ? findingWrist || feeling : feeling && board.isEnabled());
		if (!findingWrist && !feeling) return;
		if (tutorial) {
			indicator.parent = null;
			const wrist = this._scene.getMeshByName(`patient-wrist-${snapshot!.config.arm}`);
			indicator.position.copyFrom(wrist?.getAbsolutePosition() ?? this._resolveTargetPosition("patient-wrist"));
			// Center the tutorial ring over the radial pulse site just proximal to the wrist crease.
			indicator.position.y -= 0.025;
			indicator.rotation.set(0, 0, 0);
		} else if (indicator.parent !== board) {
			indicator.parent = board;
			indicator.position.set((boardPulse.x / 768 - 0.5) * 0.54, 0.18 - (boardPulse.y / 512) * 0.36, -0.02);
			indicator.rotation.set(Math.PI / 2, 0, 0);
		}
		const material = indicator.material as StandardMaterial;
		if (findingWrist) {
			indicator.scaling.setAll(1);
			material.emissiveColor.copyFrom(Color3.FromHexString("#16c7db"));
			return;
		}
		if (!this._pulsePalpable) {
			indicator.scaling.setAll(1);
			material.emissiveColor.copyFrom(Color3.FromHexString("#546e7a"));
			return;
		}
		material.emissiveColor.copyFrom(Color3.FromHexString("#ff3b30"));
		const phase = (performance.now() % (60_000 / 72)) / (60_000 / 72);
		indicator.scaling.setAll(1 + 0.45 * Math.exp(-phase * 7));
	}

	private _stethoscopePartMeshes(part: StethoscopePart): Mesh[] {
		return stethoscopeParts[part].map(name => this._scene.getMeshByName(name)).filter((mesh): mesh is Mesh => mesh instanceof Mesh);
	}

	private _stethoscopePart(mesh: Mesh): StethoscopePart | null {
		if ((stethoscopeParts.bell as readonly string[]).includes(mesh.name)) return "bell";
		if ((stethoscopeParts.earpiece as readonly string[]).includes(mesh.name)) return "earpiece";
		return null;
	}

	private _cottonMeshes(): Mesh[] {
		return ["cotton-dish-root", "alcohol-bottle-root"].flatMap(name => this._scene.getTransformNodeByName(name)?.getChildMeshes() ?? [])
			.filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.isPickable);
	}

	private _cottonPosition(): Vector3 {
		const cotton = this._scene.getTransformNodeByName("cotton-dish-root");
		return cotton ? cotton.getAbsolutePosition().add(new Vector3(0, 0.03, 0)) : this._resolveTargetPosition("stethoscope");
	}

	/** Item 2 starts by soaking cotton in 70% alcohol; the stethoscope is wiped with it afterwards. */
	private _takeCotton(): boolean {
		if (!this._cottonReady) {
			this._cottonReady = true;
			this._audio.playChime(true);
			this._showFeedback(this._isEvaluationMode()
				? "Algodão com álcool 70% em mãos."
				: "Algodão com álcool 70% em mãos. Passe-o na campânula/diafragma e depois nas olivas.", true);
			this._updateGuidance();
		} else this._showFeedback("O algodão já está com álcool 70%.", true);
		return true;
	}

	private _disinfectStethoscope(mesh: Mesh, action: ActionDefinition): boolean {
		const expected: StethoscopePart = action.type === "chestpiece-disinfected" ? "bell" : "earpiece";
		const part = this._stethoscopePart(mesh);
		const evaluation = this._isEvaluationMode();
		if (!this._cottonReady || (part && part !== expected)) {
			if (evaluation) {
				// Wiping without cotton, or the wrong part first, is an assessed error.
				this._app.dispatchSimulationEvent({ type: action.type, target: "stethoscope", value: this._cottonReady ? "wrong-part" : "none" });
				this._showFeedback("Ação não aceita.", false);
			} else {
				this._showFeedback(!this._cottonReady
					? "Pegue primeiro o algodão com álcool 70% na bandeja."
					: expected === "bell" ? "Comece pela campânula/diafragma." : "Agora passe o algodão nas olivas.", false);
			}
			this._audio.playChime(false);
			return false;
		}
		return this.executeActiveActionFromScene(mesh);
	}

	/** Interactables a hand can reach, highlighted when a fingertip or palm comes close. */
	private _proximityGroups(): Mesh[][] {
		const meshesOf = (name: string): Mesh[] => (this._scene.getTransformNodeByName(name)?.getChildMeshes() ?? [])
			.filter((mesh): mesh is Mesh => mesh instanceof Mesh);
		const single = (name: string): Mesh[] => {
			const mesh = this._scene.getMeshByName(name);
			return mesh instanceof Mesh ? [mesh] : [];
		};
		const controls = new Set(this._instrumentControls);
		return [
			meshesOf("sanitizer-root"), meshesOf("stethoscope-root"), meshesOf("alcohol-bottle-root"), meshesOf("cotton-dish-root"),
			meshesOf("cuff-set"), single("Clipboard_blinn1_0"), single("fitted-cuff-sleeve"),
			...this._instrumentControls.map(control => [control]),
			meshesOf("sphygmo-root").filter(mesh => !controls.has(mesh)),
		].map(group => group.filter(mesh => mesh.isEnabled() && mesh.isVisible && mesh.visibility > 0))
			.filter(group => group.length > 0);
	}

	/** Highlights whichever interactable is nearest a tracked hand, whether or not it is the next step. */
	private _updateProximityHighlight(): void {
		const hands = this._freshHands();
		if (!hands.length) {
			this._proximityMeshes = [];
			return;
		}
		const points = hands.flatMap(hand => hand.tip ? [hand.tip, hand.palm] : [hand.palm]);
		let best: { group: Mesh[]; distance: number; size: number } | null = null;
		for (const group of this._proximityGroups()) {
			let distance = Infinity;
			let size = 0;
			for (const mesh of group) {
				const box = mesh.getBoundingInfo().boundingBox;
				size = Math.max(size, Vector3.Distance(box.minimumWorld, box.maximumWorld));
				for (const point of points) {
					distance = Math.min(distance, Vector3.Distance(point, Vector3.Clamp(point, box.minimumWorld, box.maximumWorld)));
				}
			}
			if (distance > proximityRadius) continue;
			// Prefer the closer object; among touching ones, the smaller (the bottle over the tray it sits on).
			if (!best || distance < best.distance - 0.01 || (Math.abs(distance - best.distance) <= 0.01 && size < best.size)) {
				best = { group, distance, size };
			}
		}
		this._proximityMeshes = best?.group ?? [];
	}

	private _flashMeshes(meshes: Mesh[]): void {
		if (meshes.length) this._flash = { meshes, until: performance.now() + 700 };
	}

	/** Applies the highlight overlays: a flash after an action, the soaked cotton, then hand proximity. */
	private _refreshOverlays(): void {
		const next = new Map<Mesh, Color3>();
		for (const mesh of this._proximityMeshes) next.set(mesh, Color3.FromHexString("#00E5FF"));
		if (this._cottonReady) for (const mesh of this._cottonMeshes()) next.set(mesh, Color3.FromHexString("#69F0AE"));
		if (this._flash && performance.now() < this._flash.until) {
			for (const mesh of this._flash.meshes) next.set(mesh, Color3.White());
		} else this._flash = null;
		for (const mesh of this._overlaid) {
			if (!next.has(mesh) && !mesh.isDisposed()) mesh.renderOverlay = false;
		}
		for (const [mesh, color] of next) {
			mesh.renderOverlay = true;
			mesh.overlayColor = color;
			mesh.overlayAlpha = 0.35;
		}
		this._overlaid = new Set(next.keys());
	}

	private _isPressurePhase(stepId: string | null, actionType: string | undefined): boolean {
		return pressureInteractionSteps.includes(stepId ?? "")
			|| (stepId === "estimate-systolic" && palpatoryPressureActions.includes(actionType ?? ""));
	}

	/** Unguided "note the reading": correct only when the gauge reading is what the step asks for. */
	private _noteReading(): boolean {
		const action = this._app.getCurrentSimulationAction();
		const snapshot = this._app.getSimulationSnapshot();
		if (!action || !snapshot) return false;
		if (action.target === "gauge" || action.type === "pulse-disappeared") return this.executeActiveActionFromScene();
		return this._dispatchMisplacedNote("gauge", snapshot);
	}

	/** Unguided "confirm what I hear": correct only when the step asks for an auscultation finding. */
	private _noteAuscultation(): boolean {
		const action = this._app.getCurrentSimulationAction();
		const snapshot = this._app.getSimulationSnapshot();
		if (!action || !snapshot) return false;
		if (action.target === "stethoscope" && pressureInteractionSteps.includes(snapshot.currentStepId ?? "")) return this.executeActiveActionFromScene();
		return this._dispatchMisplacedNote("stethoscope", snapshot);
	}

	private _dispatchMisplacedNote(target: string, snapshot: SessionState): boolean {
		const action = this._app.getCurrentSimulationAction();
		if (!action) return false;
		this._app.dispatchSimulationEvent({ type: action.type, target, value: this._roundedReading(snapshot.instruments.cuffPressure) });
		this._showFeedback("Esta não é a próxima etapa do procedimento.", false);
		this._audio.playChime(false);
		return false;
	}

	private _finishInstrumentFeedback(): void {
		if (!this._instrumentFeedback) return;
		this._instrumentFeedback.mesh.scaling.copyFrom(this._instrumentFeedback.rest);
		this._instrumentFeedback.mesh.rotationQuaternion = this._instrumentFeedback.rotation.clone();
		this._instrumentFeedback = null;
	}

	private _useInstrumentControl(target: string): boolean {
		const action = this._app.getCurrentSimulationAction();
		if (!action) return false;
		let accepted = false;
		if (target === "instrument-bulb") {
			if (action.rule === "inflate" || action.rule === "inflate-stop" || action.type === "pulse-disappeared") accepted = this._dispatchInflationIncrement();
		} else {
			if (action.type === "pulse-disappeared" || valveActions.includes(action.type)) {
				accepted = this.executeActiveActionFromScene();
				// Opening the valve after inflation both accepts the stopping
				// point and starts the already configured controlled deflation.
				const nextAction = this._app.getCurrentSimulationAction()?.type;
				if (accepted && ((action.type === "inflation-stopped" && nextAction === "deflation-started")
					|| (action.type === "pulse-disappeared" && nextAction === "slow-deflation-performed"))) {
					accepted = this.executeActiveActionFromScene();
				}
			} else if (this._app.isPressureDeflationActive()) {
				this._app.togglePressureDeflation();
				accepted = true;
			}
		}
		if (accepted) {
			this._audio.playInstrumentClick(target === "instrument-bulb" ? "bulb" : "valve");
			this._app.pulseHaptics(target === "instrument-bulb" ? 0.45 : 0.25, target === "instrument-bulb" ? 45 : 25);
			const control = this._instrumentControls.find(mesh => mesh.metadata?.logicalTarget === target);
			if (control && target === "instrument-bulb") {
				if (this._instrumentFeedback) {
					this._instrumentFeedback.mesh.scaling.copyFrom(this._instrumentFeedback.rest);
					this._instrumentFeedback.mesh.rotationQuaternion = this._instrumentFeedback.rotation.clone();
				}
				this._instrumentFeedback = {
					mesh: control, rest: control.scaling.clone(),
					rotation: control.rotationQuaternion?.clone() ?? Quaternion.FromEulerVector(control.rotation),
					startedAt: performance.now(),
				};
				control.scaling.y *= 0.65;
			}
		} else this._showFeedback("Este controle não está disponível nesta etapa. Aperte a pera para inflar; abra a válvula junto à mangueira da pera para desinflar, após atingir a faixa indicada.", false);
		return accepted;
	}

	private _initTargetArrow(): void {
		const root = new TransformNode("target-indicator-arrow-root", this._scene);
		root.scaling.setAll(0.25);
		const material = new StandardMaterial("target-arrow-material", this._scene);
		material.diffuseColor = Color3.FromHexString("#00E5FF");
		material.emissiveColor = Color3.FromHexString("#00B0FF");
		material.specularColor = Color3.White();

		const cone = CreateCylinder("target-arrow-cone", {
			diameterTop: 0,
			diameterBottom: 0.14,
			height: 0.20,
			tessellation: 20,
		}, this._scene);
		cone.material = material;
		cone.rotation.x = Math.PI;
		cone.position.y = 0.10;
		cone.isPickable = false;
		cone.parent = root;

		const shaft = CreateCylinder("target-arrow-shaft", {
			diameter: 0.045,
			height: 0.18,
			tessellation: 16,
		}, this._scene);
		shaft.material = material;
		shaft.position.y = 0.29;
		shaft.isPickable = false;
		shaft.parent = root;

		this._arrowRoot = root;

		let time = 0;
		this._renderObserver = this._scene.onBeforeRenderObservable.add(() => {
			if (this._disposed) return;
			time += 0.04;
			this._updateVisualMotions();
			this._updateSpokenDialogue();
			this._chestpiece.update();
			this._patientReactions.update(this._scene.activeCamera?.globalPosition ?? null);
			this._updatePulseIndicator();
			this._updateProximityHighlight();
			this._refreshOverlays();
			if (this._instrumentFeedback) {
				const { mesh, rest, startedAt } = this._instrumentFeedback;
				const progress = Math.min(1, (performance.now() - startedAt) / 180);
				mesh.scaling.y = rest.y * (0.65 + 0.35 * progress);
				if (progress === 1) this._instrumentFeedback = null;
			}
			const valve = this._instrumentControls.find(mesh => mesh.name === "instrument-valve");
			if (valve) {
				const deflating = this._app.isPressureDeflationActive() && !this._app.isPressureDeflationPaused();
				const targetAngle = (this._valveFullyOpen ? -2 : deflating ? -1 : 0) * Math.PI / 3;
				const turn = Math.PI / 3 * this._scene.getEngine().getDeltaTime() / 220;
				valve.rotation.y += Math.max(-turn, Math.min(turn, targetAngle - valve.rotation.y));
			}
			this._facePressureBoardToLearner();

			if (this._arrowRoot) {
				Vector3.LerpToRef(this._arrowRoot.position, this._targetLerpPosition, 0.12, this._arrowRoot.position);
				this._arrowRoot.position.y = this._targetLerpPosition.y + Math.sin(time) * 0.04 * this._arrowRoot.scaling.y;
				this._arrowRoot.rotation.y += 0.02;
			}

			if (this._dialogueTriggerRoot) {
				this._dialogueTriggerRoot.position.y = clinicalLayout.dialogueTrigger[1] + Math.sin(time * 0.7) * 0.025;
				const camera = this._scene.activeCamera;
				if (camera) {
					this._dialogueTriggerRoot.lookAt(camera.position, Math.PI);
				}
			}
		});
	}

	private _initXrSlate(): void {
		const slateRoot = new TransformNode("xr-guidance-slate-root", this._scene);
		// Offset it into the room so the wall mesh cannot occlude the slate.
		slateRoot.position.fromArray(clinicalLayout.xrSlate);
		// CreatePlane's front normal is local -Z, so rotate that normal toward +X
		// (into the room) rather than turning the text away from the learner.
		slateRoot.rotation.y = -Math.PI / 2;
		const plane = CreatePlane("xr-guidance-slate", { width: 0.95, height: 0.50 }, this._scene);
		plane.parent = slateRoot;
		plane.isPickable = false;

		const texture = new DynamicTexture("xr-guidance-texture", { width: 1024, height: 512 }, this._scene, false);
		texture.hasAlpha = true;

		const mat = new StandardMaterial("xr-guidance-slate-mat", this._scene);
		mat.diffuseTexture = texture;
		mat.useAlphaFromDiffuseTexture = true;
		mat.emissiveColor = Color3.White();
		mat.specularColor = Color3.Black();
		mat.backFaceCulling = false;
		plane.material = mat;

		this._xrSlateRoot = slateRoot;
		this._xrSlatePlane = plane;
		this._xrSlateTexture = texture;
		const confirmTarget = CreatePlane("xr-guidance-confirm-action", { size: 1 }, this._scene);
		confirmTarget.parent = slateRoot;
		confirmTarget.position.z = -0.004;
		const confirmMaterial = new StandardMaterial("xr-guidance-confirm-action-material", this._scene);
		confirmMaterial.diffuseColor = Color3.White();
		confirmMaterial.emissiveColor = Color3.White();
		confirmMaterial.alpha = 0.001;
		confirmMaterial.disableDepthWrite = true;
		confirmTarget.material = confirmMaterial;
		confirmTarget.isPickable = true;
		confirmTarget.metadata = { logicalTarget: "confirm-action" };
		confirmTarget.setEnabled(false);
		this._xrConfirmationTarget = confirmTarget;
		const inflateTarget = CreatePlane("xr-guidance-inflate-action", { width: 0.20, height: 0.065 }, this._scene);
		inflateTarget.parent = slateRoot;
		inflateTarget.position.set(-0.11, -0.125, -0.004);
		inflateTarget.material = confirmMaterial;
		inflateTarget.isPickable = true;
		inflateTarget.metadata = { logicalTarget: "inflate-action" };
		inflateTarget.setEnabled(false);
		this._xrInflateTarget = inflateTarget;
		const deflationPauseTarget = CreatePlane("xr-guidance-deflation-pause-action", { width: 0.20, height: 0.065 }, this._scene);
		deflationPauseTarget.parent = slateRoot;
		deflationPauseTarget.position.set(0, -0.125, -0.004);
		deflationPauseTarget.material = confirmMaterial;
		deflationPauseTarget.isPickable = true;
		deflationPauseTarget.metadata = { logicalTarget: "deflation-pause-action" };
		deflationPauseTarget.setEnabled(false);
		this._xrDeflationPauseTarget = deflationPauseTarget;
		this._initXrDialogueTargets(slateRoot);
	}

	private _initXrPressureBoard(): void {
		const root = new TransformNode("xr-pressure-board-root", this._scene);
		// The plane's front points along local -Z. Face it toward the right-arm
		// station and keep the board orientation fixed there.
		root.rotation.y = 0;
		root.setEnabled(true);
		const frame = CreateBox("xr-pressure-board-frame", { width: 0.58, height: 0.40, depth: 0.025 }, this._scene);
		frame.parent = root;
		const frameMaterial = new StandardMaterial("xr-pressure-board-frame-material", this._scene);
		frameMaterial.diffuseColor = Color3.FromHexString("#1B5947");
		frameMaterial.emissiveColor = Color3.FromHexString("#102E25");
		frame.material = frameMaterial;
		frame.isPickable = false;

		const surface = CreatePlane("xr-pressure-board-surface", { width: 0.54, height: 0.36 }, this._scene);
		surface.parent = root;
		// Put the readable surface on the learner-facing side of the frame.
		surface.position.z = -0.014;
		surface.isPickable = false;
		const texture = new DynamicTexture("xr-pressure-board-texture", { width: 768, height: 512 }, this._scene, false);
		const surfaceMaterial = new StandardMaterial("xr-pressure-board-surface-material", this._scene);
		surfaceMaterial.diffuseTexture = texture;
		surfaceMaterial.emissiveColor = Color3.White();
		surfaceMaterial.backFaceCulling = false;
		surface.material = surfaceMaterial;

		const targetMaterial = new StandardMaterial("xr-pressure-board-target-material", this._scene);
		targetMaterial.diffuseColor = Color3.White();
		targetMaterial.emissiveColor = Color3.White();
		targetMaterial.alpha = 0.001;
		targetMaterial.disableDepthWrite = true;
		const rowCenterY = 0.18 - ((boardRow.top + boardRow.height / 2) / 512) * 0.36;
		for (let index = 0; index < 3; index++) {
			const target = CreatePlane(`xr-pressure-board-control-${index}`, { width: 1, height: (boardRow.height / 512) * 0.36 }, this._scene);
			target.parent = root;
			target.position.set(0, rowCenterY, -0.022);
			target.material = targetMaterial;
			target.isPickable = true;
			target.setEnabled(false);
			this._xrPressureBoardTargets.push(target);
		}

		this._xrPressureBoardRoot = root;
		this._xrPressureBoardTexture = texture;
	}

	private _positionXrPressureBoard(): void {
		const root = this._xrPressureBoardRoot;
		if (!root) return;
		root.scaling.setAll(clinicalLayout.pressureBoard.scale);
		root.position.fromArray(clinicalLayout.pressureBoard.position);
		this._facePressureBoardToLearner();
	}

	private _facePressureBoardToLearner(): void {
		const root = this._xrPressureBoardRoot;
		const camera = this._scene.activeCamera;
		if (!root || !camera || !root.isEnabled()) return;
		const direction = camera.globalPosition.subtract(root.position);
		if (direction.x * direction.x + direction.z * direction.z > 0.01) {
			// The readable plane faces local -Z. Rotate the frame with it.
			root.rotation.y = Math.atan2(-direction.x, -direction.z);
		}
	}

	private _renderXrPressureBoard(pressure: number): void {
		const texture = this._xrPressureBoardTexture;
		if (!texture) return;
		this._xrPressureBoardLastPressure = Math.round(pressure * 4) / 4;
		const ctx = texture.getContext() as unknown as CanvasRenderingContext2D;
		ctx.clearRect(0, 0, 768, 512);
		ctx.fillStyle = "#FFFFFF";
		ctx.fillRect(0, 0, 768, 512);
		ctx.strokeStyle = "#1B5947";
		ctx.lineWidth = 8;
		ctx.strokeRect(8, 8, 752, 496);
		ctx.fillStyle = "#17252b";
		ctx.beginPath();
		ctx.roundRect(20, 18, 728, 476, 22);
		ctx.fill();
		ctx.strokeStyle = "#dce6e8";
		ctx.lineWidth = 5;
		ctx.stroke();
		ctx.fillStyle = "#ffffff";
		ctx.textAlign = "center";
		ctx.font = "bold 30px 'Segoe UI', Arial, sans-serif";
		ctx.fillText("PRESSÃO NO MANGUITO", 384, 58);
		if (this._xrPressureBoardPulse) {
			// The 3D ring beats in front of this spot; the label names it.
			ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
			ctx.lineWidth = 3;
			ctx.beginPath();
			ctx.arc(boardPulse.x, boardPulse.y, 52, 0, Math.PI * 2);
			ctx.stroke();
			ctx.fillStyle = "#ffffff";
			ctx.font = "bold 22px 'Segoe UI', Arial, sans-serif";
			ctx.fillText("PULSO", boardPulse.x, boardPulse.labelY);
			ctx.fillText("RADIAL", boardPulse.x, boardPulse.labelY + 26);
			ctx.font = "bold 30px 'Segoe UI', Arial, sans-serif";
		}
		const cx = 384, cy = 252, radius = 150;
		ctx.strokeStyle = "#c8d8dc";
		ctx.lineWidth = 5;
		ctx.beginPath();
		ctx.arc(cx, cy, radius, Math.PI, Math.PI * 2);
		ctx.stroke();
		for (let i = 0; i <= 30; i++) {
			const angle = Math.PI + (i / 30) * Math.PI;
			const inner = radius - (i % 5 === 0 ? 22 : 11);
			ctx.beginPath();
			ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
			ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
			ctx.stroke();
		}
		ctx.fillStyle = "#ffffff";
		ctx.font = "bold 24px 'Segoe UI', Arial, sans-serif";
		ctx.fillText("0", cx - radius + 12, cy + 26);
		ctx.fillText("150", cx, cy + 26);
		ctx.fillText("300", cx + radius - 12, cy + 26);
		const value = Math.max(0, Math.min(300, pressure));
		const needleAngle = Math.PI + (value / 300) * Math.PI;
		ctx.strokeStyle = "#ff5b55";
		ctx.lineWidth = 9;
		ctx.beginPath();
		ctx.moveTo(cx, cy);
		ctx.lineTo(cx + Math.cos(needleAngle) * (radius - 28), cy + Math.sin(needleAngle) * (radius - 28));
		ctx.stroke();
		ctx.fillStyle = "#ff5b55";
		ctx.beginPath();
		ctx.arc(cx, cy, 13, 0, Math.PI * 2);
		ctx.fill();
		ctx.fillStyle = "#ffffff";
		ctx.font = "bold 30px 'Segoe UI', Arial, sans-serif";
		ctx.fillText(`${Math.round(value)} mmHg`, cx, 318);
		ctx.fillStyle = "#ffffff";
		ctx.font = "21px 'Segoe UI', Arial, sans-serif";
		const confirming = this._app.getCurrentSimulationAction()?.type === "disappearance-confirmed";
		const feedback = this._feedbackState;
		const warning = feedback && !feedback.isSuccess && feedback.until > performance.now() && confirming;
		if (warning) ctx.fillStyle = "#FFAB91";
		const instruction = confirming && !this._isEvaluationMode()
			? value === 0 ? "Pressão em zero. Confirme para prosseguir." : "Confirme 20–30 mmHg abaixo da leitura diastólica."
			: this._xrPressureBoardInstruction;
		ctx.fillText(warning ? feedback.message : instruction || "Acompanhe a pressão do manguito.", cx, 356, 696);
		ctx.textAlign = "left";

		// Lay the controls out in equal widths across the row, each over its own target.
		const controls = this._xrPressureBoardControls
			.filter(control => value > 0 || control.logicalTarget !== "deflation-pause-action")
			.slice(0, this._xrPressureBoardTargets.length)
			.map(control => confirming && value === 0 && control.logicalTarget === "confirm-action"
				? { ...control, label: "✓ Confirmar a 0 mmHg" } : control);
		const { top, height, left, gap } = boardRow;
		const width = controls.length ? (boardRow.width - gap * (controls.length - 1)) / controls.length : 0;
		ctx.font = `bold ${controls.length > 2 ? 22 : 26}px 'Segoe UI', Arial, sans-serif`;
		controls.forEach((control, index) => {
			const x = left + index * (width + gap);
			const hovered = index === this._xrPressureBoardHover;
			ctx.fillStyle = hovered ? "#12A37E" : "#08765A";
			ctx.strokeStyle = hovered ? "#FFFFFF" : "#2FBF97";
			ctx.lineWidth = hovered ? 5 : 2;
			ctx.beginPath();
			ctx.roundRect(x, top, width, height, 16);
			ctx.fill();
			ctx.stroke();
			ctx.fillStyle = "#FFFFFF";
			ctx.textAlign = "center";
			ctx.fillText(control.label, x + width / 2, top + height / 2 + 9, width - 16);
		});
		ctx.textAlign = "left";
		texture.update();

		this._xrPressureBoardTargets.forEach((target, index) => {
			const control = controls[index];
			target.setEnabled(Boolean(control));
			if (!control) return;
			const x = left + index * (width + gap);
			target.metadata = { logicalTarget: control.logicalTarget };
			target.position.x = ((x + width / 2) / 768 - 0.5) * 0.54;
			target.scaling.x = (width / 768) * 0.54;
		});
	}

	private _initXrDialogueTargets(slateRoot: TransformNode): void {
		const targetMaterial = new StandardMaterial("xr-dialogue-target-material", this._scene);
		targetMaterial.diffuseColor = Color3.White();
		targetMaterial.emissiveColor = Color3.White();
		targetMaterial.alpha = 0.001;
		targetMaterial.disableDepthWrite = true;

		const { top, rowHeight, rowGap, columns, columnWidth, close } = dialogueGrid;
		evaluationDialogueTopics.forEach((topic, index) => {
			const x = columns[index % 2];
			const y = top + Math.floor(index / 2) * (rowHeight + rowGap);
			const [localX, localY] = slateLocal(x + columnWidth / 2, y + rowHeight / 2);
			const target = CreatePlane(`xr-dialogue-topic-${topic.id}`, { width: columnWidth / 1024 * 0.95, height: rowHeight / 512 * 0.5 }, this._scene);
			target.parent = slateRoot;
			target.position.set(localX, localY, -0.003);
			target.material = targetMaterial;
			target.isPickable = true;
			target.metadata = { logicalTarget: "dialogue-topic", topicId: topic.id };
			this._xrDialogueTargets.push(target);
		});

		const closeTarget = CreatePlane("xr-dialogue-close-target", { width: close.width / 1024 * 0.95, height: close.height / 512 * 0.5 }, this._scene);
		closeTarget.parent = slateRoot;
		const [closeX, closeY] = slateLocal(close.x + close.width / 2, close.y + close.height / 2);
		closeTarget.position.set(closeX, closeY, -0.003);
		closeTarget.material = targetMaterial;
		closeTarget.isPickable = true;
		closeTarget.metadata = { logicalTarget: "dialogue-close" };
		this._xrDialogueTargets.push(closeTarget);

		const skipRoot = new TransformNode("xr-dialogue-skip-root", this._scene);
		const patient = this._scene.getTransformNodeByName("patient-root");
		if (patient) {
			patient.computeWorldMatrix(true);
			const bounds = patient.getHierarchyBoundingVectors(true);
			skipRoot.position.set(
				(bounds.min.x + bounds.max.x) / 2,
				bounds.max.y + 0.11,
				(bounds.min.z + bounds.max.z) / 2,
			);
		} else {
			skipRoot.position.fromArray(clinicalLayout.dialogueTrigger);
		}
		const learnerPosition = Vector3.FromArray(clinicalLayout.stations.cadeira.position);
		const faceDirection = learnerPosition.subtract(skipRoot.position);
		skipRoot.rotation.y = Math.atan2(-faceDirection.x, -faceDirection.z);
		skipRoot.setEnabled(false);
		const skipPanel = CreateBox("xr-dialogue-skip-panel", { width: 0.50, height: 0.22, depth: 0.035 }, this._scene);
		skipPanel.parent = skipRoot;
		const panelMaterial = new StandardMaterial("xr-dialogue-skip-panel-material", this._scene);
		panelMaterial.diffuseColor = Color3.FromHexString("#0F2620");
		panelMaterial.emissiveColor = Color3.FromHexString("#0C1E19");
		skipPanel.material = panelMaterial;
		skipPanel.isPickable = false;
		const skipTarget = CreateBox("xr-dialogue-skip-target", { width: 0.44, height: 0.06, depth: 0.04 }, this._scene);
		skipTarget.parent = skipRoot;
		skipTarget.position.y = -0.069;
		const skipMaterial = new StandardMaterial("xr-dialogue-skip-shell-material", this._scene);
		skipMaterial.diffuseColor = Color3.FromHexString("#175C48");
		skipMaterial.emissiveColor = Color3.FromHexString("#0C3429");
		skipTarget.material = skipMaterial;
		skipTarget.isPickable = true;
		skipTarget.metadata = { logicalTarget: "spoken-dialogue-skip" };
		const skipFace = CreatePlane("xr-dialogue-skip-face", { width: 0.48, height: 0.20 }, this._scene);
		skipFace.parent = skipRoot;
		// Keep the text surface in front of the pressable box so its caption isn't occluded.
		skipFace.position.z = -0.024;
		skipFace.isPickable = false;
		const skipTexture = new DynamicTexture("xr-dialogue-skip-texture", { width: 512, height: 256 }, this._scene, false);
		skipTexture.hasAlpha = true;
		const skipFaceMaterial = new StandardMaterial("xr-dialogue-skip-face-material", this._scene);
		skipFaceMaterial.diffuseTexture = skipTexture;
		skipFaceMaterial.emissiveColor = Color3.White();
		skipFaceMaterial.backFaceCulling = false;
		skipFace.material = skipFaceMaterial;
		this._xrDialogueSkipRoot = skipRoot;
		this._xrDialogueSkipTexture = skipTexture;
		this._xrDialogueSkipTarget = skipTarget;
		this._xrDialogueTargets.push(skipTarget);
	}

	private _initDialogueTrigger(): void {
		const triggerRoot = new TransformNode("patient-dialogue-trigger-root", this._scene);
		triggerRoot.position.fromArray(clinicalLayout.dialogueTrigger);

		const disc = CreateCylinder("patient-dialogue-trigger", {
			diameter: 0.22,
			height: 0.04,
			tessellation: 32,
		}, this._scene);
		disc.rotation.x = Math.PI / 2;
		disc.parent = triggerRoot;
		disc.isPickable = true;
		disc.metadata = { assetId: "patient-dialogue-trigger", logicalTarget: "dialogue-trigger" };

		const mat = new StandardMaterial("patient-dialogue-trigger-mat", this._scene);
		mat.diffuseColor = Color3.FromHexString("#00E5FF");
		mat.emissiveColor = Color3.FromHexString("#00838F");
		mat.specularColor = Color3.White();
		disc.material = mat;

		this._dialogueTriggerRoot = triggerRoot;
		this._dialogueTriggerMesh = disc;
	}

	private _initPointerInteractions(): void {
		this._pointerObserver = this._scene.onPointerObservable.add((pointerInfo: PointerInfo) => {
			if (this._disposed) return;
			const doubleTap = pointerInfo.type === PointerEventTypes.POINTERDOUBLETAP;
			if (pointerInfo.type !== PointerEventTypes.POINTERPICK && !doubleTap) return;
			const mesh = pointerInfo.pickInfo?.pickedMesh as Mesh | undefined;
			if (!mesh) return;

			// The valve is small and its tube belongs to the surrounding mesh.
			// Accept a narrow margin on the real parts, without visible proxy controls.
			const point = pointerInfo.pickInfo?.pickedPoint;
			const logicalTarget = mesh.metadata?.logicalTarget ?? this._resolveLogicalTarget(mesh.name);
			// A closed pumping hand can also emit XR pinch-ray picks. The held
			// assembly uses grip cycles/free-hand contact, avoiding duplicate actions.
			if (this._handInstruments?.isHolding && ["instrument-bulb", "instrument-valve"].includes(logicalTarget)) return;
			if (this._handInstruments && performance.now() - this._handInstruments.lastValveTouch < 300 && logicalTarget === "instrument-valve") return;
			// A rapid second press is a double tap rather than POINTERPICK.
			// Count it for pressure controls only; confirmations keep single-click semantics.
			if (doubleTap && !["instrument-bulb", "instrument-valve", "inflate-action", "gauge", "instrument-work-surface", "restart-session"].includes(logicalTarget)) return;
			if (point && ["gauge", "instrument-work-surface"].includes(logicalTarget)) {
				const nearby = this._instrumentControls.map(part => {
					part.computeWorldMatrix(true);
					const box = part.getBoundingInfo().boundingBox;
					const closest = Vector3.Clamp(point, box.minimumWorld, box.maximumWorld);
					return { part, distance: Vector3.Distance(point, closest), centerDistance: Vector3.Distance(point, box.centerWorld) };
				}).filter(candidate => candidate.distance <= 0.012)
					.sort((a, b) => a.centerDistance - b.centerDistance)[0];
				if (nearby) {
					if (this._handInstruments?.isHolding || (this._handInstruments && performance.now() - this._handInstruments.lastValveTouch < 300)) return;
					this.handleMeshInteraction(nearby.part);
					return;
				}
			}
			if (doubleTap && ["gauge", "instrument-work-surface"].includes(logicalTarget)) return;
			this.handleMeshInteraction(mesh);
		});
	}

	public handleMeshInteraction(mesh: Mesh): boolean {
		if (this._restartPanel?.handlePick(mesh)) return true;
		const logicalTarget = mesh.metadata?.logicalTarget ?? this._resolveLogicalTarget(mesh.name);
		if (logicalTarget === "instrument-bulb" || logicalTarget === "instrument-valve") return this._useInstrumentControl(logicalTarget);
		if (logicalTarget === "dialogue-topic") {
			if (!this._dialogueOpen) return false;
			const topicId = mesh.metadata?.topicId as DialogueTopic | undefined;
			if (!topicId) return false;
			this.triggerDialogueTopic(topicId);
			return true;
		}
		if (logicalTarget === "dialogue-close") {
			if (!this._dialogueOpen) return false;
			this.closeDialogueModal();
			return true;
		}
		if (logicalTarget === "spoken-dialogue-skip") {
			if (!this._isSpokenStep() || !this._speaking) return false;
			this._skipSpokenLine();
			return true;
		}
		if (logicalTarget === "confirm-action") {
			if (!this._getConfirmationLabel(this._app.getCurrentSimulationAction()?.type)) return false;
			return this.executeActiveActionFromScene();
		}
		if (logicalTarget === "inflate-action") return this._dispatchInflationIncrement();
		if (logicalTarget === "note-reading") return this._noteReading();
		if (logicalTarget === "note-auscultation") return this._noteAuscultation();
		if (logicalTarget === "deflation-pause-action") {
			this._app.togglePressureDeflation();
			return true;
		}

		const snapshot = this._app.getSimulationSnapshot();
		const currentAction = this._app.getCurrentSimulationAction();
		if (!snapshot || !currentAction) return false;
		if (currentAction.rule === "inflate" || currentAction.rule === "inflate-stop") {
			this._showFeedback("Aperte a pera para inflar; use a válvula para iniciar a deflação. Os botões do painel também estão disponíveis.", false);
			return false;
		}
		if (currentAction.type === "pulse-disappeared" && logicalTarget === "cuff") {
			this._showFeedback("Aperte a pera para inflar o manguito enquanto palpa o pulso radial.", false);
			return false;
		}

		if (!logicalTarget) return false;
		const meshArm = mesh.metadata?.arm as "esquerdo" | "direito" | undefined;
		if (["patient-arm", "patient-wrist", "cuff"].includes(logicalTarget)
			&& meshArm && meshArm !== snapshot.config.arm) {
			this._showFeedback(`Use o braço ${snapshot.config.arm} durante toda esta medida.`, false);
			this._audio.playChime(false);
			return false;
		}

		// Keep communication on its explicit overhead trigger, away from instrument work.
		if (logicalTarget === "dialogue-trigger" || mesh.name === "patient-dialogue-trigger") {
			this.openDialogueModal();
			return true;
		}

		const disinfecting = currentAction.type === "chestpiece-disinfected" || currentAction.type === "earpieces-disinfected";
		if (disinfecting && logicalTarget === "disinfection-supplies") return this._takeCotton();
		if (disinfecting && logicalTarget === "stethoscope") return this._disinfectStethoscope(mesh, currentAction);

		// Check if the interaction target matches the active physical action requirement
		if (logicalTarget !== currentAction.target) {
			if (this._isEvaluationMode()) {
				// Without guidance, choosing the wrong object is part of the assessment:
				// submit it so the controller records a rejected attempt for the debrief.
				this._app.dispatchSimulationEvent({ type: currentAction.type, target: logicalTarget, value: true });
				this._showFeedback("Esta não é a próxima etapa do procedimento.", false);
			} else {
				const expectedName = targetInfo[currentAction.target]?.label ?? currentAction.target;
				this._showFeedback(`Alvo incorreto: a etapa atual requer interação com: ${expectedName}. Siga a seta indicadora.`, false);
			}
			this._audio.playChime(false);
			return false;
		}
		if (currentAction.type === "earpieces-placed"
			&& this._scene.activeCamera?.name.toLowerCase().includes("webxr")) {
			this._showFeedback("Feche a mão perto do estetoscópio para pegá-lo. Leve-o até a cabeça e abra a mão para colocá-lo.", true);
			return false;
		}

		// Target matches: execute corresponding step logic
		return this.executeActiveActionFromScene(mesh);
	}

	private _resolveLogicalTarget(meshName: string): string | null {
		if (meshName.includes("dialogue")) return "dialogue-trigger";
		if (meshName.startsWith("Soap") || meshName.startsWith("sanitizer") || meshName.includes("hygiene")) return "hygiene-station";
		if (meshName.startsWith("Clipboard") || meshName.includes("record")) return "record";
		if (meshName === "fitted-cuff-sleeve" || meshName.startsWith("cuff-sleeve")) return "cuff";
		if (meshName.includes("wrist")) return "patient-wrist";
		if (meshName.includes("forearm") || meshName.includes("arm")) return "patient-arm";
		if (meshName.startsWith("patient")) return "patient";
		if (meshName.startsWith("stethoscope")) return "stethoscope";
		if (meshName.startsWith("measuring-tape")) return "measuring-tape";
		if (meshName.startsWith("cuff-") || meshName === "cuff-set") return "cuffs";
		if (meshName.startsWith("sphygmo") || meshName.startsWith("gauge")) return "gauge";
		if (meshName.startsWith("tray")) return "tray";
		return null;
	}

	private _resolveTargetPosition(targetKey: string, actionType?: string): Vector3 {
		const aboveVisibleBounds = (node: TransformNode, clearance: number): Vector3 => {
			node.computeWorldMatrix(true);
			const bounds = node.getHierarchyBoundingVectors(true);
			return new Vector3(
				(bounds.min.x + bounds.max.x) / 2,
				bounds.max.y + clearance,
				(bounds.min.z + bounds.max.z) / 2,
			);
		};

		if (actionType && valveActions.includes(actionType)) {
			const valve = this._scene.getMeshByName("instrument-valve");
			if (valve) return aboveVisibleBounds(valve, 0.035);
		}

		if (actionType === "cubital-artery-palpated" || actionType === "chestpiece-placed") {
			const armSide = this._app.getSimulationSnapshot()?.config.arm ?? "direito";
			const arm = this._scene.getMeshByName(`patient-forearm-${armSide}`);
			const wrist = this._scene.getMeshByName(`patient-wrist-${armSide}`);
			if (arm && wrist) {
				// The cubital fossa sits just distal to the elbow, between the arm and wrist anchors.
				return Vector3.Lerp(arm.getAbsolutePosition(), wrist.getAbsolutePosition(), 0.3)
					.addInPlace(new Vector3(0, 0.025, 0));
			}
		}

		switch (targetKey) {
			case "hygiene-station": {
				const sanitizer = this._scene.getTransformNodeByName("sanitizer-root");
				if (sanitizer) return aboveVisibleBounds(sanitizer, 0.035);
				const soap = this._scene.getMeshByName("Soap_blinn1_0");
				if (soap) return aboveVisibleBounds(soap, 0.06);
				break;
			}
			case "stethoscope": {
				const steth = this._scene.getTransformNodeByName("stethoscope-root");
				if (steth) return steth.position.clone().addInPlace(new Vector3(0, 0.18, 0));
				break;
			}
			case "tray": {
				const tray = this._scene.getMeshByName("tray");
				if (tray) return aboveVisibleBounds(tray, 0.14);
				break;
			}
			case "patient": {
				const patient = this._scene.getTransformNodeByName("patient-root");
				if (patient) return patient.getAbsolutePosition().clone().addInPlace(new Vector3(0, 0.85, 0));
				break;
			}
			case "dialogue-trigger": {
				if (this._dialogueTriggerRoot) return this._dialogueTriggerRoot.position.clone();
				break;
			}
			case "patient-arm": {
				const armSide = this._app.getSimulationSnapshot()?.config.arm ?? "direito";
				const arm = this._scene.getMeshByName(`patient-forearm-${armSide}`);
				if (arm) return arm.getAbsolutePosition().clone().addInPlace(new Vector3(0, 0.15, 0));
				break;
			}
			case "cuff": {
				const armSide = this._app.getSimulationSnapshot()?.config.arm ?? "direito";
				const sleeve = this._scene.getMeshByName("fitted-cuff-sleeve");
				if (sleeve) return sleeve.getAbsolutePosition().clone().addInPlace(new Vector3(0, 0.16, 0));
				const arm = this._scene.getMeshByName(`patient-forearm-${armSide}`);
				if (arm) return arm.getAbsolutePosition().clone().addInPlace(new Vector3(0, 0.16, 0));
				break;
			}
			case "patient-wrist": {
				const armSide = this._app.getSimulationSnapshot()?.config.arm ?? "direito";
				const wrist = this._scene.getMeshByName(`patient-wrist-${armSide}`);
				if (wrist) return wrist.getAbsolutePosition().clone().addInPlace(new Vector3(0, 0.16, 0));
				break;
			}
			case "cuffs": {
				const cuffSet = this._scene.getTransformNodeByName("cuff-set");
				if (cuffSet) return cuffSet.position.clone().addInPlace(new Vector3(0, 0.22, 0));
				break;
			}
			case "gauge": {
				const dial = this._scene.getTransformNodeByName("sphygmo-root")?.getChildMeshes()
					.find(mesh => mesh.metadata?.logicalTarget === "gauge");
				if (dial) return aboveVisibleBounds(dial, 0.09);
				break;
			}
			case "record": {
				const clip = this._scene.getMeshByName("Clipboard_blinn1_0");
				if (clip) return aboveVisibleBounds(clip, 0.14);
				break;
			}
		}

		return new Vector3(0, 1.5, 0);
	}

	public executeActiveActionFromScene(mesh?: Mesh): boolean {
		const action = this._app.getCurrentSimulationAction();
		const snapshot = this._app.getSimulationSnapshot();
		if (!action || !snapshot) return false;

		const config = snapshot.config;
		let event: InteractionEvent | null = null;

		switch (action.type) {
			case "hand-hygiene-performed":
				event = { type: action.type, target: "hygiene-station", value: true };
				break;
			case "chestpiece-disinfected":
			case "earpieces-disinfected":
				event = { type: action.type, target: "stethoscope", value: "cotton-alcohol-70" };
				break;
			case "materials-gathered":
				event = { type: action.type, target: "tray", value: [...requiredMaterials] };
				break;
			case "cuff-selected": {
				const selectedCuff = mesh?.metadata?.cuffId ?? eligibleCuffs(config.patient.armCircumferenceCm)[0] ?? "adult";
				event = { type: action.type, target: "cuffs", value: selectedCuff };
				break;
			}
			case "circumference-measured":
				event = { type: action.type, target: "measuring-tape", value: config.patient.armCircumferenceCm };
				break;
			case "cuff-offset-measured":
				event = { type: action.type, target: "cuff", value: 2.5 };
				break;
			case "eye-level-aligned":
				event = { type: action.type, target: "gauge", value: true };
				break;
			case "radial-pulse-palpated":
				event = { type: action.type, target: "patient-wrist", value: true };
				break;
			case "pulse-disappeared":
				// The learner reports the pulse gone at the pressure they pumped to.
				event = { type: action.type, target: "cuff", value: snapshot.instruments.cuffPressure };
				break;
			case "slow-deflation-performed":
				event = { type: action.type, target: "cuff", value: true };
				break;
			case "pulse-reappearance-recorded":
				event = { type: action.type, target: "gauge", value: this._roundedReading(snapshot.instruments.cuffPressure) };
				break;
			case "estimation-air-released":
			case "remaining-air-released":
			case "sounds-at-zero-confirmed":
				event = { type: action.type, target: action.target, value: 0 };
				break;
			case "estimation-wait-finished":
				this._app.advanceSimulatedTime(clinicalParameters.estimationWait.minMs);
				event = { type: action.type, target: "cuff", value: true };
				break;
			case "quiet-rest-finished":
				this._app.advanceSimulatedTime(300000);
				event = { type: action.type, target: "patient", value: true };
				break;
			case "earpieces-placed":
				event = { type: action.type, target: "stethoscope", value: true };
				break;
			case "cubital-artery-palpated":
				event = { type: action.type, target: "patient-arm", value: true };
				break;
			case "chestpiece-placed":
				event = { type: action.type, target: action.target, value: "bell" };
				break;
			case "inflation-stopped":
				event = { type: action.type, target: "cuff", value: true };
				break;
			case "rapid-inflation-increment": {
				const targetPressure = snapshot.instruments.cuffPressure + clinicalParameters.inflation.increment;
				event = { type: action.type, target: "cuff", value: targetPressure };
				break;
			}
			case "deflation-started":
				event = { type: action.type, target: "cuff", value: 2 };
				break;
			case "first-sound-recorded":
				event = { type: action.type, target: "gauge", value: this._roundedReading(snapshot.instruments.cuffPressure) };
				break;
			case "regular-beats-confirmed":
				event = { type: action.type, target: "stethoscope", value: true };
				break;
			case "sound-disappearance-recorded":
			case "muffling-recorded":
				event = { type: action.type, target: "gauge", value: this._roundedReading(snapshot.instruments.cuffPressure) };
				break;
			case "disappearance-confirmed": {
				event = { type: action.type, target: "stethoscope", value: this._roundedReading(snapshot.instruments.cuffPressure) };
				break;
			}
			case "cuff-removed":
				event = { type: action.type, target: "cuff", value: true };
				break;
			case "three-values-recorded":
			case "measurement-documented": {
				const measuredSystolic = Number(snapshot.observations["identify-systolic:first-sound-recorded"] ?? config.pressure.systolic);
				const diastolicObservation = config.persistentSounds
					? "persistent-sounds:muffling-recorded"
					: "identify-diastolic:sound-disappearance-recorded";
				const measuredDiastolic = Number(snapshot.observations[diastolicObservation] ?? config.pressure.diastolic);
				const record: MeasurementRecord = {
					systolic: measuredSystolic,
					diastolic: measuredDiastolic,
					...(config.persistentSounds ? { zero: 0 } : {}),
					dateTime: new Date().toISOString().slice(0, 16),
					arm: config.arm,
					position: "sentado",
					professional: "Enf. Vinicius - COREN 123456",
					performed: true,
				};
				event = { type: action.type, target: "record", value: record };
				break;
			}
			default:
				event = { type: action.type, target: action.target, value: true };
				break;
		}

		if (event) {
			return this.dispatchAction(event);
		}
		return false;
	}

	private _roundedReading(pressure: number): number {
		return Math.round(pressure / 2) * 2;
	}

	private _dispatchInflationIncrement(): boolean {
		const snapshot = this._app.getSimulationSnapshot();
		const action = this._app.getCurrentSimulationAction();
		if (!snapshot || !action) return false;
		const nextPressure = snapshot.instruments.cuffPressure + clinicalParameters.inflation.increment;
		if (action.type === "pulse-disappeared") {
			if (nextPressure > maxGaugePressure) return false;
			return this.dispatchAction({ type: "estimation-inflation-increment", target: "cuff", value: nextPressure });
		}
		if (action.rule !== "inflate" && action.rule !== "inflate-stop") return false;
		return this.dispatchAction({ type: "rapid-inflation-increment", target: "cuff", value: nextPressure });
	}

	public canGrabStethoscope(): boolean {
		const action = this._app.getCurrentSimulationAction();
		return action?.type === "earpieces-placed";
	}

	public handleHandGrabInteraction(position: Vector3): boolean {
		// Bulb/valve use the dedicated held-grip/contact path; this fallback
		// remains for the other clinical targets and the stethoscope workflow.
		const action = this._app.getCurrentSimulationAction();
		if (!action || action.type === "earpieces-placed"
			|| action.rule === "inflate" || action.rule === "inflate-stop" || action.rule === "deflation") return false;

		if ((action.type === "chestpiece-disinfected" || action.type === "earpieces-disinfected") && !this._cottonReady
			&& Vector3.Distance(position, this._cottonPosition()) < 0.15) {
			return this._takeCotton();
		}
		const targetPosition = this._resolveTargetPosition(action.target, action.type);
		if (Vector3.Distance(position, targetPosition) > 0.45) return false;

		if (action.type === "chestpiece-disinfected" || action.type === "earpieces-disinfected") {
			const part = (["bell", "earpiece"] as const).flatMap(name => this._stethoscopePartMeshes(name))
				.map(mesh => ({ mesh, distance: Vector3.Distance(position, mesh.getBoundingInfo().boundingBox.centerWorld) }))
				.sort((a, b) => a.distance - b.distance)[0];
			return part && part.distance < 0.15 ? this.handleMeshInteraction(part.mesh) : false;
		}

		const targetMesh = this._scene.meshes.find((mesh): mesh is Mesh =>
			mesh instanceof Mesh
			&& (mesh.metadata?.logicalTarget ?? this._resolveLogicalTarget(mesh.name)) === action.target
			&& mesh.isPickable
		);
		if (!targetMesh) return false;

		return this.handleMeshInteraction(targetMesh);
	}

	public handleStethoscopeRelease(position: Vector3): boolean {
		const action = this._app.getCurrentSimulationAction();
		if (!action || !this.canGrabStethoscope()) return false;

		const camera = this._scene.activeCamera;
		const destination = camera?.globalPosition ?? null;
		const tolerance = 0.65;
		if (!destination || Vector3.Distance(position, destination) > tolerance) {
			this._showFeedback("Leve o estetoscópio até o local indicado antes de soltá-lo.", false);
			this._audio.playChime(false);
			return false;
		}

		const stethoscope = this._scene.getTransformNodeByName("stethoscope-root");
		const mesh = stethoscope?.getChildMeshes().find(child => child instanceof Mesh);
		return this.executeActiveActionFromScene(mesh as Mesh | undefined);
	}

	public dispatchAction(event: InteractionEvent): boolean {
		if (this._isSpokenStep()) return false;
		const result = this._app.dispatchSimulationEvent(event);
		if (!result) return false;

		if (result.accepted) {
			this._applyAcceptedVisual(event);
			if (result.inaccurate) {
				// Any reading is recorded; only the tutorial says it is off. Without guidance it shows in the debrief.
				const guided = !this._isEvaluationMode();
				this._showFeedback(guided
					? result.feedback
					: "Leitura registrada.", !guided);
				this._audio.playChime(!guided);
				this._updateGuidance();
				return true;
			}
			const cue = this._isEvaluationMode() ? undefined : tutorialSuccessCues[event.type];
			this._showFeedback(cue ?? (result.feedback || "Ação realizada corretamente."), true);
			this._audio.playChime(true);
			this._updateGuidance();
			if (event.type === "measurement-documented" && this._app.getSimulationSnapshot()?.completed) {
				this._presentDebrief();
			}
			return true;
		} else {
			this._showFeedback(result.feedback || "Ação não aceita.", false);
			this._audio.playChime(false);
			return false;
		}
	}

	public openDialogueModal(): void {
		if (!this._isEvaluationMode()) return;
		this._dialogueOpen = true;
		this._updateGuidance();
	}

	public closeDialogueModal(): void {
		this._dialogueOpen = false;
		this._updateGuidance();
	}

	public triggerDialogueTopic(topicId: DialogueTopic): void {
		if (!this._isEvaluationMode()) return;
		if (topicId === "explain-and-rest") {
			// Five minutes, or long enough to cover a recent coffee or exercise the patient reported.
			this._app.advanceSimulatedTime(this._app.getRequiredRestMs());
		}

		const result = this._app.dispatchLateralDialogue(topicId);
		if (!result) return;

		this._lastDialogueText = result.dialogueText;

		if (result.accepted) {
			this._showFeedback(result.feedback, true);
			this._audio.playChime(true);
		} else {
			this._showFeedback(result.feedback, false);
			this._audio.playChime(false);
		}

		this._updateGuidance();
	}

	private _isSpokenStep(): boolean {
		return !this._isEvaluationMode() && spokenTopics.includes(this._app.getSimulationSnapshot()?.currentStepId as SpokenTopic);
	}

	private _renderSpokenDialogue(): void {
		if (!this._guidanceCard) return;
		this._guidanceCard.classList.add("spoken-dialogue-hud");
		const text = this._spokenSubtitle || "Vá à frente do paciente para iniciar a conversa automaticamente.";
		this._guidanceCard.innerHTML = '<h3>Modo de diálogo</h3><p aria-live="polite"></p><small>Áudio em português • legendas automáticas</small>';
		this._guidanceCard.querySelector("p")!.textContent = text;
		if (this._spokenSkipNotice) {
			const notice = document.createElement("small");
			notice.textContent = this._spokenSkipNotice;
			notice.setAttribute("role", "status");
			this._guidanceCard.appendChild(notice);
		}
		if (this._speaking) {
			const skipButton = document.createElement("button");
			skipButton.type = "button";
			skipButton.className = "button secondary";
			skipButton.textContent = "Pular fala";
			skipButton.setAttribute("aria-label", "Pular fala atual e continuar a conversa");
			skipButton.addEventListener("click", () => this._skipSpokenLine());
			if (!this._spokenSkipPending) this._guidanceCard.appendChild(skipButton);
		}
		this._arrowRoot?.setEnabled(false);
		this._xrDialogueTargets.forEach(target => target.setEnabled(false));
		this._xrDialogueSkipRoot?.setEnabled(true);
		this._xrDialogueSkipTarget?.setEnabled(this._speaking && !this._spokenSkipPending);
		this._xrPressureBoardRoot?.setEnabled(false);
		this._xrSlateRoot?.setEnabled(false);
		if (this._xrDialogueSkipTexture) {
			this._drawPatientDialogueSkipCard(this._xrDialogueSkipTexture.getContext() as unknown as CanvasRenderingContext2D, text);
			this._xrDialogueSkipTexture.update();
		}
	}

	/** Compact speech and skip card anchored above the patient, outside the head-locked slate. */
	private _drawPatientDialogueSkipCard(ctx: CanvasRenderingContext2D, text: string): void {
		const font = "'Segoe UI', Arial, sans-serif";
		ctx.clearRect(0, 0, 512, 256);
		ctx.fillStyle = "#0F2620";
		ctx.strokeStyle = "#3F8F77";
		ctx.lineWidth = 3;
		ctx.beginPath();
		ctx.roundRect(3, 3, 506, 250, 22);
		ctx.fill();
		ctx.stroke();
		const line = text.replace(/^(Profissional|Paciente):\s*/, "");
		const label = text.startsWith("Profissional:") ? "PROFISSIONAL" : text.startsWith("Paciente:") ? "PACIENTE" : "ORIENTAÇÃO";
		ctx.textAlign = "left";
		ctx.textBaseline = "alphabetic";
		ctx.fillStyle = "#BCEBD9";
		ctx.font = `bold 20px ${font}`;
		ctx.fillText(label, 20, 30);
		ctx.fillStyle = "#FFFFFF";
		ctx.font = `24px ${font}`;
		const wrapped = this._wrapLines(ctx, line, 468);
		const lines = wrapped.slice(0, 3);
		if (wrapped.length > 3) lines[2] = lines[2].replace(/\s*\S*$/, "…");
		lines.forEach((lineText, index) => ctx.fillText(lineText, 20, 62 + index * 31));
		ctx.fillStyle = "#175C48";
		ctx.strokeStyle = "#BCEBD9";
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.roundRect(18, 190, 476, 52, 14);
		ctx.fill();
		ctx.stroke();
		ctx.fillStyle = "#FFFFFF";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.font = `bold 26px ${font}`;
		ctx.fillText(this._spokenSkipPending ? "FALA PULADA" : "TOQUE PARA PULAR A FALA  ›", 256, 216);
	}

	/** Splits text into lines no wider than maxWidth with the font currently set on ctx. */
	private _wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
		const lines: string[] = [];
		let line = "";
		for (const word of text.split(" ")) {
			const candidate = line ? `${line} ${word}` : word;
			if (line && ctx.measureText(candidate).width > maxWidth) {
				lines.push(line);
				line = word;
			} else {
				line = candidate;
			}
		}
		if (line) lines.push(line);
		return lines;
	}

	/**
	 * Chat-style dialogue slate: the professional speaks from the left in green,
	 * the patient answers from the right in light grey, and the previous line stays
	 * above, dimmed. Text is sized to fill the bubble so it stays readable in a headset.
	 */
	private _drawSpokenDialogueCard(ctx: CanvasRenderingContext2D, text: string): void {
		const font = "'Segoe UI', Arial, sans-serif";
		const width = 1024;
		const height = 512;
		ctx.clearRect(0, 0, width, height);
		ctx.textBaseline = "alphabetic";

		// Dark card: easier on the eyes in a headset than a bright panel.
		ctx.fillStyle = "rgba(15, 38, 32, 0.97)";
		ctx.strokeStyle = "#3f8f77";
		ctx.lineWidth = 4;
		ctx.beginPath();
		ctx.roundRect(4, 4, width - 8, height - 8, 34);
		ctx.fill();
		ctx.stroke();
		ctx.save();
		ctx.beginPath();
		ctx.roundRect(6, 6, width - 12, height - 12, 32);
		ctx.clip();
		ctx.fillStyle = "#1b5947";
		ctx.fillRect(6, 6, width - 12, 80);
		ctx.restore();

		ctx.fillStyle = "#ffffff";
		ctx.font = `bold 30px ${font}`;
		ctx.fillText("Conversa com o paciente", 40, 58);

		// Step pills: the three initial topics, or just the result announcement.
		const topic = this._app.getSimulationSnapshot()?.currentStepId as SpokenTopic;
		const topicIndex = spokenTopics.indexOf(topic);
		const pills = topicIndex < 3 ? ["Identificação", "Preparo", "Orientações"] : ["Resultado"];
		const activePill = topicIndex < 3 ? topicIndex : 0;
		ctx.font = `bold 20px ${font}`;
		const widths = pills.map(label => ctx.measureText(label).width + 30);
		let pillX = width - 36 - widths.reduce((sum, w) => sum + w, 0) - (pills.length - 1) * 10;
		pills.forEach((label, index) => {
			const done = index < activePill;
			const active = index === activePill;
			ctx.fillStyle = active ? "#ffffff" : done ? "#2f7d66" : "rgba(255,255,255,0.0)";
			ctx.strokeStyle = active ? "#ffffff" : done ? "#2f7d66" : "#74b39d";
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.roundRect(pillX, 34, widths[index], 36, 18);
			ctx.fill();
			ctx.stroke();
			ctx.fillStyle = active ? "#14403a" : done ? "#ffffff" : "#b9dccf";
			ctx.fillText(label, pillX + 15, 59);
			pillX += widths[index] + 10;
		});

		const hasLine = Boolean(this._spokenSubtitle);
		const speakerOf = (line: string): "professional" | "patient" | "narration" =>
			line.startsWith("Profissional:") ? "professional" : line.startsWith("Paciente:") ? "patient" : "narration";
		const bare = (line: string) => line.replace(/^(Profissional|Paciente):\s*/, "");
		const bubbleWidth = 800;
		const bubbleX = (speaker: ReturnType<typeof speakerOf>) => speaker === "professional" ? 36 : speaker === "patient" ? width - 36 - bubbleWidth : (width - bubbleWidth) / 2;
		let top = 104;

		if (!hasLine) {
			ctx.fillStyle = "#e6f2ec";
			ctx.font = `bold 40px ${font}`;
			ctx.textAlign = "center";
			ctx.fillText("Vamos conversar?", width / 2, 250);
			ctx.fillStyle = "#9ec5b8";
			ctx.font = `26px ${font}`;
			ctx.fillText("Aproxime-se e olhe para o paciente", width / 2, 296);
			ctx.textAlign = "left";
		} else {
			// Previous line, dimmed and truncated to two lines for context.
			if (this._previousSpokenLine) {
				const speaker = speakerOf(this._previousSpokenLine);
				const lines = this._wrapLines((ctx.font = `24px ${font}`, ctx), bare(this._previousSpokenLine), bubbleWidth - 40);
				const shown = lines.slice(0, 2);
				if (lines.length > 2) shown[1] = shown[1].replace(/\s*\S*$/, "") + "…";
				const boxHeight = 24 + shown.length * 30;
				ctx.globalAlpha = 0.42;
				ctx.fillStyle = speaker === "professional" ? "#2f7d66" : "#d9e4de";
				ctx.beginPath();
				ctx.roundRect(bubbleX(speaker), top, bubbleWidth, boxHeight, 22);
				ctx.fill();
				ctx.fillStyle = speaker === "professional" ? "#ffffff" : "#17342d";
				shown.forEach((line, index) => ctx.fillText(line, bubbleX(speaker) + 20, top + 36 + index * 30));
				ctx.globalAlpha = 1;
				top += boxHeight + 14;
			}

			const speaker = speakerOf(this._spokenSubtitle);
			const label = speaker === "professional" ? "PROFISSIONAL" : speaker === "patient" ? "PACIENTE" : "ORIENTAÇÃO";
			const content = bare(text);
			const available = 452 - top - 56;
			let size = 27;
			let lines: string[] = [];
			for (const candidate of [44, 40, 36, 32, 29, 27]) {
				ctx.font = `${candidate}px ${font}`;
				lines = this._wrapLines(ctx, content, bubbleWidth - 48);
				size = candidate;
				if (lines.length * Math.round(candidate * 1.22) <= available) break;
			}
			const lineHeight = Math.round(size * 1.22);
			const boxHeight = 56 + lines.length * lineHeight;
			const x = bubbleX(speaker);
			ctx.fillStyle = speaker === "professional" ? "#1f7a5f" : speaker === "patient" ? "#eef3ef" : "#294b43";
			ctx.beginPath();
			ctx.roundRect(x, top, bubbleWidth, boxHeight, 26);
			ctx.fill();
			// Tail pointing toward the speaker's side.
			if (speaker !== "narration") {
				const left = speaker === "professional";
				ctx.beginPath();
				ctx.moveTo(left ? x : x + bubbleWidth, top + 22);
				ctx.lineTo(left ? x - 16 : x + bubbleWidth + 16, top + 36);
				ctx.lineTo(left ? x : x + bubbleWidth, top + 50);
				ctx.closePath();
				ctx.fill();
			}
			ctx.font = `bold 20px ${font}`;
			ctx.fillStyle = speaker === "professional" ? "#c8efe0" : speaker === "patient" ? "#2a6b57" : "#9ec5b8";
			ctx.fillText(label, x + 24, top + 34);
			ctx.font = `${speaker === "narration" ? "italic " : ""}${size}px ${font}`;
			ctx.fillStyle = speaker === "patient" ? "#17342d" : "#ffffff";
			lines.forEach((line, index) => ctx.fillText(line, x + 24, top + 34 + lineHeight * (index + 1)));
		}

		ctx.strokeStyle = "#2c5a4d";
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.moveTo(40, 462);
		ctx.lineTo(width - 40, 462);
		ctx.stroke();
		ctx.fillStyle = "#8fb8aa";
		ctx.font = `22px ${font}`;
		ctx.fillText(hasLine ? "Áudio em português · acompanhe as legendas" : "A conversa começa automaticamente", 40, 492);
		if (this._speaking && !this._spokenSkipPending) {
			ctx.fillStyle = "#bcebd9";
			ctx.font = `bold 18px ${font}`;
			ctx.textAlign = "right";
			ctx.fillText("Pule a fala no botão acima do paciente", 984, 492);
			ctx.textAlign = "left";
		}
		if (this._spokenSkipNotice) {
			ctx.fillStyle = "#ffd166";
			ctx.font = `bold 18px ${font}`;
			ctx.fillText(this._spokenSkipNotice, 40, 438);
		}
	}

	private _updateSpokenDialogue(): void {
		const root = this._xrSlateRoot;
		const camera = this._scene.activeCamera;
		if (!root || !camera) return;
		if (!this._isSpokenStep()) {
			this._xrDialogueSkipRoot?.setEnabled(false);
			if (this._slateRestPosition) {
				root.position.copyFrom(this._slateRestPosition);
				if (this._xrSlatePlane) {
					this._xrSlatePlane.scaling.setAll(1);
					this._xrSlatePlane.renderingGroupId = 0;
				}
				root.rotationQuaternion = null;
				root.rotation.copyFrom(this._slateRestRotation!);
				this._slateRestPosition = null;
			}
			this._xrSlateRoot?.setEnabled(true);
			return;
		}
		this._xrSlateRoot?.setEnabled(false);
		// Keep the card above the patient and turn its readable side toward the learner.
		camera.computeWorldMatrix();
		const skipRoot = this._xrDialogueSkipRoot;
		if (skipRoot) {
			const towardCamera = camera.globalPosition.subtract(skipRoot.position);
			towardCamera.y = 0;
			if (towardCamera.lengthSquared() > 0.0001) {
				skipRoot.rotation.y = Math.atan2(-towardCamera.x, -towardCamera.z);
			}
		}
		if (this._speaking) return;
		const patient = this._scene.getTransformNodeByName("patient-root");
		if (!patient) return;
		const bounds = patient.getHierarchyBoundingVectors(true);
		const center = bounds.min.add(bounds.max).scale(0.5);
		const towardPatient = center.subtract(camera.globalPosition);
		towardPatient.y = 0;
		if (towardPatient.length() > clinicalLayout.dialogueApproachRadius) return;
		const forward = camera.getForwardRay().direction.clone();
		forward.y = 0;
		// Accept natural approach positions around the patient, not a hidden station waypoint.
		if (towardPatient.length() > 0.25 && Vector3.Dot(forward.normalize(), towardPatient.normalize()) < 0.35) return;
		void this._playSpokenTopic(this._app.getSimulationSnapshot()!.currentStepId as SpokenTopic);
	}

	/** Shows a new spoken line, keeping the one it replaces as context on the slate. */
	private _showSpokenLine(text: string): void {
		this._spokenSkipPending = false;
		const shown = this._spokenSubtitle.replace(/ \(Áudio indisponível; acompanhe a legenda\.\)$/, "");
		if (shown && shown !== text) this._previousSpokenLine = shown;
		this._spokenSubtitle = text;
	}

	private _skipSpokenLine(): void {
		if (!this._speaking || this._spokenSkipPending) return;
		this._spokenSkipPending = true;
		this._spokenSkipNotice = "Fala pulada · seguindo a conversa";
		if (this._spokenSkipNoticeTimeout) clearTimeout(this._spokenSkipNoticeTimeout);
		this._spokenSkipNoticeTimeout = setTimeout(() => {
			this._spokenSkipNotice = "";
			this._spokenSkipNoticeTimeout = null;
			if (this._isSpokenStep() && this._speaking) this._renderSpokenDialogue();
			else this._updateGuidance();
		}, 1800);
		this._dialogueAudio.skip();
		if (this._speechUtterance) window.speechSynthesis?.cancel();
		this._cancelSpeech?.();
		this._renderSpokenDialogue();
	}

	private _speak(text: string, useRecording = true): Promise<void> {
		const patient = this._app.getSimulationSnapshot()?.config.patient;
		const patientCase = patientCases.find(({ config }) => config.patient.name === patient?.name
			&& config.patient.dateOfBirth === patient?.dateOfBirth && config.patient.voiceProfile === patient?.voiceProfile);
		const profile = this._dialogueAudio.hasNaturalPack ? patientCase?.id ?? "shared" : patient?.voiceProfile ?? "male";
		const recording = useRecording ? this._dialogueAudio.getClip(text, profile) : undefined;
		if (recording) {
			this._showSpokenLine(text);
			this._renderSpokenDialogue();
			return this._dialogueAudio.play(recording).then(played => {
				if (!played && !this._disposed) return this._speak(text, false);
			});
		}
		this._showSpokenLine(text);
		this._renderSpokenDialogue();
		return new Promise(resolve => {
			let finished = false;
			let usingSubtitles = false;
			let timer: ReturnType<typeof setTimeout> | null = null;
			let utterance: SpeechSynthesisUtterance | null = null;
			const clearTimer = () => {
				if (timer !== null) clearTimeout(timer);
				if (this._speechTimer === timer) this._speechTimer = null;
				timer = null;
			};
			const detachSpeech = () => {
				if (!utterance) return;
				utterance.onend = null;
				utterance.onerror = null;
			};
			const finish = () => {
				if (finished) return;
				finished = true;
				clearTimer();
				detachSpeech();
				if (this._speechUtterance === utterance) this._speechUtterance = null;
				if (this._cancelSpeech === finish) this._cancelSpeech = null;
				resolve();
			};
			this._cancelSpeech = finish;
			const fallback = () => {
				if (finished || usingSubtitles || this._disposed) return;
				usingSubtitles = true;
				// Retire the speech watchdog before starting the subtitle reading timer.
				clearTimer();
				detachSpeech();
				if (utterance) window.speechSynthesis.cancel();
				this._spokenSubtitle = text + " (Áudio indisponível; acompanhe a legenda.)";
				this._renderSpokenDialogue();
				timer = setTimeout(finish, Math.max(3500, text.length * 65));
				this._speechTimer = timer;
			};
			if (!("speechSynthesis" in window)) { fallback(); return; }
			utterance = new SpeechSynthesisUtterance(text);
			this._speechUtterance = utterance;
			utterance.lang = "pt-BR";
			utterance.rate = 0.95;
			utterance.voice = window.speechSynthesis.getVoices().find(voice => voice.lang === "pt-BR") ?? null;
			utterance.onend = finish;
			utterance.onerror = fallback;
			// Some browsers neither start nor reject speech without user activation.
			timer = setTimeout(fallback, Math.max(15000, text.length * 160));
			this._speechTimer = timer;
			try {
				window.speechSynthesis.speak(utterance);
			} catch {
				fallback();
			}
		});
	}

	private async _playSpokenTopic(topic: SpokenTopic): Promise<void> {
		this._speaking = true;
		const snapshot = this._app.getSimulationSnapshot()!;
		const config = snapshot.config;
		const systolic = snapshot.observations["identify-systolic:first-sound-recorded"];
		const diastolic = snapshot.observations[config.persistentSounds ? "persistent-sounds:muffling-recorded" : "identify-diastolic:sound-disappearance-recorded"];
		const result = `Profissional: Sua pressão medida foi ${systolic} por ${diastolic} milímetros de mercúrio.${config.persistentSounds ? " Os sons persistiram até zero; o abafamento foi registrado." : ""}`;
		const patientResults = this._dialogueAudio.hasNaturalPack ? naturalPatient.results : dialoguePhrases["results-patient"];
		const reply = config.patient.voiceProfile === "female" ? patientResults.replace("Obrigado", "Obrigada") : patientResults;
		const exchanges: Record<SpokenTopic, string[]> = this._dialogueAudio.hasNaturalPack ? {
			"identify-patient": [naturalProfessional.identification, naturalIdentity(config.patient)],
			"check-readiness": [
				naturalProfessional.bladder, naturalPatient.bladder,
				naturalProfessional.exercise, naturalPatient.exercise,
				naturalProfessional.intake, naturalPatient.intake,
			],
			"explain-and-rest": [naturalProfessional.explanation, naturalPatient.explanation],
			"inform-patient": [result, reply],
		} : {
			"identify-patient": [dialoguePhrases["identification-professional"], `Paciente: Meu nome é ${config.patient.name} e nasci em ${config.patient.dateOfBirth}.`],
			"check-readiness": [dialoguePhrases["readiness-professional"], dialoguePhrases["readiness-patient"]],
			"explain-and-rest": [dialoguePhrases["explanation-professional"], dialoguePhrases["explanation-patient"]],
			"inform-patient": [result, reply],
		};
		for (const line of exchanges[topic]) {
			await this._speak(line);
			if (this._disposed) return;
		}
		if (topic === "explain-and-rest") {
			await this._speak(dialoguePhrases["rest-narrator"]);
			if (this._disposed) return;
			this._app.advanceSimulatedTime(300000);
		}
		this._app.completeSpokenDialogue(topic);
		if (this._isSpokenStep()) {
			// Continue the initial exchange without flashing the approach prompt again.
			await this._playSpokenTopic(this._app.getSimulationSnapshot()!.currentStepId as SpokenTopic);
			return;
		}
		this._speaking = false;
		this._spokenSubtitle = "";
		this._previousSpokenLine = "";
		this._updateGuidance();
	}

	private _initGuidanceHUD(): void {
		const existing = document.getElementById("step-guidance-hud");
		if (existing) existing.remove();

		const card = document.createElement("section");
		card.id = "step-guidance-hud";
		card.className = "step-guidance-hud";
		card.hidden = true;
		card.setAttribute("aria-label", "Instruções do procedimento");

		document.body.appendChild(card);
		this._guidanceCard = card;
	}

	public refreshGuidance(): void {
		this._updateGuidance();
	}

	/** Redraws the panel and keeps a recent feedback message, which the redraw would otherwise drop. */
	private _updateGuidance(): void {
		this._renderGuidance();
		this._applyFeedback();
	}

	private _renderGuidance(): void {
		const snapshot = this._app.getSimulationSnapshot();
		if (!snapshot || !this._guidanceCard) return;
		this._guidanceCard.classList.remove("spoken-dialogue-hud");
		const dialoguePanel = this._dialogueOpen && !snapshot.completed;
		this._xrDialogueTargets.forEach(target => target.setEnabled(dialoguePanel && target !== this._xrDialogueSkipTarget));

		if (snapshot.completed) {
			this._renderCompletionHUD(snapshot);
			return;
		}

		if (this._isSpokenStep()) {
			this._renderSpokenDialogue();
			return;
		}
		this._xrDialogueSkipRoot?.setEnabled(false);

		if (this._dialogueOpen) {
			this._renderDialogueHUD(snapshot);
			return;
		}

		this._renderPhysicalGuidanceHUD(snapshot);
	}

	private _renderPhysicalGuidanceHUD(snapshot: SessionState): void {
		if (!this._guidanceCard) return;

		const step = auscultatoryScenario.find(s => s.id === snapshot.currentStepId);
		const action = this._app.getCurrentSimulationAction();
		if (!step || !action) return;

		if (action.target === "gauge") this._moveSphygmomanometerNearPatient();
		const confirmationLabel = this._getConfirmationLabel(action.type);
		const isInflationStep = action.rule === "inflate" || action.rule === "inflate-stop";
		const isPumpingStep = isInflationStep || action.type === "pulse-disappeared";
		const disinfecting = action.type === "chestpiece-disinfected" || action.type === "earpieces-disinfected";
		const pressurePhase = this._isPressurePhase(step.id, action.type);
		const auscultating = pressureInteractionSteps.includes(step.id);
		const target = { ...(targetInfo[action.target] ?? { label: action.target, icon: "🎯", station: "overview" as const }) };
		if (isPumpingStep) {
			target.label = "Controles de pressão";
			target.icon = "🎛️";
		}
		if (disinfecting && !this._cottonReady) {
			target.label = "Algodão e álcool 70%";
			target.icon = "🧴";
		}
		if (action.target === "patient-arm" || action.target === "patient-wrist" || action.target === "cuff") {
			target.station = snapshot.config.arm;
		}
		if (action.target === "gauge" && this._sphygmomanometerPositioned) {
			target.station = snapshot.config.arm;
		}
		const listeningTarget = this._chestpiece.setListeningTarget(action.target === "stethoscope" && this._isPressurePhase(step.id, action.type));
		if (confirmationLabel && listeningTarget) {
			target.label = "Ausculta";
			target.icon = "👂";
			target.station = snapshot.config.arm;
		}
		const disinfectionPart = this._stethoscopePartMeshes(action.type === "chestpiece-disinfected" ? "bell" : "earpiece")[0];
		const findingCotton = disinfecting && !this._cottonReady;
		const targetPos = listeningTarget?.add(new Vector3(0, 0.09, 0)) ?? (findingCotton
			? this._cottonPosition().add(new Vector3(0, 0.09, 0))
			: disinfecting && disinfectionPart
				? disinfectionPart.getBoundingInfo().boundingBox.centerWorld.add(new Vector3(0, 0.12, 0))
				: this._resolveTargetPosition(
					action.target, action.type
				));
		if (action.target === "patient-arm") targetPos.y += 0.14;
		const targetChanged = Vector3.DistanceSquared(this._targetLerpPosition, targetPos) > 0.0025;
		this._targetLerpPosition.copyFrom(targetPos);
		// Don't leave the cue pointing between stations while it eases across the
		// room; a new checkpoint should identify its target immediately.
		if (targetChanged) this._arrowRoot?.position.copyFrom(targetPos);
		const guided = !this._isEvaluationMode();
		this._arrowRoot?.setEnabled(guided && !isPumpingStep);

		const progressPercent = this._getProgressPercent(snapshot);
		// Multi-action steps show which action is current so learners can tell
		// that an accepted action registered (B3).
		const actionCount = step.completionConditions.length;
		const actionProgress = actionCount > 1 ? `Ação ${snapshot.actionIndex + 1} de ${actionCount}` : "";
		this._xrConfirmationTarget?.setEnabled(Boolean(confirmationLabel));
		const confirmationHtml = confirmationLabel ? `
			<div class="step-actions-row">
				<button id="hud-confirm-action" class="step-action-button" type="button">✓ ${confirmationLabel}</button>
			</div>
		` : "";
		const firstSoundHint = action.type === "first-sound-recorded"
			? `<p class="step-detail">Ao ouvir a primeira batida, pause a deflação para manter a leitura e então registre a pressão exibida.</p>`
			: "";
		const pressureNow = snapshot.instruments.cuffPressure;
		const estimate = Number(snapshot.observations["estimate-systolic:pulse-reappearance-recorded"] ?? 0);
		const minimumStopPressure = estimate + clinicalParameters.inflation.minAboveEstimate;
		const canInflate = (isInflationStep && pressureNow + clinicalParameters.inflation.increment
			<= estimate + clinicalParameters.inflation.maxAboveEstimate)
			|| (action.type === "pulse-disappeared" && pressureNow + clinicalParameters.inflation.increment <= maxGaugePressure);
		// The target range is guidance; without it the learner works from their own estimate.
		const inflationGuidanceHtml = isInflationStep && guided ? `
			<p class="step-detail step-pressure-guidance">
				Estimativa registrada: ${estimate} mmHg. Faixa-alvo: ${minimumStopPressure}–${estimate + clinicalParameters.inflation.maxAboveEstimate} mmHg.
				${action.rule === "inflate-stop"
					? "A leitura atual está dentro da faixa; inicie a deflação. O próximo incremento de 10 mmHg ultrapassaria o limite."
					: "Infle em incrementos de 10 mmHg e inicie a deflação ao atingir a faixa."
			}</p>
		` : "";
		const estimateHints: Record<string, string> = {
			"pulse-disappeared": "Aperte a pera e observe o pulso no punho. Quando o pulso parar, confirme o desaparecimento.",
			"slow-deflation-performed": "Abra a válvula para desinflar lentamente, mantendo a palpação.",
			"pulse-reappearance-recorded": "Quando o pulso voltar, pause a deflação e registre a pressão exibida.",
		};
		const findingWrist = guided && action.type === "radial-pulse-palpated";
		const estimateGuidanceHtml = findingWrist ? `
			<p class="step-detail step-pressure-guidance">Confira se o manômetro marca 0 mmHg. No computador, clique no ponto marcado no punho para iniciar a palpação simulada. No XR, toque esse ponto com o indicador.</p>
		` : guided && step.id === "estimate-systolic" && estimateHints[action.type] ? `
			<p class="step-detail step-pressure-guidance">Pulso radial: <strong id="hud-pulse-state">${pressureNow < snapshot.config.pressure.systolic ? "palpável" : "ausente"}</strong>. ${estimateHints[action.type]}</p>
		` : "";
		const disinfectionHtml = guided && disinfecting ? `
			<p class="step-detail">${!this._cottonReady
				? "Pegue primeiro o algodão com álcool 70% na bandeja."
				: action.type === "chestpiece-disinfected" ? "Passe o algodão na campânula/diafragma." : "Agora passe o algodão nas olivas."}</p>
		` : "";
		// Without guidance, the controls stay the same through the measurement and reveal nothing about the step.
		const neutralHtml = !guided && pressurePhase ? `
			<div class="step-actions-row">
				<button id="hud-neutral-bulb" class="step-action-button secondary" type="button">＋ Apertar a pera</button>
				<button id="hud-neutral-valve" class="step-action-button secondary" type="button">🔧 Girar a válvula</button>
			</div>
			<div class="step-actions-row">
				<button id="hud-note-reading" class="step-action-button" type="button">📝 Anotar leitura</button>
				${auscultating ? '<button id="hud-note-auscultation" class="step-action-button" type="button">👂 Confirmar ausculta</button>' : ""}
			</div>
		` : "";
		const inflationHtml = canInflate && guided ? `
			<div class="step-actions-row">
				<button id="hud-inflate-button" class="step-action-button" type="button">＋ Inflar +10 mmHg</button>
			</div>
		` : "";
		const canControlDeflation = this._app.isPressureDeflationActive() && pressureNow > 0;
		const deflationControlLabel = canControlDeflation
			? (this._app.isPressureDeflationPaused() ? "Abrir válvula" : "Fechar válvula")
			: null;
		const deflationControlHtml = deflationControlLabel ? `
			<div class="step-actions-row">
				<button id="hud-deflation-control" class="step-action-button secondary" type="button">${deflationControlLabel}</button>
			</div>
		` : "";
		const pressureHtml = pressurePhase || findingWrist ? `
			<p class="step-detail">Pressão no manguito: <strong id="hud-cuff-pressure-value">${Math.round(pressureNow)} mmHg</strong></p>
		` : "";
		const pressureBoardActive = pressurePhase || action.rule === "estimation-wait";
		this._xrPressureBoardActive = pressureBoardActive;
		this._xrPressureBoardRoot?.setEnabled(pressureBoardActive);
		this._xrPressureBoardInstruction = !pressureBoardActive
			? "Acompanhe a leitura do manguito durante a medida."
			: action.rule === "estimation-wait" ? "Manguito vazio. Aguarde 30 segundos antes da próxima medida."
			: !guided ? "Use a pera e a válvula; anote a leitura no momento certo."
			: action.type === "pulse-disappeared" ? "Infle com a pera até o pulso radial desaparecer."
			: isPumpingStep ? "Segure a pera; afrouxe e aperte para inflar." : "Toque a válvula com o indicador da mão livre.";
		const boardControls: Array<{ label: string; logicalTarget: string }> = [];
		if (pressurePhase && guided) {
			if (canInflate) boardControls.push({ label: "＋ Inflar +10", logicalTarget: "inflate-action" });
			if (deflationControlLabel) boardControls.push({ label: deflationControlLabel, logicalTarget: "deflation-pause-action" });
			if (confirmationLabel) boardControls.push({ label: `✓ ${confirmationLabel}`, logicalTarget: "confirm-action" });
		} else if (pressurePhase) {
			if (deflationControlLabel) boardControls.push({ label: deflationControlLabel, logicalTarget: "deflation-pause-action" });
			boardControls.push({ label: "📝 Anotar leitura", logicalTarget: "note-reading" });
			if (auscultating) boardControls.push({ label: "👂 Confirmar ausculta", logicalTarget: "note-auscultation" });
		}
		this._xrPressureBoardControls = boardControls;
		this._xrPressureBoardPulse = this._app.getGuidanceMode() !== "tutorial" && step.id === "estimate-systolic" && palpatoryPressureActions.includes(action.type)
			&& action.type !== "estimation-air-released";
		this._positionXrPressureBoard();
		this._renderXrPressureBoard(pressureNow);

		let timerHtml = "";
		if (action.rule === "estimation-wait") {
			timerHtml = `
				<div class="step-actions-row">
					<button id="hud-timer-button" class="step-action-button" type="button">
						⏳ Concluir intervalo de 30 s (tempo simulado)
					</button>
				</div>
			`;
		}

		// Evaluation mode keeps the controls needed to operate the instruments but
		// hides the step, its target and the shortcut to the right station.
		const headline = guided ? step.prompt : unguidedHeadline;
		const detail = guided ? action.prompt : unguidedDetail;
		this._guidanceCard.innerHTML = `
			<div class="guidance-header">
				<span class="step-counter-badge">Progresso geral: ${progressPercent}%</span>
				<span class="step-target-badge">${guided ? `${target.icon} ${target.label}` : "🎓 Sem orientação"}</span>
			</div>
			<h3 class="step-headline">${headline}</h3>
			${guided && actionProgress ? `<p class="step-action-progress">${actionProgress}</p>` : ""}
			<p class="step-detail">${detail}</p>

			${pressureHtml}
			${this._sphygmomanometerPositioned && pressureInteractionSteps.includes(step.id) ? `<p class="step-detail">Em XR, feche a mão perto da pera para pegá-la; afrouxe e aperte os dedos para bombear (+10 mmHg). Abra a mão por um instante para devolvê-la à mesa. Toque a válvula metálica com o indicador da mão livre para iniciar, pausar ou retomar a deflação. No computador, clique na pera ou na válvula.</p>` : ""}
			${firstSoundHint}
			${disinfectionHtml}
			${estimateGuidanceHtml}
			${inflationHtml}
			${deflationControlHtml}
			${inflationGuidanceHtml}
			${timerHtml}
			${confirmationHtml}
			${neutralHtml}

			<div class="step-actions-row">
				<button id="hud-open-dialogue-btn" class="button secondary" type="button" style="width: 100%; display: flex; align-items: center; justify-content: center; gap: 8px;">
					💬 Diálogo com o Paciente (Ações Não-Bloqueantes)
				</button>
			</div>

			${guided ? `<div class="step-actions-row">
				<button id="hud-goto-station-button" class="button secondary" type="button" style="width: 100%; font-size: 13px;">
					📍 Ir até a estação (${target.station})
				</button>
			</div>` : ""}

			<div class="step-progress-container">
				<div class="step-progress-track">
					<div class="step-progress-fill" style="width: ${progressPercent}%;"></div>
				</div>
			</div>
			<div class="step-toast-feedback" id="hud-toast" hidden></div>
		`;

		if (!this._isEvaluationMode()) this._guidanceCard.querySelector("#hud-open-dialogue-btn")?.remove();
		const dialogueBtn = this._guidanceCard.querySelector("#hud-open-dialogue-btn") as HTMLButtonElement | null;
		dialogueBtn?.addEventListener("click", () => {
			this.openDialogueModal();
		});

		const timerBtn = this._guidanceCard.querySelector("#hud-timer-button") as HTMLButtonElement | null;
		timerBtn?.addEventListener("click", () => {
			this._app.advanceSimulatedTime(clinicalParameters.estimationWait.minMs);
			this.dispatchAction({ type: "estimation-wait-finished", target: "cuff", value: true });
		});
		const confirmBtn = this._guidanceCard.querySelector("#hud-confirm-action") as HTMLButtonElement | null;
		confirmBtn?.addEventListener("click", () => this.executeActiveActionFromScene());
		const inflateBtn = this._guidanceCard.querySelector("#hud-inflate-button") as HTMLButtonElement | null;
		inflateBtn?.addEventListener("click", () => this._dispatchInflationIncrement());
		const deflationControlBtn = this._guidanceCard.querySelector("#hud-deflation-control") as HTMLButtonElement | null;
		deflationControlBtn?.addEventListener("click", () => this._app.togglePressureDeflation());
		this._guidanceCard.querySelector("#hud-neutral-bulb")?.addEventListener("click", () => this._useInstrumentControl("instrument-bulb"));
		this._guidanceCard.querySelector("#hud-neutral-valve")?.addEventListener("click", () => this._useInstrumentControl("instrument-valve"));
		this._guidanceCard.querySelector("#hud-note-reading")?.addEventListener("click", () => this._noteReading());
		this._guidanceCard.querySelector("#hud-note-auscultation")?.addEventListener("click", () => this._noteAuscultation());

		const gotoBtn = this._guidanceCard.querySelector("#hud-goto-station-button") as HTMLButtonElement | null;
		gotoBtn?.addEventListener("click", () => {
			this._app.moveToStation(target.station);
		});

		// Update in-headset 3D slate
		if (guided) {
			const xrInstruction = actionProgress ? `${actionProgress} • ${action.prompt}` : action.prompt;
			this._renderXrSlate(progressPercent, step.prompt, xrInstruction, target.label, target.station, confirmationLabel, canInflate, deflationControlLabel, pressureBoardActive);
		} else {
			this._renderXrSlate(progressPercent, unguidedHeadline, unguidedDetail, "—", "—", confirmationLabel, canInflate, deflationControlLabel, pressureBoardActive);
		}
	}

	private _getConfirmationLabel(actionType?: string): string | null {
		if (actionType === "estimation-wait-finished") return "Avançar 30 s simulados";
		if (this._isEvaluationMode()) return null;
		switch (actionType) {
			case "pulse-disappeared": return "Pulso desapareceu";
			case "inflation-stopped": return "Iniciar deflação";
			case "deflation-started": return "Iniciar deflação";
			case "estimation-air-released": return "Liberar todo o ar";
			case "remaining-air-released": return "Liberar o ar restante";
			case "regular-beats-confirmed": return "Confirmar batidas regulares";
			case "disappearance-confirmed": return "Confirmar após 20–30 mmHg";
			case "sounds-at-zero-confirmed": return "Confirmar sons até zero";
			case "pulse-reappearance-recorded": return "Registrar estimativa sistólica";
			case "first-sound-recorded": return "Registrar primeiro som";
			case "sound-disappearance-recorded": return "Registrar diastólica (fim do som)";
			case "muffling-recorded": return "Registrar pressão de abafamento";
			default: return null;
		}
	}

	private _getProgressPercent(snapshot: SessionState): number {
		const completedCount = Object.values(snapshot.steps).filter(step =>
			step.status === "completed" || step.status === "skipped"
		).length;
		return Math.round((completedCount / auscultatoryScenario.length) * 100);
	}

	private _renderDialogueHUD(snapshot: SessionState): void {
		if (!this._guidanceCard) return;
		this._xrConfirmationTarget?.setEnabled(false);
		const progressPercent = this._getProgressPercent(snapshot);

		const done = this._dialogueTopicsDone(snapshot);
		const topicsHtml = evaluationDialogueTopics.map(topic => `
				<button class="dialogue-topic-button ${done[topic.id] ? 'completed' : ''}" data-topic="${topic.id}">
					<div class="topic-header">
						<span class="topic-title">${topic.title}</span>
						<span class="topic-status-badge ${done[topic.id] ? 'badge-done' : 'badge-pending'}">${done[topic.id] ? '✓ Realizado' : 'Pendente'}</span>
					</div>
					<p class="topic-description">${topic.description}</p>
				</button>`).join("");

		this._guidanceCard.innerHTML = `
			<div class="guidance-header">
				<span class="step-counter-badge" style="background: #0288d1;">Progresso geral: ${progressPercent}%</span>
				<span class="step-target-badge">💬 Paciente</span>
			</div>
			<div class="dialogue-header-row">
				<h3 class="step-headline">Diálogo e Anamnese com o Paciente</h3>
				<button id="hud-close-dialogue" class="dialogue-close-btn" type="button" aria-label="Fechar">✕</button>
			</div>
			<p class="step-detail">Identifique o momento clínico apropriado para cada pergunta. Estas ações não bloqueiam o procedimento e seu timing será avaliado no debriefing.</p>

			<div class="dialogue-topics-list">${topicsHtml}
			</div>
			<div class="step-progress-container">
				<div class="step-progress-track">
					<div class="step-progress-fill" style="width: ${progressPercent}%;"></div>
				</div>
			</div>

			${this._lastDialogueText ? `
				<div class="dialogue-speech-box">
					<div class="speech-role">🧑 Paciente respondeu:</div>
					<div class="speech-text">"${this._lastDialogueText}"</div>
				</div>
			` : ''}

			<div class="step-actions-row">
				<button id="hud-back-to-step" class="button secondary" type="button" style="width: 100%;">
					⬅ Continuar Procedimento Físico
				</button>
			</div>
			<div class="step-toast-feedback" id="hud-toast" hidden></div>
		`;

		const closeBtn = this._guidanceCard.querySelector("#hud-close-dialogue") as HTMLButtonElement | null;
		closeBtn?.addEventListener("click", () => this.closeDialogueModal());

		const backBtn = this._guidanceCard.querySelector("#hud-back-to-step") as HTMLButtonElement | null;
		backBtn?.addEventListener("click", () => this.closeDialogueModal());

		const topicBtns = this._guidanceCard.querySelectorAll<HTMLButtonElement>(".dialogue-topic-button");
		topicBtns.forEach(btn => {
			btn.addEventListener("click", () => {
				const topic = btn.getAttribute("data-topic") as DialogueTopic | null;
				if (topic) {
					this.triggerDialogueTopic(topic);
				}
			});
		});

		// Render XR slate dialogue mode
		this._renderXrSlateDialogue(done, progressPercent);
	}

	private _dialogueTopicsDone(snapshot: SessionState): Record<DialogueTopic, boolean> {
		const stepDone = (id: string) => snapshot.steps[id]?.status === "completed";
		const asked = (key: string) => snapshot.observations[key] !== undefined;
		return {
			"identify-patient": stepDone("identify-patient"),
			"check-readiness": stepDone("check-readiness"),
			"readiness-bladder": asked(readinessObservationKeys["readiness-bladder"]),
			"readiness-exercise": asked(readinessObservationKeys["readiness-exercise"]),
			"readiness-intake": asked(readinessObservationKeys["readiness-intake"]),
			"explain-and-rest": stepDone("explain-and-rest"),
			"inform-patient": stepDone("inform-patient"),
		};
	}

	private _presentDebrief(): void {
		const camera = this._scene.activeCamera;
		const slate = this._xrSlateRoot;
		if (!camera || !slate) return;
		if (camera instanceof WebXRCamera) {
			const record = this._scene.getMeshByName("Clipboard_blinn1_0");
			if (!record) return;
			slate.position.copyFrom(record.getBoundingInfo().boundingBox.centerWorld);
			slate.position.y = record.getBoundingInfo().boundingBox.maximumWorld.y + clinicalLayout.xrDebriefHeightAboveRecord;
			const towardLearner = camera.globalPosition.subtract(slate.position);
			if (towardLearner.x * towardLearner.x + towardLearner.z * towardLearner.z > 0.0001) {
				// The readable side of the plane faces local -Z.
				slate.rotation.y = Math.atan2(-towardLearner.x, -towardLearner.z);
			}
		} else if (camera instanceof UniversalCamera) {
			camera.cameraRotation.set(0, 0);
			camera.setTarget(slate.getAbsolutePosition());
		}
	}

	private _renderCompletionHUD(snapshot: SessionState): void {
		this._arrowRoot?.setEnabled(false);
		if (!this._guidanceCard) return;
		this._xrConfirmationTarget?.setEnabled(false);

		const report = buildDebrief(snapshot);
		this._guidanceCard.innerHTML = renderDebriefHtml(report);

		const restartBtn = this._guidanceCard.querySelector("#debrief-restart-btn") as HTMLButtonElement | null;
		restartBtn?.addEventListener("click", () => {
			void this._app.restartSimulation();
		});

		const menuBtn = this._guidanceCard.querySelector("#debrief-menu-btn") as HTMLButtonElement | null;
		menuBtn?.addEventListener("click", () => {
			this._app.returnToMenu();
		});

		this._renderXrSlateDebrief(report);
	}

	private _renderXrSlate(progressPercent: number, title: string, instruction: string, targetName: string, station: string, confirmationLabel: string | null, canInflate = false, deflationControlLabel: string | null = null, pressureBoardActive = false): void {
		if (!this._xrSlateTexture) return;
		this._xrSlateRoot?.setEnabled(true);
		const ctx = this._xrSlateTexture.getContext() as unknown as CanvasRenderingContext2D;
		const w = 1024;
		const h = 512;

		ctx.clearRect(0, 0, w, h);

		ctx.fillStyle = "rgba(16, 46, 37, 0.94)";
		ctx.strokeStyle = "rgba(0, 229, 255, 0.8)";
		ctx.lineWidth = 6;
		ctx.beginPath();
		ctx.roundRect(10, 10, w - 20, h - 20, 28);
		ctx.fill();
		ctx.stroke();

		ctx.fillStyle = "#00E5FF";
		ctx.font = "bold 32px 'Segoe UI', Arial, sans-serif";
		ctx.fillText(`PROGRESSO GERAL: ${progressPercent}% • ESTAÇÃO: ${station.toUpperCase()}`, 40, 70);

		ctx.fillStyle = "#81C784";
		ctx.font = "bold 28px 'Segoe UI', Arial, sans-serif";
		ctx.fillText(`🎯 Alvo: ${targetName}`, 40, 120);

		ctx.fillStyle = "#FFFFFF";
		ctx.font = "bold 38px 'Segoe UI', Arial, sans-serif";
		this._drawWrappedText(ctx, title, 40, 185, 940, 46);

		ctx.fillStyle = "#E0E0E0";
		ctx.font = "30px 'Segoe UI', Arial, sans-serif";
		this._drawWrappedText(ctx, instruction, 40, 310, 940, 40);

		if (pressureBoardActive) {
			ctx.fillStyle = "#80DEEA";
			ctx.font = "italic 26px 'Segoe UI', Arial, sans-serif";
			ctx.fillText("Segure a pera; afrouxe e aperte a mão para bombear.", 40, 440);
			ctx.fillText("Toque a válvula com o indicador da mão livre.", 40, 472);
		} else if (canInflate) {
			ctx.fillStyle = "#08765A";
			ctx.beginPath();
			ctx.roundRect(confirmationLabel ? 270 : 300, 390, confirmationLabel ? 220 : 424, 62, 14);
			ctx.fill();
			ctx.fillStyle = "#FFFFFF";
			ctx.font = "bold 26px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "center";
			ctx.fillText("＋ Inflar +10 mmHg", confirmationLabel ? 380 : 512, 430);
			ctx.textAlign = "left";
		}
		if (!pressureBoardActive && deflationControlLabel) {
			const paired = Boolean(confirmationLabel);
			const buttonX = paired ? 40 : 300;
			const buttonWidth = paired ? 430 : 424;
			ctx.fillStyle = "#08765A";
			ctx.beginPath();
			ctx.roundRect(buttonX, 390, buttonWidth, 62, 14);
			ctx.fill();
			ctx.fillStyle = "#FFFFFF";
			ctx.font = "bold 24px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "center";
			ctx.fillText(deflationControlLabel, buttonX + buttonWidth / 2, 430);
			if (confirmationLabel) {
				ctx.fillStyle = "#08765A";
				ctx.beginPath();
				ctx.roundRect(554, 390, 430, 62, 14);
				ctx.fill();
				ctx.fillStyle = "#FFFFFF";
				ctx.font = "bold 24px 'Segoe UI', Arial, sans-serif";
				ctx.fillText(`✓ ${confirmationLabel}`, 769, 430, 406);
			}
			ctx.textAlign = "left";
		}
		if (!pressureBoardActive && confirmationLabel && !deflationControlLabel) {
			ctx.fillStyle = "#08765A";
			ctx.beginPath();
			ctx.roundRect(canInflate ? 520 : 300, 390, canInflate ? 250 : 424, 62, 14);
			ctx.fill();
			ctx.fillStyle = "#FFFFFF";
			ctx.font = "bold 24px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "center";
			ctx.fillText(`✓ ${confirmationLabel}`, canInflate ? 645 : 512, 430, (canInflate ? 250 : 424) - 24);
			ctx.textAlign = "left";
		} else if (!pressureBoardActive && !canInflate && !deflationControlLabel) {
			ctx.fillStyle = "#FFD54F";
			ctx.font = "italic 26px 'Segoe UI', Arial, sans-serif";
			ctx.fillText("Interaja com o objeto 3D • Use o ícone de diálogo para falar com o paciente", 40, 465);
		}

		ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
		ctx.font = "18px 'Segoe UI', Arial, sans-serif";
		ctx.textAlign = "right";
		ctx.fillText("Mover: aponte para o chão e mantenha a pinça por 3 s", w - 40, 492);
		ctx.textAlign = "left";

		this._xrSlateTexture.update();
		this._xrConfirmationTarget?.setEnabled(Boolean(confirmationLabel) && !pressureBoardActive);
		this._xrInflateTarget?.setEnabled(canInflate && !pressureBoardActive);
		this._xrDeflationPauseTarget?.setEnabled(Boolean(deflationControlLabel) && !pressureBoardActive);
		if (this._xrConfirmationTarget) {
			const button = deflationControlLabel ? { x: 554, width: 430 }
				: canInflate ? { x: 520, width: 250 } : { x: 300, width: 424 };
			this._xrConfirmationTarget.position.x = ((button.x + button.width / 2) / w - 0.5) * 0.95;
			this._xrConfirmationTarget.position.y = (0.5 - (390 + 62 / 2) / h) * 0.50;
			this._xrConfirmationTarget.scaling.set(button.width / w * 0.95, 62 / h * 0.50, 1);
		}
		if (this._xrInflateTarget) this._xrInflateTarget.position.x = canInflate && confirmationLabel ? -0.20 : 0;
		if (this._xrDeflationPauseTarget) {
			this._xrDeflationPauseTarget.position.x = deflationControlLabel && confirmationLabel ? -0.213 : 0;
			this._xrDeflationPauseTarget.scaling.x = deflationControlLabel && confirmationLabel ? 2.0 : 1;
		}
	}

	private _renderXrSlateDialogue(done: Record<DialogueTopic, boolean>, progressPercent: number): void {
		if (!this._xrSlateTexture) return;
		const ctx = this._xrSlateTexture.getContext() as unknown as CanvasRenderingContext2D;
		const w = 1024;
		const h = 512;

		ctx.clearRect(0, 0, w, h);

		ctx.fillStyle = "rgba(10, 35, 45, 0.96)";
		ctx.strokeStyle = "rgba(0, 229, 255, 0.9)";
		ctx.lineWidth = 6;
		ctx.beginPath();
		ctx.roundRect(10, 10, w - 20, h - 20, 28);
		ctx.fill();
		ctx.stroke();

		ctx.fillStyle = "#00E5FF";
		ctx.font = "bold 30px 'Segoe UI', Arial, sans-serif";
		ctx.fillText("💬 CONVERSA COM O PACIENTE", 40, 64);
		ctx.fillStyle = "#B2EBF2";
		ctx.font = "20px 'Segoe UI', Arial, sans-serif";
		ctx.fillText("Toque ou aponte para um tópico. O momento escolhido é avaliado.", 40, 100);

		// Close button, drawn where its target is.
		const { top, rowHeight, rowGap, columns, columnWidth, close } = dialogueGrid;
		ctx.fillStyle = "rgba(0, 229, 255, 0.18)";
		ctx.strokeStyle = "#80DEEA";
		ctx.lineWidth = 3;
		ctx.beginPath();
		ctx.roundRect(close.x, close.y, close.width, close.height, 12);
		ctx.fill();
		ctx.stroke();
		ctx.fillStyle = "#FFFFFF";
		ctx.font = "bold 22px 'Segoe UI', Arial, sans-serif";
		ctx.textAlign = "center";
		ctx.fillText("✕ Fechar", close.x + close.width / 2, close.y + 34);

		evaluationDialogueTopics.forEach((topic, index) => {
			const x = columns[index % 2];
			const y = top + Math.floor(index / 2) * (rowHeight + rowGap);
			const isDone = done[topic.id];
			ctx.fillStyle = isDone ? "rgba(129, 199, 132, 0.22)" : "rgba(0, 229, 255, 0.14)";
			ctx.strokeStyle = isDone ? "#81C784" : "rgba(0, 229, 255, 0.6)";
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.roundRect(x, y, columnWidth, rowHeight, 12);
			ctx.fill();
			ctx.stroke();
			ctx.textAlign = "left";
			ctx.fillStyle = "#FFFFFF";
			ctx.font = "bold 26px 'Segoe UI', Arial, sans-serif";
			ctx.fillText(topic.short, x + 20, y + 45, columnWidth - 170);
			ctx.textAlign = "right";
			ctx.fillStyle = isDone ? "#A5D6A7" : "#B0BEC5";
			ctx.font = "20px 'Segoe UI', Arial, sans-serif";
			ctx.fillText(isDone ? "✓ Feito" : "Pendente", x + columnWidth - 18, y + 45);
		});
		ctx.textAlign = "left";

		if (this._lastDialogueText) {
			ctx.fillStyle = "#FFD54F";
			ctx.font = "italic 23px 'Segoe UI', Arial, sans-serif";
			this._drawWrappedText(ctx, `Paciente: "${this._lastDialogueText}"`, 40, 392, 940, 30);
		}

		ctx.fillStyle = "#81D4FA";
		ctx.font = "22px 'Segoe UI', Arial, sans-serif";
		ctx.fillText(`PROGRESSO GERAL: ${progressPercent}%`, 40, 475);
		ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
		ctx.fillRect(340, 457, 640, 18);
		ctx.fillStyle = "#00E5FF";
		ctx.fillRect(340, 457, 640 * (progressPercent / 100), 18);

		this._xrSlateTexture.update();
	}

	private _renderXrSlateDebrief(report: DebriefReport): void {
		if (!this._xrSlateTexture) return;
		const ctx = this._xrSlateTexture.getContext() as unknown as CanvasRenderingContext2D;
		const w = 1024;
		const h = 512;

		ctx.clearRect(0, 0, w, h);

		ctx.fillStyle = "rgba(16, 46, 37, 0.96)";
		ctx.strokeStyle = "rgba(0, 229, 255, 0.8)";
		ctx.lineWidth = 6;
		ctx.beginPath();
		ctx.roundRect(10, 10, w - 20, h - 20, 28);
		ctx.fill();
		ctx.stroke();

		ctx.fillStyle = "#00E5FF";
		ctx.font = "bold 30px 'Segoe UI', Arial, sans-serif";
		ctx.fillText("RELATÓRIO DE DEBRIEFING CLÍNICO • CONCLUÍDO", 40, 64);

		ctx.fillStyle = "#81C784";
		ctx.font = "bold 32px 'Segoe UI', Arial, sans-serif";
		ctx.fillText(`PONTUAÇÃO GERAL: ${report.totalScore} / 100`, 40, 112);
		ctx.font = "22px 'Segoe UI', Arial, sans-serif";
		ctx.fillText(`Procedimento ${report.physicalScore} • Medida ${report.measurementScore} • Comunicação ${report.communicationScore} • ${report.flawlessStepCount}/${report.physicalStepCount} etapas sem erros`, 40, 146, 944);

		const { readings } = report;
		const reading = (value: number | null) => value === null ? "—" : `${value}`;
		ctx.fillStyle = "#FFFFFF";
		ctx.font = "22px 'Segoe UI', Arial, sans-serif";
		const off = [readings.estimateAccurate, readings.systolicAccurate, readings.diastolicAccurate].some(accurate => accurate === false);
		ctx.fillStyle = off ? "#FFAB91" : "#FFFFFF";
		ctx.fillText(`Registrado: ${reading(readings.recordedSystolic)}/${reading(readings.recordedDiastolic)} mmHg (estimativa ${reading(readings.recordedEstimate)})${off ? " ⚠ fora da tolerância" : ""} • Referência: ${readings.referenceSystolic}/${readings.referenceDiastolic} mmHg`, 40, 190, 944);
		ctx.fillStyle = "#FFFFFF";

		ctx.font = "bold 24px 'Segoe UI', Arial, sans-serif";
		ctx.fillText("Comunicação:", 40, 236);
		ctx.font = "22px 'Segoe UI', Arial, sans-serif";
		ctx.fillStyle = "#E0E0E0";
		report.communication.forEach((record, index) => {
			ctx.fillText(`• ${record.title}: ${timingLabel(record)}`, 40, 266 + index * 28);
		});

		const readinessNotes = [
			...(report.readiness.missing.length ? [`faltou perguntar: ${report.readiness.missing.join("; ")}`] : []),
			...report.readiness.findings.filter(finding => !finding.startsWith("Identificado") || finding.includes("não aguardou")),
		];
		if (readinessNotes.length) {
			ctx.fillStyle = "#FFAB91";
			ctx.font = "20px 'Segoe UI', Arial, sans-serif";
			ctx.fillText(`Preparo: ${readinessNotes.join(" • ")}`, 40, 382, 944);
		}

		ctx.fillStyle = "#FFD54F";
		ctx.font = "italic 22px 'Segoe UI', Arial, sans-serif";
		if (report.stepsWithErrors.length) {
			const steps = report.stepsWithErrors.map(step => `Passo ${step.checklistNumber} (${step.errors}×)`).join(", ");
			this._drawWrappedText(ctx, `Tentativas incorretas: ${steps}`, 40, 414, 940, 28);
		} else {
			ctx.fillText("✓ Todas as etapas físicas sem tentativas incorretas.", 40, 414);
		}
		ctx.fillText("Use o painel “Reiniciar simulação” na parede para reiniciar ou voltar ao menu.", 40, 466);

		this._xrSlateTexture.update();
	}

	private _drawWrappedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number): void {
		const words = text.split(" ");
		let line = "";
		let currentY = y;

		for (const word of words) {
			const testLine = line + word + " ";
			const metrics = ctx.measureText(testLine);
			if (metrics.width > maxWidth && line !== "") {
				ctx.fillText(line, x, currentY);
				line = word + " ";
				currentY += lineHeight;
			} else {
				line = testLine;
			}
		}
		ctx.fillText(line, x, currentY);
	}

	private _showFeedback(message: string, isSuccess: boolean): void {
		this._feedbackState = { message: (isSuccess ? "✓ " : "⚠ ") + message, isSuccess, until: performance.now() + 3800 };
		this._applyFeedback();
		if (this._xrPressureBoardActive && this._app.getCurrentSimulationAction()?.type === "disappearance-confirmed") {
			this._renderXrPressureBoard(this._app.getSimulationSnapshot()?.instruments.cuffPressure ?? 0);
		}
	}

	/** Shows the current feedback message in the panel's toast until it expires. */
	private _applyFeedback(): void {
		const toast = this._guidanceCard?.querySelector("#hud-toast") as HTMLElement | null;
		if (this._feedbackTimeout) {
			clearTimeout(this._feedbackTimeout);
			this._feedbackTimeout = null;
		}
		const state = this._feedbackState;
		const remaining = state ? state.until - performance.now() : 0;
		if (!toast || !state || remaining <= 0) {
			if (toast) toast.hidden = true;
			return;
		}
		toast.textContent = state.message;
		toast.className = `step-toast-feedback ${state.isSuccess ? "step-toast-success" : "step-toast-warning"}`;
		toast.hidden = false;
		this._feedbackTimeout = setTimeout(() => {
			toast.hidden = true;
			this._feedbackState = null;
			if (this._xrPressureBoardActive) this._renderXrPressureBoard(this._app.getSimulationSnapshot()?.instruments.cuffPressure ?? 0);
		}, remaining);
	}

	public dispose(): void {
		this._disposed = true;
		if (this._spokenSkipNoticeTimeout) clearTimeout(this._spokenSkipNoticeTimeout);
		this._dialogueAudio.dispose();
		const hadSpeech = this._speechUtterance !== null;
		this._cancelSpeech?.();
		if (hadSpeech) window.speechSynthesis?.cancel();
		if (this._speechTimer) clearTimeout(this._speechTimer);
		if (this._speechUtterance) {
			this._speechUtterance.onend = null;
			this._speechUtterance.onerror = null;
			window.speechSynthesis?.cancel();
		}
		this._visualMotions = [];
		if (this._pointerObserver) {
			this._scene.onPointerObservable.remove(this._pointerObserver);
			this._pointerObserver = null;
		}
		if (this._renderObserver) {
			this._scene.onBeforeRenderObservable.remove(this._renderObserver);
			this._renderObserver = null;
		}
		if (this._feedbackTimeout) {
			clearTimeout(this._feedbackTimeout);
			this._feedbackTimeout = null;
		}
		this._guidanceCard?.remove();
		this._guidanceCard = null;
		this._finishInstrumentFeedback();
		this._handInstruments?.dispose();
		this._handInstruments = null;
		// The physical instrument is scene-owned and reused by the XR restart panel.
		this._instrumentControls = [];
		this._cuffHoses?.dispose(false, true);
		this._cuffHoses = null;
		this._chestpiece.dispose();
		this._patientReactions.dispose();
		for (const mesh of this._overlaid) if (!mesh.isDisposed()) mesh.renderOverlay = false;
		this._overlaid.clear();
		this._touchRingTexture?.dispose();
		this._touchRingTexture = null;
		this._touchRing?.dispose(false, true);
		this._touchRing = null;
		this._pulseIndicator?.dispose(false, true);
		this._pulseIndicator = null;
		this._arrowRoot?.dispose();
		this._arrowRoot = null;
		this._dialogueTriggerMesh?.dispose();
		this._dialogueTriggerMesh = null;
		this._dialogueTriggerRoot?.dispose();
		this._dialogueTriggerRoot = null;
		this._xrSlatePlane?.dispose();
		this._xrSlatePlane = null;
		this._xrConfirmationTarget?.dispose();
		this._xrConfirmationTarget = null;
		this._xrInflateTarget?.dispose();
		this._xrInflateTarget = null;
		this._xrDeflationPauseTarget?.dispose();
		this._xrDeflationPauseTarget = null;
		this._xrPressureBoardTargets.forEach(target => target.dispose());
		this._xrPressureBoardTargets = [];
		this._xrDialogueTargets.forEach(target => target.dispose());
		this._xrDialogueTargets = [];
		this._xrDialogueSkipRoot?.dispose(false, true);
		this._xrDialogueSkipRoot = null;
		this._xrDialogueSkipTarget = null;
		this._xrDialogueSkipTexture?.dispose();
		this._xrDialogueSkipTexture = null;
		this._xrSlateTexture?.dispose();
		this._xrSlateTexture = null;
		this._xrPressureBoardTexture?.dispose();
		this._xrPressureBoardTexture = null;
		this._xrPressureBoardRoot?.dispose();
		this._xrPressureBoardRoot = null;
		this._xrSlateRoot?.dispose();
		this._xrSlateRoot = null;
		this._audio.dispose();
		this._restartPanel?.dispose();
		this._restartPanel = null;
	}
}

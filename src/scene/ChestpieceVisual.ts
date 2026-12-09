import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateTube } from "@babylonjs/core/Meshes/Builders/tubeBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Curve3 } from "@babylonjs/core/Maths/math.path";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";

const tubePoints = 16;

/**
 * The stethoscope chestpiece resting on the cubital fossa during auscultation.
 * The learner wears the earpieces (there is no avatar), so the real stethoscope
 * stays hidden; this stand-in sits on the arm and its tube runs to the learner.
 * The chestpiece can receive listening confirmations. Its tube is visual only.
 */
export class ChestpieceVisual {
	private _root: TransformNode | null = null;
	private _tube: Mesh | null = null;
	private _tubeEnd = new Vector3(NaN, NaN, NaN);
	private _stem = new Vector3();
	private _visible = false;

	public constructor(private _scene: Scene) {}

	public get isVisible(): boolean {
		return this._visible;
	}

	public setListeningTarget(enabled: boolean): Vector3 | undefined {
		for (const part of this._root?.getChildMeshes() ?? []) part.isPickable = enabled;
		if (enabled && this._visible) return this._root?.position;
	}

	/** Places the chestpiece on the arm surface under (or at) the given cubital fossa anchor. */
	public show(anchor: Vector3): void {
		if (!this._root) this._build();
		const root = this._root!;
		const hit = this._scene.pickWithRay(
			new Ray(anchor.add(new Vector3(0, 0.25, 0)), Vector3.Down(), 0.6),
			mesh => mesh.isPickable && mesh.name.startsWith("patient_"),
		);
		// Without a hit (arm not loaded), rest slightly above the anchor rather than in the air.
		root.position.copyFrom(hit?.pickedPoint ?? anchor.add(new Vector3(0, 0.03, 0)));
		root.position.y += 0.004;
		root.setEnabled(true);
		this._tube?.setEnabled(true);
		this._visible = true;
		this._tubeEnd.set(NaN, NaN, NaN);
		this.update();
	}

	public hide(): void {
		this._root?.setEnabled(false);
		this._tube?.setEnabled(false);
		this._visible = false;
	}

	/** Keeps the tube running from the chestpiece stem toward the learner's chest. Call every frame. */
	public update(): void {
		const camera = this._scene.activeCamera;
		if (!this._visible || !this._root || !this._tube || !camera) return;
		const forward = camera.getForwardRay().direction;
		const end = camera.globalPosition.add(new Vector3(forward.x, 0, forward.z).normalize().scale(0.18)).add(new Vector3(0, -0.4, 0));
		if (Number.isFinite(this._tubeEnd.x) && Vector3.Distance(end, this._tubeEnd) < 0.015) return;
		this._tubeEnd.copyFrom(end);
		this._root.computeWorldMatrix(true);
		Vector3.TransformCoordinatesFromFloatsToRef(0, 0.027, 0, this._root.getWorldMatrix(), this._stem);
		// Lift from the stem and lead toward the open side of the armrest
		// before letting the tube sag toward the learner.
		const lift = this._stem.add(new Vector3(0.055, 0.11, 0));
		const towardLearner = end.add(new Vector3(0.10, -0.07, 0));
		const path = Curve3.CreateCubicBezier(this._stem, lift, towardLearner, end, tubePoints - 1).getPoints();
		this._tube = CreateTube("stethoscope-chestpiece-tube", { path, instance: this._tube }, this._scene);
	}

	public dispose(): void {
		this._tube?.dispose(false, true);
		this._tube = null;
		this._root?.dispose(false, true);
		this._root = null;
		this._visible = false;
	}

	private _build(): void {
		const scene = this._scene;
		const chrome = new StandardMaterial("stethoscope-chestpiece-chrome", scene);
		chrome.diffuseColor = Color3.FromHexString("#c9ced2");
		chrome.specularColor.setAll(0.6);
		const dark = new StandardMaterial("stethoscope-chestpiece-dark", scene);
		dark.diffuseColor = Color3.FromHexString("#25282b");
		dark.specularColor.setAll(0.15);

		const root = new TransformNode("stethoscope-chestpiece-root", scene);
		const parts: [string, { diameter: number; height: number }, number, StandardMaterial][] = [
			["rim", { diameter: 0.049, height: 0.006 }, 0.003, dark],
			["diaphragm", { diameter: 0.043, height: 0.005 }, 0.0085, chrome],
			["stem", { diameter: 0.012, height: 0.02 }, 0.017, dark],
		];
		for (const [name, size, y, material] of parts) {
			const mesh = CreateCylinder(`stethoscope-chestpiece-${name}`, { ...size, tessellation: 24 }, scene);
			mesh.parent = root;
			mesh.position.y = y;
			mesh.material = material;
			mesh.isPickable = false;
			mesh.metadata = { logicalTarget: "stethoscope" };
			mesh.checkCollisions = false;
		}
		const contact = CreateSphere("stethoscope-chestpiece-contact", { diameter: 0.07, segments: 8 }, scene);
		contact.parent = root;
		contact.position.y = 0.018;
		contact.visibility = 0;
		contact.isPickable = false;
		contact.metadata = { logicalTarget: "stethoscope" };
		this._root = root;

		const start = new Vector3(0, 0, 0);
		this._tube = CreateTube("stethoscope-chestpiece-tube", {
			path: Array.from({ length: tubePoints }, (_, index) => start.add(new Vector3(0, index * 0.001, 0))),
			radius: 0.0032, tessellation: 8, updatable: true,
		}, scene);
		this._tube.material = dark;
		this._tube.isPickable = false;
		this._tube.alwaysSelectAsActiveMesh = true;
	}
}

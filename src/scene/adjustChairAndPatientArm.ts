import { clinicalLayout } from "./clinicalLayout";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/** Remove the accessory tray frame baked into the treatment chair's metal mesh. */
export function removeAccessoryTrayFrame(chairRoot: TransformNode): void {
	const frame = chairRoot.getChildMeshes().find(mesh => mesh.name.endsWith("Object_3"));
	if (!(frame instanceof Mesh)) return;
	const positions = frame.getVerticesData("position");
	const indices = frame.getIndices();
	if (!positions || !indices) return;

	// In the source GLB, the tray rim and upright sit beyond the armrest
	// (local X < -9) and above the floor base (local Z > 16).
	const trayVertex = (index: number): boolean => positions[index * 3] < -9 && positions[index * 3 + 2] > 16;
	const kept: number[] = [];
	for (let i = 0; i < indices.length; i += 3) {
		const a = indices[i], b = indices[i + 1], c = indices[i + 2];
		if (trayVertex(a) && trayVertex(b) && trayVertex(c)) continue;
		kept.push(a, b, c);
	}
	frame.setIndices(kept);
}

/**
 * Elevates the examination chair armrest to support the patient's arm
 * at heart level (3rd-5th intercostal space, ~1.06m - 1.09m above floor).
 */
export function raiseChairArmrest(chairRoot: TransformNode, deltaElevationY = 0.15): void {
	// The chair model hierarchy scales local units by 0.035 to world meters.
	const localDeltaZ = deltaElevationY / clinicalLayout.chair.scale;
	const localDeltaX = clinicalLayout.armrestOffset.inward / clinicalLayout.chair.scale;

	// 1. Armrest pad cushion (chair_Object_11)
	const m11 = chairRoot.getChildMeshes().find(m => m.name.endsWith("Object_11")) as Mesh | undefined;
	if (m11) {
		const pos = m11.getVerticesData("position");
		if (pos) {
			m11.computeWorldMatrix(true);
			const wm = m11.getWorldMatrix().asArray();
			for (let i = 0; i < pos.length; i += 3) {
				const wz = pos[i] * wm[2] + pos[i + 1] * wm[6] + pos[i + 2] * wm[10] + wm[14];
				const wy = pos[i] * wm[1] + pos[i + 1] * wm[5] + pos[i + 2] * wm[9] + wm[13];
				// Armrest cushion is located on the patient's right side (wz < -1.40) and above seat frame (wy > 0.85)
				if (wz < -1.40 && wy > 0.85) {
					pos[i] += localDeltaX;
					// Slide the pad along its plate to support the palm.
					pos[i + 1] -= clinicalLayout.armrestOffset.padForward / clinicalLayout.chair.scale;
					pos[i + 2] += localDeltaZ;
				}
			}
			m11.setVerticesData("position", pos);
			m11.refreshBoundingInfo();
		}
	}

	// 2. Armrest metal mounting plate (chair_Object_9)
	const m9 = chairRoot.getChildMeshes().find(m => m.name.endsWith("Object_9")) as Mesh | undefined;
	if (m9) {
		const pos = m9.getVerticesData("position");
		if (pos) {
			m9.computeWorldMatrix(true);
			const wm = m9.getWorldMatrix().asArray();
			for (let i = 0; i < pos.length; i += 3) {
				const wz = pos[i] * wm[2] + pos[i + 1] * wm[6] + pos[i + 2] * wm[10] + wm[14];
				const wy = pos[i] * wm[1] + pos[i + 1] * wm[5] + pos[i + 2] * wm[9] + wm[13];
				if (wz < -1.40 && wy > 0.80) {
					pos[i] += localDeltaX;
					pos[i + 2] += localDeltaZ;
				}
			}
			m9.setVerticesData("position", pos);
			m9.refreshBoundingInfo();
		}
	}

	// 3. Armrest telescoping post and bracket (chair_Object_10)
	const m10 = chairRoot.getChildMeshes().find(m => m.name.endsWith("Object_10")) as Mesh | undefined;
	if (m10) {
		const pos = m10.getVerticesData("position");
		if (pos) {
			m10.computeWorldMatrix(true);
			const wm = m10.getWorldMatrix().asArray();
			for (let i = 0; i < pos.length; i += 3) {
				const wz = pos[i] * wm[2] + pos[i + 1] * wm[6] + pos[i + 2] * wm[10] + wm[14];
				const wy = pos[i] * wm[1] + pos[i + 1] * wm[5] + pos[i + 2] * wm[9] + wm[13];
				// Telescoping post: raise upper section while keeping lower vertices anchored in clamp collar (wy <= 0.72)
				if (wz < -1.40 && wy > 0.72) {
					pos[i] += localDeltaX;
					pos[i + 2] += localDeltaZ;
				}
			}
			m10.setVerticesData("position", pos);
			m10.refreshBoundingInfo();
		}
	}
}

import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { poseRightArmPositions } from "./patientArmPose";

/**
 * Re-poses the seated mannequin's right arm onto the elevated armrest at heart level.
 * The upper arm turns about the shoulder and the forearm about the elbow (see
 * patientArmPose.ts), so the limbs keep their shape. Only the right arm moves; every
 * triangle is kept, so the mannequin stays watertight.
 */
export function posePatientRightArm(patientRoot: TransformNode): void {
	for (const mesh of patientRoot.getChildMeshes()) {
		if (!(mesh instanceof Mesh)) continue;
		const original = mesh.getVerticesData("position");
		const indices = mesh.getIndices();
		if (!original) continue;
		const posed = poseRightArmPositions(original, indices ?? undefined);
		if (posed.every((value, index) => value === original[index])) continue;
		mesh.setVerticesData("position", posed);
		// Recompute smooth vertex normals so lighting across the reposed arm is seamless.
		if (indices) {
			const normals = mesh.getVerticesData("normal") ?? new Float32Array(posed.length);
			VertexData.ComputeNormals(posed, indices, normals);
			mesh.setVerticesData("normal", normals);
		}
		mesh.refreshBoundingInfo();
	}
}

import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { posedRightElbow, rightArmJoints, turnPalmUp } from "./patientArmPose";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { isRightArmVertex, MANNEQUIN_VERTEX_COUNT } from "./patientClothingRegions";

type Triangle = [number, number, number];
type Face = { corners: Triangle; material: number };
type Edge = { opposite: number[]; midpoint?: number };
const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;

/** Local axes of the elbow, with "inside" facing the bend. */
function innerElbowFrame() {
	const elbow = Vector3.FromArray(posedRightElbow());
	const upper = Vector3.FromArray(rightArmJoints.shoulder).subtract(elbow).normalize();
	const fore = Vector3.FromArray(rightArmJoints.handTarget).subtract(elbow).normalize();
	const across = Vector3.Cross(upper, fore).normalize();
	const inside = Vector3.Cross(across, upper).normalize();
	return { elbow, upper, across, inside };
}

/**
 * Rebuild the right arm as a smoother continuous surface. The original vertex
 * IDs remain available for the cuff landmarks. The shoulder seam stays fixed.
 */
export function rebuildPatientArm(patient: TransformNode): void {
	const body = patient.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.getTotalVertices() === MANNEQUIN_VERTEX_COUNT);
	const source = body?.getVerticesData("position");
	const texcoords = body?.getVerticesData("uv");
	const indices = body?.getIndices();
	if (!body || !source || !texcoords || !indices) return;
	const positions = Array.from(source);
	const uv = Array.from(texcoords);
	let faces: Face[] = body.subMeshes.flatMap(subMesh => {
		const group: Face[] = [];
		for (let i = subMesh.indexStart; i < subMesh.indexStart + subMesh.indexCount; i += 3) {
			group.push({ corners: [indices[i], indices[i + 1], indices[i + 2]], material: subMesh.materialIndex });
		}
		return group;
	});

	const { elbow, upper, inside } = innerElbowFrame();

	for (let pass = 0; pass < 4; pass++) {
		// Refine only the inner elbow on the last two passes. Linear splits
		// preserve the existing surface and the landmarks used to fit the cuff.
		const refine = pass >= 2;
		const before = positions.slice();
		const edges = new Map<string, Edge>();
		const neighbors = new Map<number, Set<number>>();
		const boundary = new Set<number>();
		const selected = new Set<number>();
		for (let v = 0; v < before.length / 3; v++) {
			if (v < MANNEQUIN_VERTEX_COUNT && !isRightArmVertex(v)) continue;
			if (refine) {
				const offset = Vector3.FromArray(before, v * 3).subtract(elbow);
				if (Math.abs(Vector3.Dot(offset, upper)) > 0.045 || Vector3.Dot(offset, inside) < 0) continue;
			}
			selected.add(v);
		}
		const isSelected = (face: Face) => face.corners.every(v => selected.has(v));

		for (const face of faces) {
			if (!isSelected(face)) {
				for (const v of face.corners) boundary.add(v);
				continue;
			}
			for (let i = 0; i < 3; i++) {
				const a = face.corners[i], b = face.corners[(i + 1) % 3], c = face.corners[(i + 2) % 3];
				const key = edgeKey(a, b);
				const edge = edges.get(key) ?? { opposite: [] };
				edge.opposite.push(c);
				edges.set(key, edge);
				for (const [v, neighbor] of [[a, b], [b, a]]) {
					const ring = neighbors.get(v) ?? new Set<number>();
					ring.add(neighbor);
					neighbors.set(v, ring);
				}
			}
		}

		for (const [key, edge] of edges) {
			const [a, b] = key.split(":").map(Number);
			if (edge.opposite.length !== 2) {
				boundary.add(a);
				boundary.add(b);
				continue;
			}
			const [c, d] = edge.opposite;
			edge.midpoint = positions.length / 3;
			for (let axis = 0; axis < 3; axis++) {
				if (refine) {
					positions.push((before[a * 3 + axis] + before[b * 3 + axis]) / 2);
					continue;
				}
				positions.push((before[a * 3 + axis] + before[b * 3 + axis]) * 0.375
					+ (before[c * 3 + axis] + before[d * 3 + axis]) * 0.125);
			}
			uv.push((uv[a * 2] + uv[b * 2]) / 2, (uv[a * 2 + 1] + uv[b * 2 + 1]) / 2);
		}

		for (const [v, ring] of neighbors) {
			if (refine || boundary.has(v) || ring.size < 3) continue;
			const weight = ring.size === 3 ? 3 / 16 : 3 / (8 * ring.size);
			for (let axis = 0; axis < 3; axis++) {
				let average = before[v * 3 + axis] * (1 - ring.size * weight);
				for (const neighbor of ring) average += before[neighbor * 3 + axis] * weight;
				positions[v * 3 + axis] = average;
			}
		}

		faces = faces.flatMap(face => {
			if (!isSelected(face)) return [face];
			const [a, b, c] = face.corners;
			const ab = edges.get(edgeKey(a, b))?.midpoint;
			const bc = edges.get(edgeKey(b, c))?.midpoint;
			const ca = edges.get(edgeKey(c, a))?.midpoint;
			if (ab === undefined && bc === undefined && ca === undefined) return [face];
			if (ab !== undefined && bc !== undefined && ca !== undefined) {
				const quarters: Triangle[] = [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]];
				return quarters.map(corners => ({ corners, material: face.material }));
			}

			// A triangle at the shoulder can split its interior edges without
			// altering the corresponding edges on the unchanged torso.
			const center = positions.length / 3;
			for (let axis = 0; axis < 3; axis++) positions.push((positions[a * 3 + axis] + positions[b * 3 + axis] + positions[c * 3 + axis]) / 3);
			for (let axis = 0; axis < 2; axis++) uv.push((uv[a * 2 + axis] + uv[b * 2 + axis] + uv[c * 2 + axis]) / 3);
			const rim = [a, ab, b, bc, c, ca].filter((v): v is number => v !== undefined);
			return rim.map((v, i) => ({ corners: [v, rim[(i + 1) % rim.length], center], material: face.material }));
		});
	}

	turnPalmUp(positions, faces.flatMap(face => face.corners));

	// The original shirt fans from the lower ribs straight to the sleeve.
	// Add a fold just below the armpit so the side hangs vertically first.
	const fold = positions.length / 3;
	const rib = 967, sleeve = 970;
	positions.push(positions[rib * 3] - 0.011, positions[rib * 3 + 1], positions[sleeve * 3 + 2] - 0.014);
	for (let axis = 0; axis < 2; axis++) uv.push((uv[rib * 2 + axis] + uv[sleeve * 2 + axis]) / 2);
	faces = faces.flatMap(face => {
		const { corners, material } = face;
		if (!corners.includes(sleeve) || !corners.includes(966) && !corners.includes(rib)) return [face];
		const triangles: Triangle[] = [corners.map(v => v === sleeve ? fold : v) as Triangle];
		if (corners.includes(969)) triangles.push([fold, 969, sleeve]);
		if (corners.includes(971)) triangles.push([fold, sleeve, 971]);
		return triangles.map(corners => ({ corners, material }));
	});

	const groups = new Map<number, number[]>();
	for (const { corners, material } of faces) {
		const group = groups.get(material) ?? [];
		group.push(...corners);
		groups.set(material, group);
	}
	const rebuilt = [...groups.values()].flat();
	const normals: number[] = [];
	VertexData.ComputeNormals(positions, rebuilt, normals);
	body.setVerticesData("position", positions);
	body.setVerticesData("normal", normals);
	body.setVerticesData("uv", uv);
	body.setIndices(rebuilt);
	body.releaseSubMeshes();
	let start = 0;
	for (const [material, group] of groups) {
		SubMesh.CreateFromIndices(material, start, group.length, body);
		start += group.length;
	}
	body.refreshBoundingInfo();
	body.metadata = { ...body.metadata, patientBody: true };
}

/** Sculpt the crease and shade its recess once all sleeve cuts have added their vertices. */
export function shapeInnerElbow(positions: number[]): Float32Array {
	const { elbow, upper, across, inside } = innerElbowFrame();
	const colors = new Float32Array(positions.length / 3 * 4).fill(1);
	for (let i = 0; i < positions.length; i += 3) {
		const offset = Vector3.FromArray(positions, i).subtract(elbow);
		if (offset.lengthSquared() > 0.13 ** 2 || Vector3.Dot(offset, inside) < 0.035) continue;
		const lateral = Vector3.Dot(offset, across) / 0.042;
		if (Math.abs(lateral) >= 1) continue;
		const along = Vector3.Dot(offset, upper) - 0.006 * lateral ** 2 + 0.004 * lateral;
		if (Math.abs(along) > 0.03) continue;
		const fold = (1 - lateral ** 2) ** 2 * (0.28 * Math.exp(-((along / 0.005) ** 2))
			+ 0.72 * Math.exp(-((along / 0.016) ** 2)));
		const depth = 0.005 * fold;
		positions[i] -= inside.x * depth;
		positions[i + 1] -= inside.y * depth;
		positions[i + 2] -= inside.z * depth;
		colors.fill(1 - 0.24 * fold, i / 3 * 4, i / 3 * 4 + 3);
	}
	return colors;
}

import { shapeInnerElbow } from "./rebuildPatientArm";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MANNEQUIN_VERTEX_COUNT, isRightArmVertex } from "./patientClothingRegions";
import { cutSleeve, type Face } from "./sleeveCut";

/**
 * Ends the measured arm's shirt sleeve on a straight line across the upper arm.
 * The body keeps its vertices (the cuff landmarks still work); crossing triangles
 * are split along the plane without adding a separate hem ring. Expects the dressed body.
 *
 * @param planePoint world point on the hem line; @param towardShoulder world direction up the arm.
 */
export function hemRightSleeve(body: Mesh, planePoint: Vector3, towardShoulder: Vector3): void {
	const positions = body.getVerticesData("position");
	const uvs = body.getVerticesData("uv");
	const indices = body.getIndices();
	const material = body.material;
	if (!positions || !uvs || !indices || !(material instanceof MultiMaterial)) return;
	const shirt = material.subMaterials.findIndex(sub => sub?.name === "clothing-shirt-material");
	if (shirt < 0) return;
	const skin = 0;

	const faces: Face[] = body.subMeshes.flatMap(subMesh => {
		const group: Face[] = [];
		for (let i = subMesh.indexStart; i < subMesh.indexStart + subMesh.indexCount; i += 3) {
			group.push({ corners: [indices[i], indices[i + 1], indices[i + 2]], material: subMesh.materialIndex });
		}
		return group;
	});

	body.computeWorldMatrix(true);
	const toLocal = body.getWorldMatrix().clone().invert();
	const point = Vector3.TransformCoordinates(planePoint, toLocal);
	const normal = Vector3.TransformNormal(towardShoulder, toLocal).normalize();
	const cut = cutSleeve({
		positions: Array.from(positions),
		uvs: Array.from(uvs),
		faces,
		// Subdivision only ever added vertices inside the arm.
		isArmVertex: vertex => vertex >= MANNEQUIN_VERTEX_COUNT || isRightArmVertex(vertex),
		planePoint: [point.x, point.y, point.z],
		planeNormal: [normal.x, normal.y, normal.z],
		shirt,
		skin,
	});

	// Round the transition from waist to underarm over several cross sections.
	// Insert cuts before shaping them so every row samples the same silhouette.
	const torso = cut.faces.filter(face => face.corners.every(v => v < MANNEQUIN_VERTEX_COUNT && !isRightArmVertex(v)));
	const torsoSet = new Set(torso);
	const fixed = cut.faces.filter(face => !torsoSet.has(face));
	const fixedVertices = new Set(fixed.flatMap(face => face.corners));
	let rows = torso;
	for (const level of [0.70, 0.73, 0.76, 0.79, 0.82]) {
		const crossings = new Map<string, number>();
		const onLevel = (a: number, b: number) => {
			const key = a < b ? a + ":" + b : b + ":" + a;
			const known = crossings.get(key);
			if (known !== undefined) return known;
			const z = cut.positions[a * 3 + 2];
			const t = (level - z) / (cut.positions[b * 3 + 2] - z);
			const v = cut.positions.length / 3;
			for (let k = 0; k < 3; k++) cut.positions.push(cut.positions[a * 3 + k] * (1-t) + cut.positions[b * 3 + k] * t);
			for (let k = 0; k < 2; k++) cut.uvs.push(cut.uvs[a * 2 + k] * (1-t) + cut.uvs[b * 2 + k] * t);
			if (fixedVertices.has(a) && fixedVertices.has(b)) fixedVertices.add(v);
			crossings.set(key, v);
			return v;
		};
		rows = rows.flatMap((face): Face[] => {
			const above = face.corners.map(v => cut.positions[v * 3 + 2] > level);
			const i = above.findIndex(side => above.filter(other => other === side).length === 1);
			if (i < 0) return [face];
			const [a,b,c] = [0,1,2].map(k => face.corners[(i+k)%3]);
			const ab = onLevel(a,b), ac = onLevel(a,c);
			return [[a,ab,ac],[ab,b,c],[ab,c,ac]].map(corners => ({ corners: corners as Face["corners"], material: face.material }));
		});
	}
	for (const v of new Set(rows.flatMap(face => face.corners))) {
		if (fixedVertices.has(v)) continue;
		const z = cut.positions[v*3+2];
		const x = cut.positions[v*3];
		if (z <= 0.64 || z >= 0.86 || x >= -0.12) continue;
		const blend = Math.sin(Math.PI * (z-0.64)/0.22) ** 2;
		cut.positions[v*3] += blend * Math.max(0, -0.14-x) * 0.65;
	}
	const torsoFaces = [...rows, ...fixed];

	const groups = new Map<number, number[]>();
	for (const { corners, material: index } of torsoFaces) {
		const group = groups.get(index) ?? [];
		group.push(...corners);
		groups.set(index, group);
	}
	const ordered = [...groups.entries()].sort(([a], [b]) => a - b);
	const rebuilt = ordered.flatMap(([, group]) => group);
	body.setVerticesData("color", shapeInnerElbow(cut.positions));
	const normals: number[] = [];
	VertexData.ComputeNormals(cut.positions, rebuilt, normals);
	body.setVerticesData("position", cut.positions);
	body.setVerticesData("normal", normals);
	body.setVerticesData("uv", cut.uvs);
	body.setIndices(rebuilt);
	body.releaseSubMeshes();
	let start = 0;
	for (const [index, group] of ordered) {
		SubMesh.CreateFromIndices(index, start, group.length, body);
		start += group.length;
	}
	body.refreshBoundingInfo();

}

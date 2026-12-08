import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreateTube } from "@babylonjs/core/Meshes/Builders/tubeBuilder";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MANNEQUIN_VERTEX_COUNT, isRightArmVertex } from "./patientClothingRegions";
import { cutSleeve, type Face } from "./sleeveCut";

/** Radius of the rolled hem, in metres. */
const rollRadius = 0.007;

/**
 * Ends the measured arm's shirt sleeve on a straight line across the upper arm and
 * rolls a hem there. The body keeps its vertices (the cuff landmarks still work);
 * the triangles crossing the plane are split along it. Expects the dressed body
 * (clothing materials in place). Returns the hem roll, or null when the body is not
 * the dressed mannequin.
 *
 * @param planePoint world point on the hem line; @param towardShoulder world direction up the arm.
 */
export function hemRightSleeve(body: Mesh, planePoint: Vector3, towardShoulder: Vector3): Mesh | null {
	const positions = body.getVerticesData("position");
	const uvs = body.getVerticesData("uv");
	const indices = body.getIndices();
	const material = body.material;
	if (!positions || !uvs || !indices || !(material instanceof MultiMaterial)) return null;
	const shirt = material.subMaterials.findIndex(sub => sub?.name === "clothing-shirt-material");
	if (shirt < 0) return null;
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

	const groups = new Map<number, number[]>();
	for (const { corners, material: index } of cut.faces) {
		const group = groups.get(index) ?? [];
		group.push(...corners);
		groups.set(index, group);
	}
	const ordered = [...groups.entries()].sort(([a], [b]) => a - b);
	const rebuilt = ordered.flatMap(([, group]) => group);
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

	if (cut.hem.length < 8) return null;
	// Where the inner arm still meets the torso in the armpit fold, the hem is an arc that
	// ends at the fold rather than a closed loop; the roll then ends there too.
	const loop = cut.hem.map(v => new Vector3(cut.positions[v * 3], cut.positions[v * 3 + 1], cut.positions[v * 3 + 2]));
	const steps = loop.map((p, i) => Vector3.Distance(p, loop[(i + 1) % loop.length]));
	const meanStep = steps.slice(0, -1).reduce((sum, step) => sum + step, 0) / (steps.length - 1);
	const closed = steps[steps.length - 1] < meanStep * 3;
	// The roll sits on the skin: push each hem point out from the arm's axis (which runs
	// through the plane point) by most of the roll radius, then smooth it into soft fabric.
	let path = loop.map(p => {
		const out = p.subtract(point);
		out.subtractInPlace(normal.scale(Vector3.Dot(out, normal)));
		return p.add(out.normalize().scale(rollRadius * 0.7));
	});
	for (let pass = 0; pass < 3; pass++) {
		path = path.map((p, i) => {
			if (!closed && (i === 0 || i === path.length - 1)) return p;
			const previous = path[(i + path.length - 1) % path.length], next = path[(i + 1) % path.length];
			return p.scale(0.5).add(previous.scale(0.25)).add(next.scale(0.25));
		});
	}
	const roll = CreateTube("clothing-sleeve-right-roll", {
		path: closed ? [...path, path[0], path[1]] : path,
		radius: rollRadius, tessellation: 14, cap: closed ? Mesh.NO_CAP : Mesh.CAP_ALL,
	}, body.getScene());
	roll.parent = body;
	roll.material = material.subMaterials[shirt];
	roll.isPickable = false;
	return roll;
}

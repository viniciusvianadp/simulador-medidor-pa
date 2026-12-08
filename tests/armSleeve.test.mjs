import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const output = mkdtempSync(join(tmpdir(), "bp-arm-sleeve-"));
after(() => rmSync(output, { recursive: true, force: true }));
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--ignoreConfig", "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "bundler", "--strict", "--skipLibCheck", "--outDir", output,
	"src/scene/patientClothingRegions.ts", "src/scene/patientArmPose.ts", "src/scene/sleeveCut.ts"]);
writeFileSync(join(output, "package.json"), '{"type":"module"}');
const load = name => import(pathToFileURL(join(output, `${name}.js`)).href);
const { isRightArmVertex, planPatientClothing, assignClothingTriangles } = await load("patientClothingRegions");
const { poseRightArmPositions, rightArmJoints } = await load("patientArmPose");
const { cutSleeve } = await load("sleeveCut");

// The mannequin straight from the GLB: one mesh, POSITION accessor 0, TEXCOORD accessor 2, indices accessor 3.
const glb = readFileSync("assets/Models/sitting_mannequin.glb");
const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
const binary = glb.subarray(20 + glb.readUInt32LE(12) + 8);
const view = (accessorIndex, Type, components) => {
	const accessor = json.accessors[accessorIndex];
	const bufferView = json.bufferViews[accessor.bufferView];
	const start = binary.byteOffset + (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
	return new Type(binary.buffer.slice(start, start + accessor.count * components * Type.BYTES_PER_ELEMENT));
};
const positions = view(0, Float32Array, 3);
const uvs = view(2, Float32Array, 2);
const indices = view(3, Uint32Array, 1);
const at = (list, v) => [list[v * 3], list[v * 3 + 1], list[v * 3 + 2]];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const edges = () => {
	const list = [];
	for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) list.push([indices[i + k], indices[i + (k + 1) % 3]]);
	return list;
};

test("the armpit seam follows the raised arm instead of stretching into a membrane", () => {
	const bare = poseRightArmPositions(positions);
	const posed = poseRightArmPositions(positions, indices);
	// The arm itself is posed exactly as before.
	for (let v = 0; v < 1464; v++) if (isRightArmVertex(v)) assert.deepEqual(at(posed, v), at(bare, v), `arm vertex ${v}`);
	// Only a few torso vertices around the armpit move, and none of them far.
	const movedTorso = [...Array(1464).keys()].filter(v => !isRightArmVertex(v) && distance(at(posed, v), at(positions, v)) > 1e-9);
	assert.ok(movedTorso.length > 5 && movedTorso.length < 60, `${movedTorso.length} torso vertices moved`);
	for (const v of movedTorso) assert.ok(positions[v * 3 + 2] > 0.7, `torso vertex ${v} below the armpit moved`);
	// Edges at the seam stretch far less than with the arm alone (that reached five times their length).
	const worst = list => Math.max(...edges().filter(([a, b]) => isRightArmVertex(a) !== isRightArmVertex(b))
		.map(([a, b]) => distance(at(list, a), at(list, b)) / Math.max(1e-6, distance(at(positions, a), at(positions, b)))));
	assert.ok(worst(bare) > 4, `the plain pose stretches the seam (${worst(bare).toFixed(2)}x)`);
	assert.ok(worst(posed) < 2.2, `the seam stays within ${worst(posed).toFixed(2)}x of its length`);
	// Points repeated at one position (texture seams) move together, so the surface stays closed.
	const groups = new Map();
	for (let v = 0; v < 1464; v++) {
		const key = at(positions, v).map(value => Math.round(value * 1e6)).join(",");
		groups.set(key, [...(groups.get(key) ?? []), v]);
	}
	for (const group of groups.values()) for (const v of group.slice(1)) assert.ok(distance(at(posed, v), at(posed, group[0])) < 1e-9, `vertex ${v} split from ${group[0]}`);
});

test("the sleeve is cut on a straight hem with shirt above it and skin below", () => {
	const posed = Array.from(poseRightArmPositions(positions, indices));
	const shells = assignClothingTriangles(indices, planPatientClothing(positions).regions);
	const faces = [shells.skin, shells.shirt, shells.jeans, shells.shoes].flatMap((list, material) =>
		Array.from({ length: list.length / 3 }, (_, i) => ({ corners: [list[i * 3], list[i * 3 + 1], list[i * 3 + 2]], material })));
	const { shoulder, elbowTarget } = rightArmJoints;
	const down = [0, 1, 2].map(k => elbowTarget[k] - shoulder[k]);
	const length = Math.hypot(...down);
	const planeNormal = down.map(value => -value / length);
	const planePoint = [0, 1, 2].map(k => shoulder[k] + (down[k] / length) * 0.1);
	const isArmVertex = v => v >= 1464 || isRightArmVertex(v);
	const cut = cutSleeve({ positions: posed, uvs: Array.from(uvs), faces, isArmVertex, planePoint, planeNormal, shirt: 1, skin: 0 });
	const signed = v => [0, 1, 2].reduce((sum, k) => sum + (cut.positions[v * 3 + k] - planePoint[k]) * planeNormal[k], 0);

	assert.equal(cut.uvs.length / 2, cut.positions.length / 3, "every new vertex gets texture coordinates");
	for (const { corners, material } of cut.faces) {
		const sides = corners.map(signed);
		// Seam triangles crossing the plane are split too, while the rest of the torso stays intact.
		if (corners.every(isArmVertex)) {
			assert.ok(!(Math.max(...sides) > 1e-9 && Math.min(...sides) < -1e-9), "no arm triangle crosses the hem");
			assert.equal(material, Math.max(...sides) > 1e-9 ? 1 : 0, "shirt above the hem, skin below");
		} else if (corners.some(isArmVertex)) {
			assert.ok(!(Math.max(...sides) > 1e-9 && Math.min(...sides) < -1e-9), "no arm/torso seam triangle crosses the hem");
			if (material === 0) assert.ok(Math.max(...sides) <= 1e-9, "cuff-side seam fragments are skin");
		}
	}
	// Torso, legs and feet keep their material.
	const untouched = cut.faces.filter(face => !face.corners.some(isArmVertex));
	assert.deepEqual(untouched, faces.filter(face => !face.corners.some(isArmVertex)));

	// The hem: points on the plane, in order, without gaps, around most of the arm. On the
	// inner side the arm still meets the torso in the armpit fold, so it may end there as an arc.
	const hem = cut.hem.map(v => at(cut.positions, v));
	assert.ok(hem.length >= 8, `hem has ${hem.length} points`);
	for (const v of cut.hem) assert.ok(Math.abs(signed(v)) < 1e-9, "hem point on the plane");
	let hemLength = 0;
	for (let i = 0; i + 1 < hem.length; i++) {
		const step = distance(hem[i], hem[i + 1]);
		assert.ok(step < 0.04, `hem step ${step.toFixed(3)} m is a gap`);
		hemLength += step;
	}
	// At this height the inner half of the arm is still fused to the torso by the armpit fold
	// (shirt on both sides), so the hem is about a semicircle over the outer arm: 4.5 cm radius.
	const opening = distance(hem[0], hem[hem.length - 1]);
	assert.ok(hemLength > 0.1 && hemLength < 0.4, `hem runs around the outer arm (${hemLength.toFixed(3)} m)`);
	assert.ok(opening < 0.12, `the arc's ends meet the armpit fold, no wider than the arm (${opening.toFixed(3)} m)`);
	for (const point of hem) assert.ok(distance(point, planePoint) < 0.075, "the hem stays on the arm, never on the torso");

	// Splitting only redistributes area: the surface keeps its size and stays closed.
	const area = (list, faceList) => faceList.reduce((sum, { corners: [a, b, c] }) => {
		const u = [0, 1, 2].map(k => list[b * 3 + k] - list[a * 3 + k]), w = [0, 1, 2].map(k => list[c * 3 + k] - list[a * 3 + k]);
		return sum + Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
	}, 0);
	assert.ok(Math.abs(area(cut.positions, cut.faces) - area(posed, faces)) < 1e-9, "area preserved");
	const openEdges = (list, faceList) => {
		const key = v => [0, 1, 2].map(k => Math.round(list[v * 3 + k] * 1e6)).join(",");
		const count = new Map();
		for (const { corners } of faceList) for (let k = 0; k < 3; k++) {
			const pair = [key(corners[k]), key(corners[(k + 1) % 3])].sort().join("|");
			count.set(pair, (count.get(pair) ?? 0) + 1);
		}
		return [...count.values()].filter(n => n === 1).length;
	};
	assert.equal(openEdges(cut.positions, cut.faces), openEdges(posed, faces), "the cut opens no holes");
});

test("a hem crossing the arm/torso seam splits the cuff-side part to skin", () => {
	const cut = cutSleeve({
		positions: [-1, 0, 0, 1, 0, 0, 1, 1, 0],
		uvs: [0, 0, 1, 0, 1, 1],
		faces: [{ corners: [0, 1, 2], material: 1 }],
		isArmVertex: vertex => vertex < 2,
		planePoint: [0, 0, 0],
		planeNormal: [1, 0, 0],
		shirt: 1,
		skin: 0,
	});
	assert.equal(cut.faces.filter(face => face.material === 0).length, 1, "one cuff-side fragment becomes skin");
	assert.equal(cut.faces.filter(face => face.material === 1).length, 2, "the shoulder-side fragments stay shirt");
	for (const face of cut.faces) {
		const x = face.corners.map(vertex => cut.positions[vertex * 3]);
		assert.ok(!(Math.max(...x) > 1e-9 && Math.min(...x) < -1e-9), "no seam fragment crosses the hem");
		if (face.material === 0) assert.ok(Math.max(...x) <= 1e-9, "bare skin stays cuff-side");
	}
});

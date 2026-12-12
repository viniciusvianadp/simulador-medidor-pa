import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const output = mkdtempSync(join(tmpdir(), "bp-patient-clothing-"));
after(() => rmSync(output, { recursive: true, force: true }));
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--ignoreConfig", "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "bundler", "--strict", "--skipLibCheck", "--outDir", output, "src/scene/patientClothingRegions.ts", "src/scene/patientArmPose.ts"]);
writeFileSync(join(output, "package.json"), '{"type":"module"}');
const clothing = await import(pathToFileURL(join(output, "patientClothingRegions.js")).href);
const { planPatientClothing, assignClothingTriangles, patientClothing, clothingRegionCodes, armSideCodes, isRightArmVertex } = clothing;

// Read the mannequin straight from the GLB: one mesh, POSITION accessor 0, indices accessor 3.
const glb = readFileSync("assets/Models/sitting_mannequin.glb");
const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
const binary = glb.subarray(20 + glb.readUInt32LE(12) + 8);
const view = (accessorIndex, Type, componentsPerElement) => {
	const accessor = json.accessors[accessorIndex];
	const bufferView = json.bufferViews[accessor.bufferView];
	const start = binary.byteOffset + (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
	return new Type(binary.buffer.slice(start, start + accessor.count * componentsPerElement * Type.BYTES_PER_ELEMENT));
};
const positions = view(0, Float32Array, 3);
const indices = view(3, Uint32Array, 1);
const z = vertex => positions[vertex * 3 + 2];
const plan = planPatientClothing(positions);
const shells = assignClothingTriangles(indices, plan.regions);

// Vertex rings that buildFittedCuff wraps its cuff around (right upper arm).
const cuffVertices = [1022, 1023, 1028, 1038, 1039, 1040, 1041, 1042, 1045, 1025, 1026, 1027, 1029, 1032, 1037, 1043, 1044, 1046];

test("only the expected mannequin is dressed", () => {
	assert.ok(plan, "mannequin plan exists");
	assert.equal(planPatientClothing(new Float32Array(300)), null);
	assert.equal(plan.regions.length, 1464);
});

test("head and neck stay bare and faceless", () => {
	for (let v = 0; v < 1464; v++) {
		if (plan.arm[v] === armSideCodes.none && z(v) > patientClothing.neckZ) assert.equal(plan.regions[v], clothingRegionCodes.skin, `vertex ${v} above the neck`);
	}
});

test("the pulled-up right sleeve leaves the cuff ring bare and clear of cloth", () => {
	for (const v of cuffVertices) assert.equal(plan.regions[v], clothingRegionCodes.bareArm, `cuff vertex ${v}`);
	const clothed = new Set([...shells.shirt, ...shells.jeans, ...shells.shoes]);
	for (const v of cuffVertices) assert.equal(clothed.has(v), false, `cuff vertex ${v} must not belong to any garment`);
	const lowestRightSleeve = Math.min(...[...new Set(shells.shirt)].filter(isRightArmVertex).map(z));
	const cuffTopZ = 0.78 + 0.065; // ring centre plus half of the 13 cm cuff
	assert.ok(lowestRightSleeve > cuffTopZ, `sleeve edge ${lowestRightSleeve.toFixed(3)} must stay above the cuff top ${cuffTopZ}`);
});

test("both arms are found, sleeves are short and forearms and hands stay bare", () => {
	const count = side => plan.arm.reduce((total, value) => total + (value === side ? 1 : 0), 0);
	assert.ok(count(armSideCodes.right) > 300, "right arm vertices");
	assert.ok(count(armSideCodes.left) > 250, "left arm vertices found by mirroring");
	const clothed = new Set([...shells.shirt, ...shells.jeans, ...shells.shoes]);
	const edgeOf = side => (side === armSideCodes.right ? patientClothing.rightSleeveEdgeZ : patientClothing.leftSleeveEdgeZ);
	for (let v = 0; v < 1464; v++) {
		if (plan.arm[v] !== armSideCodes.none && z(v) < edgeOf(plan.arm[v])) {
			assert.equal(clothed.has(v), false, `arm vertex ${v} below its sleeve edge must stay bare`);
		}
	}
	const clothedLeftArm = [...clothed].filter(v => plan.arm[v] === armSideCodes.left);
	assert.ok(clothedLeftArm.length > 0, "the left arm wears a short sleeve");
	assert.ok(Math.min(...clothedLeftArm.map(z)) >= patientClothing.leftSleeveEdgeZ, "left sleeve stops at its edge");
	assert.ok(Math.min(...clothedLeftArm.map(z)) < patientClothing.rightSleeveEdgeZ, "left sleeve is longer than the pulled-up right one");
});

test("garments never overlap and jeans/shoes avoid the torso and head", () => {
	const key = (list, t) => `${list[t]}_${list[t + 1]}_${list[t + 2]}`;
	const seen = new Set();
	for (const list of [shells.shirt, shells.jeans, shells.shoes]) {
		assert.equal(list.length % 3, 0);
		for (let t = 0; t < list.length; t += 3) {
			const id = key(list, t);
			assert.equal(seen.has(id), false, `triangle ${id} assigned twice`);
			seen.add(id);
		}
	}
	assert.ok(shells.shirt.length > 0 && shells.jeans.length > 0 && shells.shoes.length > 0, "all three garments exist");
	for (const v of shells.jeans) assert.ok(z(v) < patientClothing.waistZ + 0.1, `jeans vertex ${v} too high`);
	for (const v of shells.shoes) assert.ok(z(v) <= patientClothing.ankleZ + 1e-6, `shoe vertex ${v} too high`);
});

test("skin and clothing cover the original triangles without adding holes or overlaps", () => {
	const key = (list, start) => `${list[start]}_${list[start + 1]}_${list[start + 2]}`;
	const triangleKeys = list => Array.from({ length: list.length / 3 }, (_, i) => key(list, i * 3)).sort();
	assert.deepEqual(triangleKeys([shells.skin, shells.shirt, shells.jeans, shells.shoes].flat()), triangleKeys(indices));
});

test("the right arm is posed by rigid turns, keeping each limb's length and shape", async () => {
	const { poseRightArmPositions, poseRightArmNormals, rightArmJoints } = await import(pathToFileURL(join(output, "patientArmPose.js")).href);
	const posed = poseRightArmPositions(positions);
	const at = (list, v) => [list[v * 3], list[v * 3 + 1], list[v * 3 + 2]];
	const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
	// The elbow swings inward at the same elevation and reach. The hand
	// follows by the same amount so the forearm stays aligned with the pad.
	const { shoulder, elbowTarget, handTarget } = rightArmJoints;
	assert.ok(Math.abs(elbowTarget[0] + 0.35) < 1e-6);
	assert.equal(elbowTarget[2], 0.75);
	assert.ok(Math.abs(distance(shoulder, elbowTarget) - distance(shoulder, [-0.41, 0.065, 0.75])) < 1e-6);
	assert.ok(distance(handTarget.map((x, i) => x - elbowTarget[i]), [0.025, -0.295, 0.068]) < 1e-6);
	// Only the right arm moves.
	for (let v = 0; v < 1464; v++) {
		if (!isRightArmVertex(v)) assert.deepEqual(at(posed, v), at(positions, v), `vertex ${v} outside the arm moved`);
	}
	// Within the upper arm (between the blends) and within the forearm, distances are kept: no shearing.
	const upper = [...Array(1464).keys()].filter(v => isRightArmVertex(v) && z(v) < 0.86 && z(v) > 0.69);
	const fore = [...Array(1464).keys()].filter(v => isRightArmVertex(v) && z(v) < 0.58);
	for (const group of [upper, fore]) {
		assert.ok(group.length > 10);
		for (let i = 0; i < group.length; i += 3) for (let j = i + 1; j < group.length; j += 7) {
			assert.ok(Math.abs(distance(at(posed, group[i]), at(posed, group[j])) - distance(at(positions, group[i]), at(positions, group[j]))) < 1e-4, "rigid limb");
		}
	}
	// The cuff ring (vertices 1022…) keeps its cross-section, and the arm points at the planned elbow and hand.
	const ring = [1022, 1023, 1028, 1038, 1039, 1040, 1041, 1042, 1045];
	assert.ok(Math.abs(distance(at(posed, ring[0]), at(posed, ring[4])) - distance(at(positions, ring[0]), at(positions, ring[4]))) < 1e-4);
	const direction = (a, b) => { const d = distance(a, b); return [(b[0] - a[0]) / d, (b[1] - a[1]) / d, (b[2] - a[2]) / d]; };
	const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	const centre = list => { const points = ring.map(v => at(list, v)); return [0, 1, 2].map(k => points.reduce((sum, p) => sum + p[k], 0) / points.length); };
	assert.ok(dot(direction(rightArmJoints.shoulder, centre(posed)), direction(rightArmJoints.shoulder, rightArmJoints.elbowTarget)) > 0.99, "upper arm aims at the elbow target");
	// Normals turn with the arm and stay unit length.
	const normals = poseRightArmNormals(positions, positions.map((_, index) => (index % 3 === 2 ? 1 : 0)));
	for (const v of upper) assert.ok(Math.abs(Math.hypot(...at(normals, v)) - 1) < 1e-6);
});

test("palm turns up without moving the cuff rings or opposite arm", async () => {
	const { poseRightArmPositions, turnPalmUp } = await import(pathToFileURL(join(output, "patientArmPose.js")).href);
	const before = Array.from(poseRightArmPositions(positions, indices));
	const after = before.slice();
	turnPalmUp(after, indices);
	const fingers = [1310, 1327, 1330, 1245];
	for (let i = 1; i < fingers.length; i++) {
		const spacing = after[3 * fingers[i]] - after[3 * fingers[i - 1]];
		assert.ok(spacing > 0.010, "adjacent finger landmarks remain separated");
	}
	for (let v = 0; v < 1464; v++) {
		if (!isRightArmVertex(v) || [1022, 1023, 1028, 1038, 1039, 1040, 1041, 1042, 1045, 1025, 1026, 1027, 1029, 1032, 1037, 1043, 1044, 1046].includes(v)) {
			assert.deepEqual(after.slice(3 * v, 3 * v + 3), before.slice(3 * v, 3 * v + 3));
		}
	}
	// In the palm-up pose the thumb lies outside the little finger (-X),
	// and the fingers spread across the pad rather than stacking vertically.
	assert.ok(after[1140 * 3] < after[1245 * 3] - 0.05);
	assert.ok(after[1310 * 3 + 2] > after[1225 * 3 + 2] + 0.012, "index fingertip curls above the palm");
	assert.ok(Math.abs(after[1310 * 3] - after[1225 * 3]) < 0.018, "index finger follows the palm without hooking sideways");
	assert.ok(after[1310 * 3 + 1] > -0.36, "index fingertip stays on the pad");
	assert.ok(after[1310 * 3 + 1] > -0.355, "index reach remains visibly shorter at distance");
	assert.ok(after[1310 * 3 + 1] > -0.36, "index remains short in reach");
	assert.ok(after[1245 * 3 + 1] - after[1310 * 3 + 1] < 0.027, "index finger rests close to the other fingers");
	const widthAt = forward => {
		const xs = [];
		for (let i = 0; i < after.length; i += 3) {
			if (isRightArmVertex(i / 3) && Math.abs(after[i + 1] + forward) < 0.013) xs.push(after[i]);
		}
		return Math.max(...xs) - Math.min(...xs);
	};
	assert.ok(widthAt(0.14) > widthAt(0.215) + 0.01, "forearm tapers toward the wrist");
	assert.ok(widthAt(0.30) > widthAt(0.225) + 0.008, "wrist narrows before the palm");
	assert.ok(widthAt(0.30) < 0.070, "hand remains narrower than 70 mm across the knuckles");
	assert.ok(after[1310 * 3 + 2] > after[1245 * 3 + 2] + 0.01, "thumb side tilts up while the palm remains open");
	assert.ok(Math.abs(after[1310 * 3 + 2] - after[1245 * 3 + 2]) < 0.02);
});

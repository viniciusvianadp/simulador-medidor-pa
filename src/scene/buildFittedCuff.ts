import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateTube } from "@babylonjs/core/Meshes/Builders/tubeBuilder";
import { Ray } from "@babylonjs/core/Culling/ray";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { hemRightSleeve } from "./hemRightSleeve";
import { MANNEQUIN_VERTEX_COUNT, isRightArmVertex } from "./patientClothingRegions";

/** Arm surface vertices: the original right arm, plus every vertex subdivision added there. */
const isArmVertex = (vertex: number) => vertex >= MANNEQUIN_VERTEX_COUNT || isRightArmVertex(vertex);

/** Fitted fabric cuff aligned to the current mannequin's posed right upper arm. */
export function buildFittedCuff(scene: Scene, patient: TransformNode): Mesh {
	const body = patient.getChildMeshes().find(mesh => mesh.metadata?.patientBody || mesh.getTotalVertices() === 1464);
	const positions = body?.getVerticesData("position");
	const bodyIndices = body?.getIndices();
	if (!body || !positions || !bodyIndices) throw new Error("Braço do paciente não encontrado para posicionar o manguito.");
	body.computeWorldMatrix(true);
	// Complete cross sections inspected on sitting_mannequin.glb. The pose helper
	// modifies these vertices before this function runs; use their final world positions.
	const ring = [1022, 1023, 1028, 1038, 1039, 1040, 1041, 1042, 1045];
	const lowerRing = [1025, 1026, 1027, 1029, 1032, 1037, 1043, 1044, 1046];
	const points = (indices: number[]) => indices.map(index => Vector3.TransformCoordinates(Vector3.FromArray(positions, index * 3), body.getWorldMatrix()));
	const centerOf = (vertices: Vector3[]) => {
		const min = vertices.reduce((a, b) => Vector3.Minimize(a, b), new Vector3(Infinity, Infinity, Infinity));
		const max = vertices.reduce((a, b) => Vector3.Maximize(a, b), new Vector3(-Infinity, -Infinity, -Infinity));
		return min.add(max).scale(0.5);
	};
	const vertices = points(ring);
	const center = centerOf(vertices);
	const axis = center.subtract(centerOf(points(lowerRing))).normalize();
	const radius = Math.max(...vertices.map(point => {
		const delta = point.subtract(center);
		return delta.subtract(axis.scale(Vector3.Dot(delta, axis))).length();
	})) + 0.002;
	const halfWidth = 0.060;
	const cuff = CreateCylinder("fitted-cuff-sleeve", {
		height: halfWidth * 2, diameter: radius * 2, subdivisions: 24,
		tessellation: 128, cap: Mesh.NO_CAP, sideOrientation: Mesh.DOUBLESIDE,
	}, scene);
	// The rounded lower rim should sit 2–3 cm above the elbow crease. The original ring
	// landmark was too proximal, where the arm is fused to the torso and occludes the cuff.
	cuff.position.copyFrom(center).addInPlace(axis.scale(-0.047));
	cuff.rotationQuaternion = Quaternion.Identity();
	Quaternion.FromUnitVectorsToRef(Vector3.Up(), axis, cuff.rotationQuaternion);
	cuff.computeWorldMatrix(true);
	const inverse = cuff.getWorldMatrix().clone().invert();
	const localArm = points(Array.from({ length: body.getTotalVertices() }, (_, index) => index))
		.map(point => Vector3.TransformCoordinates(point, inverse));
	const angles = 128;
	const angleOf = (step: number) => (step / angles) * Math.PI * 2;

	/**
	 * A smooth band around the arm between local heights yMin and yMax (the cuff's
	 * up axis runs toward the shoulder), with a clearance per row. Measure the skin on a
	 * grid and smooth the sampled contour around and along the band. Rays that slip through
	 * the gap between arm and torso and hit the torso are discarded as outliers.
	 */
	const armBand = (yMin: number, yMax: number, rows: number, clearanceAt: (row: number) => number) => {
		// Each triangle keeps its height span, so a ray only tests the triangles at its height.
		const triangles: { corners: [Vector3, Vector3, Vector3]; low: number; high: number }[] = [];
		for (let i = 0; i < bodyIndices.length; i += 3) {
			// Include the shared underarm faces: their skin can project through the shoulder rim.
			if (![bodyIndices[i], bodyIndices[i + 1], bodyIndices[i + 2]].some(isArmVertex)) continue;
			const corners: [Vector3, Vector3, Vector3] = [localArm[bodyIndices[i]], localArm[bodyIndices[i + 1]], localArm[bodyIndices[i + 2]]];
			const low = Math.min(...corners.map(point => point.y));
			const high = Math.max(...corners.map(point => point.y));
			if (high < yMin || low > yMax) continue;
			triangles.push({ corners, low, high });
		}
		const skinDistance = (y: number, angle: number): number => {
			const ray = new Ray(new Vector3(0, y, 0), new Vector3(Math.cos(angle), 0, Math.sin(angle)));
			let distance = Infinity;
			for (const { corners, low, high } of triangles) {
				if (y < low || y > high) continue;
				const hit = ray.intersectsTriangle(...corners);
				if (hit && hit.distance > 0) distance = Math.min(distance, hit.distance);
			}
			// A missed ray must not fall back to the wider shoulder-ring radius.
			return distance;
		};
		const rowY = (row: number) => yMin + ((yMax - yMin) * row) / (rows - 1);
		const skin = Array.from({ length: rows }, (_, row) => {
			const measured = Array.from({ length: angles }, (_, step) => skinDistance(rowY(row), angleOf(step)));
			const valid = measured.filter(Number.isFinite).sort((a, b) => a - b);
			const median = valid[Math.floor(valid.length / 2)] ?? 0.04;
			const observed = measured.map(distance => Number.isFinite(distance) ? distance : NaN);
			// Fill ray gaps from neighboring measured skin directions in this row.
			return observed.map((distance, step) => {
				if (Number.isFinite(distance)) return distance;
				for (let span = 1; span < angles / 2; span++) {
					const before = observed[(step - span + angles) % angles];
					const after = observed[(step + span) % angles];
					if (Number.isFinite(before) && Number.isFinite(after)) return (before + after) / 2;
				}
				return median;
			});
		});
		let grid = skin.map((distances, row) => {
			return distances.map(distance => distance + clearanceAt(row));
		});
		const smoothAround = (values: number[]) => values.map((_, step) => {
			let sum = 0;
			for (let k = -3; k <= 3; k++) sum += values[(step + k + angles) % angles];
			return sum / 7;
		});
		grid = grid.map(smoothAround);
		grid = grid.map((values, row) => values.map((_, step) => {
			let sum = 0, count = 0;
			for (let k = -2; k <= 2; k++) {
				const r = row + k;
				if (r < 0 || r >= rows) continue;
				sum += grid[r][step];
				count++;
			}
			return sum / count;
		}));
		// Smoothing must never pull the fabric into the skin.
		grid = grid.map((values, row) => values.map((value, step) => Math.max(value, skin[row][step] + 0.002)));
		/** Radius of the band at height y and in the given direction (bilinear on the grid). */
		return (y: number, direction: Vector3): number => {
			const angle = (Math.atan2(direction.z, direction.x) + Math.PI * 2) % (Math.PI * 2);
			const a = (angle / (Math.PI * 2)) * angles;
			const a0 = Math.floor(a) % angles, a1 = (a0 + 1) % angles, ta = a - Math.floor(a);
			const r = Math.min(rows - 1, Math.max(0, ((y - yMin) / (yMax - yMin)) * (rows - 1)));
			const r0 = Math.floor(r), r1 = Math.min(rows - 1, r0 + 1), tr = r - r0;
			const at = (row: number) => grid[row][a0] * (1 - ta) + grid[row][a1] * ta;
			return at(r0) * (1 - tr) + at(r1) * tr;
		};
	};

	// The cuff: the air bladder makes it about 5 mm thick over the skin in the middle, and
	// the edges are snug against the arm, as on a real cuff. A uniform gap made the band
	// read as a loose tube, with the skin visible inside its open ends.
	const cuffRows = 25;
	const fabricRadius = armBand(-halfWidth, halfWidth, cuffRows, row => {
		const bulge = Math.sqrt(Math.sin((Math.PI * row) / (cuffRows - 1)));
		return 0.0025 + 0.004 * bulge;
	});
	const cloth = cuff.getVerticesData("position")!;
	const indices = cuff.getIndices()!;
	for (let i = 0; i < cloth.length; i += 3) {
		const direction = new Vector3(cloth[i], 0, cloth[i + 2]).normalize();
		const distance = fabricRadius(cloth[i + 1], direction);
		cloth[i] = direction.x * distance;
		cloth[i + 2] = direction.z * distance;
	}
	const normals: number[] = [];
	VertexData.ComputeNormals(cloth, indices, normals);
	cuff.setVerticesData("position", cloth);
	cuff.setVerticesData("normal", normals);
	cuff.refreshBoundingInfo();

	const hoseX = fabricRadius(-halfWidth, Vector3.Right());
	const dialMount = [fabricRadius(0, Vector3.Right()), 0, 0];
	cuff.metadata = { dialMount, assetId: "fitted-cuff-sleeve", logicalTarget: "cuff", arm: "direito", hosePorts: [[hoseX, -halfWidth, -0.009], [hoseX, -halfWidth, 0.009]] };
	cuff.isPickable = true;
	const fabric = new StandardMaterial("fitted-cuff-fabric", scene);
	fabric.diffuseColor = Color3.White();
	fabric.specularColor.setAll(0.035);
	// The arm is fused to the torso at the armpit, so its skin can be nearly coplanar
	// with the cuff there. A small depth bias keeps the outer fabric visible at that seam.
	fabric.zOffset = -1;
	fabric.zOffsetUnits = -1;
	const texture = new DynamicTexture("fitted-cuff-weave", { width: 1024, height: 512 }, scene, false);
	const context = texture.getContext();
	context.fillStyle = "#202a30";
	context.fillRect(0, 0, 1024, 512);
	context.fillStyle = "#29343a";
	for (let x = 0; x < 1024; x += 5) context.fillRect(x, 0, 1, 512);
	context.fillStyle = "#182227";
	for (let y = 0; y < 512; y += 5) context.fillRect(0, y, 1024, 1);
	context.fillStyle = "#6e7d81";
	for (let x = 0; x < 1024; x += 14) {
		context.fillRect(x, 14, 7, 2);
		context.fillRect(x, 496, 7, 2);
	}
	texture.update();
	fabric.diffuseTexture = texture;
	cuff.material = fabric;
	const trim = new StandardMaterial("fitted-cuff-trim", scene);
	trim.diffuseColor = Color3.FromHexString("#10191e");
	trim.specularColor.setAll(0.02);
	trim.zOffset = -1;
	trim.zOffsetUnits = -1;
	// Rounded hems give the band visible thickness at both edges.
	for (const [name, y] of [["fitted-cuff-hem-top", halfWidth], ["fitted-cuff-hem-bottom", -halfWidth]] as const) {
		const path = Array.from({ length: angles + 1 }, (_, step) => {
			const direction = new Vector3(Math.cos(angleOf(step)), 0, Math.sin(angleOf(step)));
			return direction.scale(fabricRadius(y, direction) - 0.001).add(new Vector3(0, y, 0));
		});
		const hem = CreateTube(name, { path, radius: 0.0045, tessellation: 10, cap: Mesh.NO_CAP }, scene);
		hem.parent = cuff;
		hem.material = trim;
		hem.isPickable = false;
	}

	// Shirt sleeve: cut the arm surface 16 mm above the cuff. Above it is shirt (armpit
	// included) and below it skin. The gap leaves bare arm between the shirt and cuff.
	// Leave a visible strip of bare arm between the cuff edge and rolled shirt hem.
	// The clearance exceeds the combined half-thickness of the cuff rim and sleeve roll.
	const sleeveGap = 0.016;
	if (body instanceof Mesh) hemRightSleeve(body, cuff.position.add(axis.scale(halfWidth + sleeveGap)), axis);
	trim.backFaceCulling = false;
	// Sew the flap and label onto the same curved surface so neither sinks
	// into the fabric when the cuff is refit to a different contour.
	const makePatch = (name: string, centerY: number, height: number, halfAngle: number, clearance: number): Mesh => {
		const columns = 12, rows = 16;
		const points: number[] = [], uv: number[] = [], patchIndices: number[] = [], patchNormals: number[] = [];
		for (let row = 0; row <= rows; row++) {
			const y = centerY + (row / rows - 0.5) * height;
			for (let col = 0; col <= columns; col++) {
				const angle = (col / columns * 2 - 1) * halfAngle;
				const direction = new Vector3(Math.cos(angle), 0, Math.sin(angle));
				const distance = fabricRadius(y, direction) + clearance;
				points.push(direction.x * distance, y, direction.z * distance);
				uv.push(1 - col / columns, row / rows);
				if (row === rows || col === columns) continue;
				const corner = row * (columns + 1) + col;
				const nextRow = corner + columns + 1;
				patchIndices.push(corner, nextRow, corner + 1, corner + 1, nextRow, nextRow + 1);
			}
		}
		VertexData.ComputeNormals(points, patchIndices, patchNormals);
		const patch = new Mesh(name, scene);
		const geometry = new VertexData();
		geometry.positions = points;
		geometry.indices = patchIndices;
		geometry.normals = patchNormals;
		geometry.uvs = uv;
		geometry.applyToMesh(patch);
		patch.parent = cuff;
		patch.isPickable = false;
		return patch;
	};
	makePatch("fitted-cuff-velcro", 0, 0.105, 0.32, 0.003).material = trim;
	const tag = makePatch("fitted-cuff-artery-label", -0.015, 0.043, 0.28, 0.005);
	const labelTexture = new DynamicTexture("fitted-cuff-label-texture", { width: 256, height: 320 }, scene, false);
	const labelContext = labelTexture.getContext() as unknown as CanvasRenderingContext2D;
	labelContext.fillStyle = "#e8eeeb";
	labelContext.fillRect(0, 0, 256, 320);
	labelContext.fillStyle = "#183c35";
	labelContext.textAlign = "center";
	labelContext.font = "bold 34px Arial";
	labelContext.fillText("ARTÉRIA", 128, 65);
	labelContext.font = "bold 100px Arial";
	labelContext.fillText("↓", 128, 195);
	labelContext.font = "26px Arial";
	labelContext.fillText("BRAÇO DIREITO", 128, 274);
	labelTexture.update();
	const label = new StandardMaterial("fitted-cuff-label", scene);
	label.diffuseTexture = labelTexture;
	label.specularColor.setAll(0);
	label.backFaceCulling = false;
	label.zOffset = -1;
	label.zOffsetUnits = -1;
	tag.material = label;
	cuff.computeWorldMatrix(true);
	return cuff;
}

import type { Scene } from "@babylonjs/core/scene";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { clinicalLayout } from "./clinicalLayout";

export function buildClinicalRoom(scene: Scene): Mesh {
	const { room, baseboard, supplyTable, supplyTableCenter, supplyPositions } = clinicalLayout;
	const material = (name: string, color: string): StandardMaterial => {
		const surface = new StandardMaterial(name, scene);
		surface.diffuseColor = Color3.FromHexString(color);
		surface.specularColor = Color3.Black();
		return surface;
	};
	const wall = material("clinical-wall-material", "#F2F2E9");
	const trim = material("clinical-trim-material", "#FFFFFF");
	const metal = material("clinical-metal-material", "#B6C3BF");
	const green = material("clinical-green-material", "#1B5947");
	const box = (
		name: string, width: number, height: number, depth: number,
		x: number, y: number, z: number, surface: StandardMaterial,
	): Mesh => {
		const mesh = CreateBox(name, { width, height, depth }, scene);
		mesh.position.set(x, y, z);
		mesh.material = surface;
		mesh.isPickable = false;
		return mesh;
	};

	const width = room.maxX - room.minX;
	const depth = room.maxZ - room.minZ;
	const centerX = (room.minX + room.maxX) / 2;
	const centerZ = (room.minZ + room.maxZ) / 2;
	const floor = CreateGround("ground", { width, height: depth }, scene);
	floor.position.set(centerX, 0, centerZ);
	floor.material = material("clinical-floor-material", "#C5D8D1");
	floor.checkCollisions = true;
	floor.isPickable = false;

	const thickness = room.wallThickness;
	for (const side of [-1, 1]) {
		const x = centerX + side * width / 2;
		const z = centerZ + side * depth / 2;
		box(`clinical-wall-x-${side}`, thickness, room.height, depth + 2 * thickness,
			x + side * thickness / 2, room.height / 2, centerZ, wall).checkCollisions = true;
		box(`clinical-wall-z-${side}`, width, room.height, thickness,
			centerX, room.height / 2, z + side * thickness / 2, wall).checkCollisions = true;
		box(`clinical-baseboard-x-${side}`, baseboard.depth, baseboard.height, depth,
			x - side * baseboard.depth / 2, baseboard.height / 2, centerZ, trim);
		box(`clinical-baseboard-z-${side}`, width - 2 * baseboard.depth, baseboard.height, baseboard.depth,
			centerX, baseboard.height / 2, z - side * baseboard.depth / 2, trim);
	}
	box("clinical-ceiling", width, thickness, depth, centerX, room.height + thickness / 2, centerZ, wall);

	const [tableX, tableZ] = supplyTableCenter;
	const topThickness = 0.04;
	const legWidth = 0.045;
	const legHeight = supplyTable.height - topThickness;
	box("instrument-table", supplyTable.width, topThickness, supplyTable.depth,
		tableX, supplyTable.height - topThickness / 2, tableZ, trim).checkCollisions = true;
	for (const x of [-1, 1]) {
		for (const z of [-1, 1]) {
			box(`instrument-table-leg-${x}-${z}`, legWidth, legHeight, legWidth,
				tableX + x * (supplyTable.width / 2 - legWidth), legHeight / 2,
				tableZ + z * (supplyTable.depth / 2 - legWidth), metal).checkCollisions = true;
		}
	}

	const [soapX, soapY, soapZ] = clinicalLayout.soapDispenser;
	const soap = box("soap-dispenser", 0.19, 0.28, 0.15, soapX, soapY, soapZ, trim);
	soap.metadata = { assetId: "hygiene-station", logicalTarget: "hygiene-station" };
	soap.isPickable = true;
	box("soap-dispenser-mount", 0.13, 0.22, soapZ - room.minZ,
		soapX, soapY, (soapZ + room.minZ) / 2, trim);

	const [recordX, recordZ] = supplyPositions.record;
	const clipboard = box("record-clipboard", 0.21, 0.014, 0.29,
		recordX, supplyTable.height + 0.009, recordZ, green);
	clipboard.metadata = { assetId: "record", logicalTarget: "record" };
	clipboard.isPickable = true;
	box("record-paper", 0.18, 0.002, 0.245, 0, 0.008, 0, trim).parent = clipboard;
	box("record-clip", 0.085, 0.012, 0.03, 0, 0.013, -0.115, metal).parent = clipboard;
	clipboard.computeWorldMatrix(true);
	return clipboard;
}

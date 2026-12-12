import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateTube } from "@babylonjs/core/Meshes/Builders/tubeBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Curve3 } from "@babylonjs/core/Maths/math.path";

/** Route both real instrument connections to the fitted cuff, replacing storage hoses. */
export function connectCuffInstrument(cuff: Mesh, instrument: TransformNode, tableTop: Vector3): TransformNode {
	const scene = cuff.getScene();
	const source = instrument.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.metadata?.logicalTarget === "gauge");
	if (!source) throw new Error("Instrumento não encontrado para conectar o manguito.");
	cuff.computeWorldMatrix(true);
	source.computeWorldMatrix(true);
	const connections = [new Vector3(0.435, 0.20, 0), new Vector3(-0.287, 0.179, 0.846)];
	const distalRim = cuff.metadata.hosePorts[0][1];
	// Choose a point on the fitted fabric facing the table, close to the distal rim.
	const towardTable = tableTop.subtract(cuff.getAbsolutePosition());
	towardTable.y = 0;
	towardTable.normalize();
	const localDirection = Vector3.TransformNormal(towardTable, cuff.getWorldMatrix().clone().invert());
	localDirection.y = 0;
	localDirection.normalize();
	const fabric = cuff.getVerticesData("position")!;
	let best = -Infinity;
	const bulbPort = Vector3.Zero();
	for (let i = 0; i < fabric.length; i += 3) {
		const point = Vector3.FromArray(fabric, i);
		const score = Vector3.Dot(point, localDirection) - Math.abs(point.y - distalRim);
		if (score > best) {
			best = score;
			bulbPort.copyFrom(point);
		}
	}
	// Align the dial neck with the outer cuff surface independently of the hand controls.
	const mount = Vector3.TransformCoordinates(Vector3.FromArray(cuff.metadata.dialMount), cuff.getWorldMatrix());
	// Use only the retained dial triangles. The imported vertex buffer also
	// contains the removed storage cuff, so its original bounds are too large.
	const outward = Vector3.TransformNormal(Vector3.Right(), cuff.getWorldMatrix()).normalize();
	// The GLB's dial faces local +Y. Align it before measuring its back
	// against the fabric, accounting for the imported mesh's parent transform.
	const localOutward = Vector3.TransformNormal(outward.add(Vector3.Up().scale(0.12)).normalize(), source.getWorldMatrix().clone().invert()).normalize();
	const tilt = Quaternion.Identity();
	Quaternion.FromUnitVectorsToRef(Vector3.Up(), localOutward, tilt);
	const rotation = source.rotationQuaternion ?? Quaternion.FromEulerVector(source.rotation);
	source.rotationQuaternion = rotation.multiply(tilt).normalize();
	source.computeWorldMatrix(true);
	const vertices = source.getVerticesData("position")!;
	const indices = new Set(source.getIndices()!);
	let nearest = Infinity;
	const center = Vector3.Zero();
	const min = new Vector3(Infinity, Infinity, Infinity);
	const max = new Vector3(-Infinity, -Infinity, -Infinity);
	for (const index of indices) {
		const vertex = Vector3.FromArray(vertices, index * 3);
		min.minimizeInPlace(vertex);
		max.maximizeInPlace(vertex);
		const point = Vector3.TransformCoordinates(vertex, source.getWorldMatrix());
		nearest = Math.min(nearest, Vector3.Dot(point, outward));
		center.addInPlace(point);
	}
	center.scaleInPlace(1 / indices.size);
	const clearance = Vector3.Dot(center, outward) - nearest;
	source.setBoundingInfo(new BoundingInfo(min, max));
	source.setAbsolutePosition(source.getAbsolutePosition().add(mount.subtract(center)).add(outward.scale(clearance)));
	source.computeWorldMatrix(true);
	// Leave a visible bend between the gauge neck and the fabric below it.
	const dialEnd = Vector3.TransformCoordinates(connections[0], source.getWorldMatrix());
	const dialEndLocal = Vector3.TransformCoordinates(dialEnd, cuff.getWorldMatrix().clone().invert());
	dialEndLocal.y = Math.max(distalRim, dialEndLocal.y - 0.032);
	let closest = Infinity;
	const dialPort = Vector3.Zero();
	for (let i = 0; i < fabric.length; i += 3) {
		const point = Vector3.FromArray(fabric, i);
		const distance = Vector3.DistanceSquared(point, dialEndLocal);
		if (distance < closest) {
			closest = distance;
			dialPort.copyFrom(point);
		}
	}
	const ports = [dialPort, bulbPort];

	const root = new TransformNode("fitted-cuff-hoses", scene);
	const stand = new TransformNode("measurement-stand", scene);
	stand.parent = root;
	stand.position.copyFrom(tableTop);
	const enamel = new StandardMaterial("bulb-table-enamel", scene);
	enamel.diffuseColor = Color3.FromHexString("#e3eaea");
	const top = CreateBox("measurement-stand-top", { width: 0.34, depth: 0.30, height: 0.025 }, scene);
	top.position.y = -0.0125;
	top.metadata = { logicalTarget: "instrument-work-surface" };
	const post = CreateCylinder("measurement-stand-post", { diameter: 0.035, height: tableTop.y - 0.025 }, scene);
	post.position.y = -(tableTop.y + 0.025) / 2;
	const foot = CreateCylinder("measurement-stand-foot", { diameter: 0.24, height: 0.025 }, scene);
	foot.position.y = 0.0125 - tableTop.y;
	for (const part of [top, post, foot]) {
		part.parent = stand;
		part.material = enamel;
	}
	const valveBody = scene.getMeshByName("instrument-valve-body");
	const bulb = scene.getMeshByName("instrument-bulb");
	if (bulb && valveBody) {
		// The asset's original pose lays the bulb flat with the valve accessible.
		const dock = new TransformNode("table-bulb", scene);
		dock.parent = bulb.parent;
		for (const part of [bulb, valveBody, scene.getMeshByName("instrument-bulb-cap")]) {
			if (part) part.parent = dock;
		}
		bulb.computeWorldMatrix(true);
		const box = bulb.getBoundingInfo().boundingBox;
		const contact = new Vector3(box.centerWorld.x, box.minimumWorld.y, box.centerWorld.z);
		dock.setAbsolutePosition(dock.getAbsolutePosition().add(tableTop.subtract(contact)));
	}
	const rubber = new StandardMaterial("fitted-cuff-hose-rubber", scene);
	rubber.diffuseColor = Color3.FromHexString("#171c20");
	rubber.specularColor.setAll(0.08);
	const dialFitting = CreateCylinder("cuff-dial-hose-fitting", { diameter: 0.011, height: 0.012, tessellation: 12 }, scene);
	dialFitting.parent = root;
	const fittingMaterial = new StandardMaterial("cuff-dial-hose-fitting-material", scene);
	fittingMaterial.diffuseColor = Color3.FromHexString("#626b70");
	fittingMaterial.specularColor.setAll(0.15);
	dialFitting.material = fittingMaterial;
	dialFitting.metadata = { logicalTarget: "gauge" };
	const tubes: Mesh[] = [];
	const lastEnds: Vector3[] = [];
	const hoseRadius = 0.003;
	const update = (): void => {
		for (let index = 0; index < connections.length; index++) {
			const connector = index === 1 && valveBody ? valveBody : source;
			connector.computeWorldMatrix(true);
			const end = Vector3.TransformCoordinates(connections[index], connector.getWorldMatrix());
			if (lastEnds[index] && Vector3.DistanceSquared(lastEnds[index], end) < 0.000001) continue;
			const start = Vector3.TransformCoordinates(ports[index], cuff.getWorldMatrix());
			const lead = Vector3.Lerp(start, end, 1 / 3);
			const tail = Vector3.Lerp(start, end, 2 / 3);
			if (index === 0) {
				// The short dial hose bows away from the cuff before joining the dial neck.
				lead.addInPlace(outward.scale(0.020));
				tail.addInPlace(outward.scale(0.020));
				const exit = lead.subtract(start).normalize();
				// Sink the foot into the fabric and sleeve the first few millimeters of hose.
				dialFitting.position.copyFrom(start.add(exit.scale(0.002)));
				const fittingRotation = Quaternion.Identity();
				Quaternion.FromUnitVectorsToRef(Vector3.Up(), exit, fittingRotation);
				dialFitting.rotationQuaternion = fittingRotation;
			} else {
				// Clear the arm on the table side, then let the slack fall toward the surface.
				// When the bulb is raised, keep the low part of the hose below the valve.
				lead.copyFrom(start).addInPlace(towardTable.scale(0.15));
				// Bow around the inner edge of the raised pad before descending.
				lead.z += 0.16;
				lead.y -= 0.015;
				const restingHeight = tableTop.y + hoseRadius;
				tail.y = Math.max(Math.min(restingHeight, end.y), Math.min(start.y, end.y) - 0.08);
			}
			const path = Curve3.CreateCubicBezier(start, lead, tail, end, 40).getPoints();
			const tube = CreateTube(`fitted-cuff-hose-${index}`, {
				path, radius: hoseRadius, tessellation: 10, cap: Mesh.CAP_ALL,
				updatable: true, instance: tubes[index],
			}, scene);
			tube.parent = root;
			tube.material = rubber;
			tube.metadata = { logicalTarget: "gauge", instrumentRole: "pressure-hose" };
			tubes[index] = tube;
			lastEnds[index] = end;
		}
	};
	update();
	const observer = scene.onBeforeRenderObservable.add(update);
	root.onDisposeObservable.add(() => scene.onBeforeRenderObservable.remove(observer));
	return root;
}

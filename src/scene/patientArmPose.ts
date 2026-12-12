// Framework-free pose of the seated mannequin's right arm, so tests can run it under Node.
//
// sitting_mannequin.glb has no skeleton. Its right arm hangs beside the torso with
// the forearm resting forward on the thigh. The measurement needs it raised onto the
// armrest at heart level. Each limb segment turns rigidly about its joint, like a
// skinned arm: translating vertices instead shears the upper arm into a flat bar.
// Coordinates are the mesh's own: +Z up, -Y forward, X lateral (the right arm is at -X).
import { MANNEQUIN_VERTEX_COUNT, isRightArmVertex } from "./patientClothingRegions.js";

import { clinicalLayout } from "./clinicalLayout.js";

const { inward, forward } = clinicalLayout.armrestOffset;

type Vec = [number, number, number];

/** Joint centres measured on the original mesh, and where the pose puts the elbow and hand. */
export const rightArmJoints = {
	shoulder: [-0.185, 0.125, 0.93] as Vec,
	elbow: [-0.19, 0.075, 0.645] as Vec,
	/** Centre of the hand, which rests forward on the thigh. */
	hand: [-0.15, -0.24, 0.505] as Vec,
	/** Rotate forward around the shoulder to bring the elbow closer to the body. */
	elbowTarget: [-0.41 + inward, 0.065 - forward, 0.75] as Vec,
	// The wrist and palm need more lift than the elbow to rest on the pad.
	handTarget: [-0.385 + inward, -0.23 - forward, 0.818] as Vec,
};

/** Joint blend zones, by original height: rotation fades in below the shoulder and switches to the forearm across the elbow. */
const shoulderBlend = { from: 0.99, to: 0.87 };
const elbowBlend = { from: 0.68, to: 0.59 };

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec): number => Math.sqrt(dot(a, a));
const normalize = (a: Vec): Vec => scale(a, 1 / length(a));

/** Rotation taking direction `from` onto direction `to` (shortest arc), as a function. */
function rotationBetween(from: Vec, to: Vec): (v: Vec) => Vec {
	const a = normalize(from), b = normalize(to);
	const axisRaw = cross(a, b);
	const sin = length(axisRaw);
	const cos = dot(a, b);
	if (sin < 1e-9) return v => [...v];
	const k = scale(axisRaw, 1 / sin);
	// Rodrigues' rotation formula.
	return v => add(add(scale(v, cos), scale(cross(k, v), sin)), scale(k, dot(k, v) * (1 - cos)));
}

const smoothstep = (from: number, to: number, value: number): number => {
	const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
	return t * t * (3 - 2 * t);
};

/** The two limb rotations and the blend weights of a vertex, shared by positions and normals. */
function armRig() {
	const { shoulder, elbow, hand, elbowTarget, handTarget } = rightArmJoints;
	// Upper arm: turn about the shoulder so the elbow points at its target.
	const upper = rotationBetween(sub(elbow, shoulder), sub(elbowTarget, shoulder));
	const posedElbow = add(shoulder, upper(sub(elbow, shoulder)));
	// Forearm: hang from the posed elbow and turn so the hand lands on its target.
	const fore = rotationBetween(sub(hand, elbow), sub(handTarget, posedElbow));
	const weights = (z: number) => ({
		toUpper: smoothstep(shoulderBlend.from, shoulderBlend.to, z),
		toFore: smoothstep(elbowBlend.from, elbowBlend.to, z),
	});
	return { shoulder, elbow, posedElbow, upper, fore, weights };
}

/** Joint centre after rotation, which preserves the original upper-arm length. */
export function posedRightElbow(): Vec {
	return armRig().posedElbow;
}

/**
 * Returns posed positions for the mannequin; any other mesh is returned unchanged.
 * Only the right arm and the outer deltoid/triceps vertices move, unless the mesh's
 * triangle indices are given: then the armpit seam on the torso follows the arm too
 * (see followArmpit), which removes the skin membrane the raised arm would stretch.
 */
export function poseRightArmPositions(original: ArrayLike<number>, indices?: ArrayLike<number>): Float32Array {
	const posed = Float32Array.from(original);
	if (original.length / 3 !== MANNEQUIN_VERTEX_COUNT) return posed;
	const { shoulder, elbow, posedElbow, upper, fore, weights } = armRig();
	for (let index = 0; index < MANNEQUIN_VERTEX_COUNT; index++) {
		if (!isRightArmVertex(index)) continue;
		const v: Vec = [original[index * 3], original[index * 3 + 1], original[index * 3 + 2]];
		const { toUpper, toFore } = weights(v[2]);
		const shoulderSide = add(scale(v, 1 - toUpper), scale(add(shoulder, upper(sub(v, shoulder))), toUpper));
		const result = add(scale(shoulderSide, 1 - toFore), scale(add(posedElbow, fore(sub(v, elbow))), toFore));
		posed.set(result, index * 3);
	}
	if (indices) followArmpit(original, posed, indices);
	return posed;
}

// Only these three points of sitting_mannequin.glb are fused to the inner arm.
// The middle point shares a short edge with the arm and needs more travel.
// Leave the surrounding chest, back and shoulder at their original width.
const armpitWeights = new Map([[969, 0.18], [970, 0.72], [971, 0.18]]);

function followArmpit(original: ArrayLike<number>, posed: Float32Array, indices: ArrayLike<number>): void {
	for (const [vertex, weight] of armpitWeights) {
		const neighbours = new Set<number>();
		for (let i = 0; i < indices.length; i++) {
			if (indices[i] !== vertex) continue;
			const triangle = i - i % 3;
			for (let k = triangle; k < triangle + 3; k++) {
				if (isRightArmVertex(indices[k])) neighbours.add(indices[k]);
			}
		}
		if (!neighbours.size) continue;
		for (let axis = 0; axis < 3; axis++) {
			let shift = 0;
			for (const arm of neighbours) shift += posed[arm * 3 + axis] - original[arm * 3 + axis];
			posed[vertex * 3 + axis] += weight * shift / neighbours.size;
		}
		// Lift the bottom of the fold so the sleeve meets the torso higher up.
		if (vertex === 970) posed[vertex * 3 + 2] += 0.009;
	}
}

/**
 * Turns the original normals with the arm, so clothing offset along them still points
 * away from the posed skin. Takes the ORIGINAL positions, which set the blend weights.
 */
export function poseRightArmNormals(original: ArrayLike<number>, normals: ArrayLike<number>): Float32Array {
	const posed = Float32Array.from(normals);
	if (original.length / 3 !== MANNEQUIN_VERTEX_COUNT || normals.length !== original.length) return posed;
	const { upper, fore, weights } = armRig();
	for (let index = 0; index < MANNEQUIN_VERTEX_COUNT; index++) {
		if (!isRightArmVertex(index)) continue;
		const n: Vec = [normals[index * 3], normals[index * 3 + 1], normals[index * 3 + 2]];
		const { toUpper, toFore } = weights(original[index * 3 + 2]);
		const shoulderSide = add(scale(n, 1 - toUpper), scale(upper(n), toUpper));
		const blended = add(scale(shoulderSide, 1 - toFore), scale(fore(n), toFore));
		posed.set(length(blended) > 1e-9 ? normalize(blended) : n, index * 3);
	}
	return posed;
}

/** Distribute supination along the subdivided forearm. Rolling the coarse
 * mesh before elbow blending would pinch the joint. */
export function turnPalmUp(positions: number[], indices: ArrayLike<number>): void {
	// Trace the finger surfaces beyond the knuckles on the unrolled hand.
	// Follow their edges so subdivision vertices inherit the correct finger.
	const links = new Map<number, number[]>();
	for (let i = 0; i < indices.length; i++) {
		const a = indices[i];
		if (positions[a * 3 + 1] > -0.34 || positions[a * 3] > -0.23) continue;
		const b = indices[i - i % 3 + (i + 1) % 3];
		const neighbors = links.get(a) ?? [];
		neighbors.push(b);
		links.set(a, neighbors);
	}
	const fingers = new Map<number, { x: number; z: number; spread: number; taper: number }>();
	// Finger landmarks, lateral and vertical centers in metres, spread and taper.
	for (const [tip, x, z, spread, taper] of [
		[1310, -0.366, 0.757, -0.0065, -0.04],
		[1327, -0.350, 0.751, 0.002, -0.18],
		[1330, -0.332, 0.745, 0.001, 0.045],
		[1245, -0.315, 0.739, 0.002, 0.10],
	]) fingers.set(tip, { x, z, spread, taper });
	// Grow from all fingertips together so shared knuckle vertices are
	// assigned to the nearest digit, regardless of the order of the faces.
	for (const [v, profile] of fingers) {
		for (const next of links.get(v) ?? []) {
			if (links.has(next) && !fingers.has(next)) fingers.set(next, profile);
		}
	}
	const elbow = posedRightElbow();
	const axis = normalize([0.135, -1, 0.047]);
	for (let i = 0; i < positions.length; i += 3) {
		if (i / 3 < MANNEQUIN_VERTEX_COUNT && !isRightArmVertex(i / 3)) continue;
		const v = sub([positions[i], positions[i + 1], positions[i + 2]], elbow);
		const reach = dot(v, axis);
		if (reach <= 0.046) continue;
		const angle = smoothstep(0.046, 0.22, reach) * 98 * Math.PI / 180;
		const cos = Math.cos(angle);
		const rolled = add(add(scale(v, cos), scale(cross(axis, v), Math.sin(angle))),
			scale(axis, reach * (1 - cos)));
		// Slightly flex the forearm, keeping the shoulder and cuff stationary.
		const flex = smoothstep(0.046, 0.14, reach) * 0.025;
		// Settle the wrist onto the pad.
		const wrist = 0.009 * Math.exp(-(((reach - 0.21) / 0.075) ** 2));
		positions[i] = elbow[0] + rolled[0];
		positions[i + 1] = elbow[1] + rolled[1] * Math.cos(flex) + rolled[2] * Math.sin(flex);
		positions[i + 2] = elbow[2] + rolled[2] * Math.cos(flex) - rolled[1] * Math.sin(flex) - wrist;
		// Restore lateral fullness lost when the narrow side of the forearm
		// turns up. Fade out at the cuff and wrist, preserving pad contact.
		const forward = -positions[i + 1];
		const belly = smoothstep(0.055, 0.105, forward) * Math.exp(-(((forward - 0.157) / 0.075) ** 2));
		positions[i] += belly * (0.009 + 0.37 * (positions[i] + 0.337));

		// Bring the wrist back on the pad. Shift the whole hand together
		// so shortening the reach leaves the palm and knuckles intact.
		const wristBlend = smoothstep(0.075, 0.31, forward);
		positions[i + 1] += clinicalLayout.wristOffset.back * wristBlend;
		positions[i] += clinicalLayout.wristOffset.inward * wristBlend;

		if (forward > 0.23) {
			relaxHand(positions, i, forward);
			const center = -0.321 + clinicalLayout.wristOffset.inward;
			const digit = fingers.get(i / 3);
			if (digit) {
				const blend = smoothstep(0.34, 0.36, forward);
				const index = smoothstep(-0.009, -0.022, positions[i] + clinicalLayout.wristOffset.inward);
				const rise = (forward - 0.34) * 0.32;
				// Relax the tips inward without closing the gaps at the knuckles.
				const curl = smoothstep(0.35, 0.405, forward);
				positions[i] += curl * (center - digit.x) * 0.07;
				positions[i + 1] += curl * 0.004 - blend * index * 0.012;
				positions[i + 2] += curl * 0.002;
				positions[i] += blend * (digit.spread - digit.taper * (positions[i] - digit.x));
				positions[i + 2] -= blend * digit.taper * (positions[i + 2] - digit.z - rise);
			}
			// Recess the skin between the finger bases while leaving the tips free.
			const knuckles = Math.exp(-(((forward - 0.334) / 0.055) ** 2));
			const underside = smoothstep(0.763, 0.724, positions[i + 2]);
			positions[i + 1] += (0.012 + 0.013 * underside) * knuckles;

			// Narrow the palm gradually from the wrist, preserving pad contact.
			const palm = smoothstep(0.25, 0.345, forward);
			const wristTaper = 0.095 * Math.exp(-(((forward - 0.267) / 0.029) ** 2));
			positions[i] -= (wristTaper + palm * 0.19) * (positions[i] - center);
			positions[i + 2] -= palm * (0.28 - 0.17 * smoothstep(0.34, 0.39, forward)) * (positions[i + 2] - 0.726);
		}
	}
}

/** Shape the relaxed hand in its palm-up frame, then roll it toward the torso. */
function relaxHand(positions: number[], i: number, forward: number): void {
	const center = -0.321 + clinicalLayout.wristOffset.inward;
	const lateral = positions[i] - center;
	const thumb = smoothstep(0.29, 0.36, forward) * smoothstep(0.758, 0.788, positions[i + 2]);
	positions[i] -= 0.018 * thumb;
	positions[i + 2] -= 0.014 * thumb;

	// Gather the fingers from the knuckles. Narrow the index around its
	// own centre so the outer edge doesn't hook away from the palm.
	const extension = Math.max(0, forward - 0.325);
	const height = positions[i + 2] - 0.733;
	const weight = smoothstep(0, 0.025, extension) * (1 - thumb);
	const index = smoothstep(-0.009, -0.022, lateral);
	const finger = smoothstep(-0.022, 0.036, lateral);
	const bend = 0.397 + 0.105 * finger;
	const length = extension * (0.61 + 0.25 * finger - 0.08 * index);
	positions[i] -= weight * (0.04 * lateral);
	positions[i + 1] += weight * (extension - length * Math.cos(bend) + height * Math.sin(bend));
	positions[i + 2] += weight * (length * Math.sin(bend) + height * (Math.cos(bend) - 1));

	// Blend through the wrist and keep the little-finger side on the pad.
	const roll = smoothstep(0.23, 0.32, forward) * 15 * Math.PI / 180;
	const x = positions[i] - center;
	const z = positions[i + 2] - 0.746;
	positions[i] = center + x * Math.cos(roll) + z * Math.sin(roll);
	positions[i + 2] = 0.746 + z * Math.cos(roll) - (x - 0.019) * Math.sin(roll);
}

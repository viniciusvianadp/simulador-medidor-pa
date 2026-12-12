// Framework-free pose of the seated mannequin's right arm, so tests can run it under Node.
//
// sitting_mannequin.glb has no skeleton. Its right arm hangs beside the torso with
// the forearm resting forward on the thigh. The measurement needs it raised onto the
// armrest at heart level. Each limb segment turns rigidly about its joint, like a
// skinned arm: translating vertices instead shears the upper arm into a flat bar.
// Coordinates are the mesh's own: +Z up, -Y forward, X lateral (the right arm is at -X).
import { MANNEQUIN_VERTEX_COUNT, isRightArmVertex } from "./patientClothingRegions.js";

type Vec = [number, number, number];

/** Joint centres measured on the original mesh, and where the pose puts the elbow and hand. */
export const rightArmJoints = {
	shoulder: [-0.185, 0.125, 0.93] as Vec,
	elbow: [-0.19, 0.075, 0.645] as Vec,
	/** Centre of the hand, which rests forward on the thigh. */
	hand: [-0.15, -0.24, 0.505] as Vec,
	/** The same displacements the earlier pose applied, so the arm lands on the same armrest spot. */
	elbowTarget: [-0.41, 0.065, 0.75] as Vec,
	// The wrist and palm need more lift than the elbow to rest on the pad.
	handTarget: [-0.385, -0.23, 0.818] as Vec,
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
const armpitWeights = new Map([[969, 0.18], [970, 0.72], [971, 0.16]]);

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

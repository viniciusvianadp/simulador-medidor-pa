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

/** How much the torso vertices on the armpit seam follow their arm neighbours, and how much the next ring of torso vertices follows them. */
export const armpitFollow = { seam: 0.8, nextRing: 0.4, back: 0.12 };

/**
 * The mannequin's inner arm is fused to the torso down to the cuff's height, so raising
 * the arm stretched the few triangles of that seam up to five times their length, into
 * a membrane running from under the cuff to the chest. The torso vertices on the seam
 * now follow most of their arm neighbours' movement and the next ring of torso vertices
 * a little, which spreads the stretch into a short fold under the arm (worst edge about
 * 1.7 times its length). Vertices repeated at one position (texture seams) move together.
 */
function followArmpit(original: ArrayLike<number>, posed: Float32Array, indices: ArrayLike<number>): void {
	const count = original.length / 3;
	const keyOf = (v: number) => [0, 1, 2].map(axis => Math.round(original[v * 3 + axis] * 1e6)).join(",");
	const same = new Map<string, number[]>();
	for (let v = 0; v < count; v++) {
		const key = keyOf(v);
		same.set(key, [...(same.get(key) ?? []), v]);
	}
	// Neighbours by position, so a seam split by texture coordinates still counts as one point.
	const neighbours = new Map<string, Set<number>>();
	for (let i = 0; i + 2 < indices.length; i += 3) {
		for (let k = 0; k < 3; k++) {
			const a = indices[i + k], b = indices[i + (k + 1) % 3];
			for (const [from, to] of [[a, b], [b, a]]) {
				const key = keyOf(from);
				const set = neighbours.get(key) ?? new Set<number>();
				set.add(to);
				neighbours.set(key, set);
			}
		}
	}
	const isArmPoint = (key: string) => (same.get(key) ?? []).some(isRightArmVertex);
	const moved = (v: number): Vec => [posed[v * 3] - original[v * 3], posed[v * 3 + 1] - original[v * 3 + 1], posed[v * 3 + 2] - original[v * 3 + 2]];
	const mean = (shifts: Vec[]): Vec => scale(shifts.reduce((sum, shift) => add(sum, shift), [0, 0, 0] as Vec), 1 / shifts.length);

	const seam = new Map<string, Vec>();
	for (const [key, set] of neighbours) {
		if (isArmPoint(key)) continue;
		const arms = [...set].filter(isRightArmVertex);
		if (arms.length) {
			const shift = mean(arms.map(moved));
			seam.set(key, shift);
		}
	}
	const nextRing = new Map<string, Vec>();
	const backRing = new Map<string, Vec>();
	for (const key of seam.keys()) {
		for (const v of neighbours.get(key) ?? []) {
			const next = keyOf(v);
			if (isArmPoint(next) || seam.has(next) || nextRing.has(next)) continue;
			const upstream = [...(neighbours.get(next) ?? [])].map(keyOf).filter(other => seam.has(other));
			const shift = mean(upstream.map(other => seam.get(other)!));
			// Coordinates use -Y toward the front, so positive Y is the patient's back.
			(Number(next.split(",")[1]) > 100000 ? backRing : nextRing).set(next, shift);
		}
	}
	for (const [shifts, weight] of [[seam, armpitFollow.seam], [nextRing, armpitFollow.nextRing], [backRing, armpitFollow.back]] as const) {
		for (const [key, shift] of shifts) {
			for (const v of same.get(key) ?? []) {
				for (let axis = 0; axis < 3; axis++) posed[v * 3 + axis] = original[v * 3 + axis] + shift[axis] * weight;
			}
		}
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

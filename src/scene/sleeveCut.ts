// Framework-free cut of the measured arm's sleeve, so tests can run it under Node.
//
// The shirt is painted onto the mannequin by triangle. On the arm those triangles are
// large and slanted, so a hem that follows them zigzags and leaves wedges of bare skin
// at the armpit. Instead, cut the arm's surface along a plane across the upper arm,
// just above the cuff: every arm triangle above the plane becomes shirt, every one
// below stays skin, and the hem is the exact, straight intersection loop. Mixed
// torso/arm seam faces stay shirt above the plane and skin below it, so no shirt
// triangles enter the cuff while the upper armpit remains covered.

export type Triangle = [number, number, number];
export interface Face { corners: Triangle; material: number }
type Vec = [number, number, number];

export interface SleeveCutInput {
	/** Flat xyz positions; new hem vertices are appended. */
	positions: number[];
	/** Flat uv pairs, one per vertex; interpolated for the new vertices. */
	uvs: number[];
	faces: Face[];
	/** True for vertices of the measured arm (including any added by subdivision). */
	isArmVertex: (vertex: number) => boolean;
	/** A point on the hem plane and its normal, which points toward the shoulder. */
	planePoint: Vec;
	planeNormal: Vec;
	shirt: number;
	skin: number;
}

export interface SleeveCutResult {
	positions: number[];
	uvs: number[];
	faces: Face[];
	/** Vertex indices of the hem, in order around the arm (the loop is closed implicitly). */
	hem: number[];
}

const edgeKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/**
 * Splits the arm triangles that cross the plane and assigns shirt above it and skin
 * below it. Arm/torso seam faces on the shoulder side remain shirt; those on the cuff
 * side become skin, and crossing faces are split at the plane. Other torso, leg and
 * foot triangles are untouched.
 */
export function cutSleeve(input: SleeveCutInput): SleeveCutResult {
	const positions = input.positions.slice();
	const uvs = input.uvs.slice();
	const [px, py, pz] = input.planePoint;
	const length = Math.hypot(...input.planeNormal);
	const [nx, ny, nz] = input.planeNormal.map(value => value / length) as Vec;
	const distanceCache = new Map<number, number>();
	// Vertices exactly on the plane would make zero-area slivers; nudge them to the shoulder side.
	const distance = (v: number) => {
		let d = distanceCache.get(v);
		if (d === undefined) {
			d = (positions[v * 3] - px) * nx + (positions[v * 3 + 1] - py) * ny + (positions[v * 3 + 2] - pz) * nz;
			if (Math.abs(d) < 1e-7) d = 1e-7;
			distanceCache.set(v, d);
		}
		return d;
	};
	const crossings = new Map<string, number>();
	// Split points by the positions of their edge's ends, to find the same edge again where
	// the mesh repeats its vertices along a texture seam.
	const pointKey = (v: number) => [0, 1, 2].map(axis => Math.round(positions[v * 3 + axis] * 1e6)).join(",");
	const pairKey = (a: number, b: number) => [pointKey(a), pointKey(b)].sort().join("|");
	const splitPoints = new Map<string, Vec>();
	const addVertex = (a: number, b: number, t: number) => {
		const vertex = positions.length / 3;
		for (let axis = 0; axis < 3; axis++) positions.push(positions[a * 3 + axis] + (positions[b * 3 + axis] - positions[a * 3 + axis]) * t);
		for (let axis = 0; axis < 2; axis++) uvs.push(uvs[a * 2 + axis] + (uvs[b * 2 + axis] - uvs[a * 2 + axis]) * t);
		distanceCache.set(vertex, 0);
		crossings.set(edgeKey(a, b), vertex);
		return vertex;
	};
	const crossing = (a: number, b: number) => {
		const key = edgeKey(a, b);
		const existing = crossings.get(key);
		if (existing !== undefined) return existing;
		const t = distance(a) / (distance(a) - distance(b));
		const vertex = addVertex(a, b, t);
		splitPoints.set(pairKey(a, b), [positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]]);
		return vertex;
	};
	/** The vertex splitting edge a-b, if that edge (or a seam copy of it) was split. */
	const splitVertex = (a: number, b: number): number | undefined => {
		const existing = crossings.get(edgeKey(a, b));
		if (existing !== undefined) return existing;
		const point = splitPoints.get(pairKey(a, b));
		if (!point) return undefined;
		const span = Math.hypot(positions[b * 3] - positions[a * 3], positions[b * 3 + 1] - positions[a * 3 + 1], positions[b * 3 + 2] - positions[a * 3 + 2]);
		const along = Math.hypot(point[0] - positions[a * 3], point[1] - positions[a * 3 + 1], point[2] - positions[a * 3 + 2]);
		return addVertex(a, b, along / span);
	};
	const side = (v: number) => (distance(v) > 0 ? input.shirt : input.skin);

	const faces: Face[] = [];
	const segments: [number, number][] = [];
	for (const face of input.faces) {
		const arm = face.corners.map(input.isArmVertex);
		if (!arm.some(Boolean)) {
			faces.push(face);
			continue;
		}
		const above = face.corners.map(v => distance(v) > 0);
		if (above.every(Boolean) || above.every(value => !value)) {
			// Keep the shoulder side clothed, but continue the bare cuff-side surface
			// across the arm/torso seam so no shirt triangle can sit inside the cuff.
			const material = arm.every(Boolean) ? side(face.corners[0]) : above.every(Boolean) ? input.shirt : input.skin;
			faces.push({ corners: face.corners, material });
			continue;
		}
		// Rotate so the corner alone on its side comes first, keeping the winding.
		const lone = above.findIndex(value => above.filter(other => other === value).length === 1);
		const a = face.corners[lone], b = face.corners[(lone + 1) % 3], c = face.corners[(lone + 2) % 3];
		const ab = crossing(a, b), ca = crossing(c, a);
		faces.push({ corners: [a, ab, ca], material: side(a) });
		faces.push({ corners: [ab, b, c], material: side(b) });
		faces.push({ corners: [ab, c, ca], material: side(b) });
		if (arm.every(Boolean)) segments.push([ab, ca]);
	}
	// A triangle beside a split edge that was not cut itself (where the arm meets the torso,
	// or across a texture seam) must be split at the same point, or the surface would crack there.
	const conform = (face: Face): Face[] => {
		for (let k = 0; k < 3; k++) {
			const a = face.corners[k], b = face.corners[(k + 1) % 3], c = face.corners[(k + 2) % 3];
			const middle = splitVertex(a, b);
			if (middle === undefined) continue;
			return [
				...conform({ corners: [a, middle, c], material: face.material }),
				...conform({ corners: [middle, b, c], material: face.material }),
			];
		}
		return [face];
	};
	return { positions, uvs, faces: faces.flatMap(conform), hem: longestLoop(segments, positions) };
}

/**
 * Chains hem segments into loops and returns the longest, in order. The mesh repeats
 * vertices along its texture seams, so hem points are matched by position: otherwise
 * the loop would break into arcs at every seam.
 */
function longestLoop(rawSegments: [number, number][], positions: number[]): number[] {
	const canonical = new Map<string, number>();
	const node = (v: number) => {
		const key = [0, 1, 2].map(axis => Math.round(positions[v * 3 + axis] * 1e5)).join(",");
		const existing = canonical.get(key);
		if (existing !== undefined) return existing;
		canonical.set(key, v);
		return v;
	};
	const segments = rawSegments.map(([a, b]) => [node(a), node(b)] as [number, number]).filter(([a, b]) => a !== b);
	const links = new Map<number, number[]>();
	for (const [a, b] of segments) {
		links.set(a, [...(links.get(a) ?? []), b]);
		links.set(b, [...(links.get(b) ?? []), a]);
	}
	const visited = new Set<number>();
	let best: number[] = [];
	for (const start of links.keys()) {
		if (visited.has(start)) continue;
		const loop = [start];
		visited.add(start);
		let previous = -1, current = start;
		for (;;) {
			const next = (links.get(current) ?? []).find(v => v !== previous && !visited.has(v));
			if (next === undefined) break;
			loop.push(next);
			visited.add(next);
			previous = current;
			current = next;
		}
		if (loop.length > best.length) best = loop;
	}
	return best;
}

// Optional integration check against a running Vite server and an isolated Chrome
// launched with --remote-debugging-port=9224 (override with INSTRUMENT_BROWSER_URL /
// INSTRUMENT_APP_URL). Covers the object and patient interactions: split preparation
// questions with case answers, neutral unguided controls, the palpatory estimate,
// fingertip holds, proximity highlight and patient reactions.
import assert from "node:assert/strict";

const browserUrl = process.env.INSTRUMENT_BROWSER_URL ?? "http://127.0.0.1:9224";
const appUrl = process.env.INSTRUMENT_APP_URL ?? "http://127.0.0.1:3000";
const pages = await (await fetch(`${browserUrl}/json/list`)).json();
const page = pages.find(page => page.type === "page");
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(resolve => socket.addEventListener("open", resolve, { once: true }));
let sequence = 0;
const pending = new Map();
const errors = [];
socket.addEventListener("message", event => {
	const message = JSON.parse(event.data);
	if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails);
	const request = pending.get(message.id);
	if (!request) return;
	pending.delete(message.id);
	if (message.error) request.reject(new Error(JSON.stringify(message.error)));
	else request.resolve(message.result);
});
function send(method, params = {}) {
	return new Promise((resolve, reject) => {
		const id = ++sequence;
		pending.set(id, { resolve, reject });
		socket.send(JSON.stringify({ id, method, params }));
	});
}
async function evaluate(expression) {
	const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
	if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
	return result.result.value;
}
async function waitFor(expression, limit = 60000) {
	const deadline = Date.now() + limit;
	while (Date.now() < deadline) {
		if (await evaluate(expression)) return;
		await new Promise(resolve => setTimeout(resolve, 200));
	}
	throw new Error(`Timed out: ${expression}`);
}
const run = fn => evaluate(`(${fn.toString()})()`);
const action = () => evaluate("testApp.getCurrentSimulationAction()?.type");

// Privileged walk to an action: spoken topics complete directly, the palpatory
// estimate pumps to just above the systolic, and readings wait for deflation.
const walkTo = type => evaluate(`(() => {
	const manager = testApp.getInteractionManager();
	for (let guard = 0; guard < 200; guard++) {
		const snapshot = testApp.getSimulationSnapshot();
		const current = testApp.getCurrentSimulationAction()?.type;
		if (current === ${JSON.stringify(type)}) return true;
		const step = snapshot.currentStepId;
		if (["identify-patient", "check-readiness", "explain-and-rest", "inform-patient"].includes(step) && testApp.getGuidanceMode() === "tutorial") {
			testApp.completeSpokenDialogue(step);
			continue;
		}
		if (current === "pulse-disappeared" && snapshot.instruments.cuffPressure < snapshot.config.pressure.systolic) {
			if (!manager._dispatchInflationIncrement()) throw new Error("pump failed");
			continue;
		}
		if (current === "estimation-wait-finished") testApp.advanceSimulatedTime(30000);
		if (!manager.executeActiveActionFromScene()) throw new Error("walk failed at " + current);
	}
	return false;
})()`);

try {
	await send("Runtime.enable");
	await send("Page.enable");
	await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 700, deviceScaleFactor: 1, mobile: false });
	await send("Page.navigate", { url: appUrl });
	await waitFor("!!document.querySelector('#start-button')");
	await run(async () => {
		window.testApp = (await import(document.querySelector('script[src*="/src/main.ts"]').src)).app;
		const { classifyGrip } = await import("/src/interaction/gripGesture.ts");
		window.openHand = classifyGrip(Array(4).fill(0.11), 0.08);
	});
	// Bruno had a coffee 10 minutes ago; start without guidance.
	await evaluate("document.querySelector('#patient-select').value = 'bruno-large-cuff'");
	await evaluate("document.querySelector('#mode-select').value = 'evaluation'");
	await evaluate("document.querySelector('#start-button').click()");
	await waitFor("testApp.getSimulationSnapshot() !== null && !testApp._loading");
	await run(() => { testApp._scene.activeCamera.position.set(3, 1.6, 3); });

	// --- 7/8: the dialogue panel asks the three preparation questions separately.
	assert.deepEqual(await run(() => {
		const scene = testApp._scene, manager = testApp.getInteractionManager();
		const topics = scene.meshes.filter(mesh => mesh.name.startsWith("xr-dialogue-topic-"));
		const closedEnabled = topics.some(mesh => mesh.isEnabled());
		manager.openDialogueModal();
		const enabled = topics.filter(mesh => mesh.isEnabled()).map(mesh => mesh.metadata.topicId);
		const htmlTopics = [...document.querySelectorAll(".dialogue-topic-button")].map(button => button.dataset.topic);
		const touch = id => manager.handleMeshInteraction(scene.getMeshByName(`xr-dialogue-topic-${id}`));
		touch("readiness-intake");
		const answer = manager._lastDialogueText;
		const afterOne = testApp.getSimulationSnapshot().steps["check-readiness"].status;
		touch("readiness-bladder");touch("readiness-exercise");
		const before = testApp.getSimulationTime?.() ?? testApp.getSimulatedTime();
		touch("explain-and-rest");
		const waited = testApp.getSimulatedTime() - before;
		manager.handleMeshInteraction(scene.getMeshByName("xr-dialogue-close-target"));
		return {
			closedEnabled, enabled, htmlTopics, answer, afterOne,
			completed: testApp.getSimulationSnapshot().steps["check-readiness"].status,
			waitedMinutes: Math.round(waited / 60000),
			open: manager._dialogueOpen, stillEnabled: topics.some(mesh => mesh.isEnabled()),
		};
	}), {
		closedEnabled: false,
		enabled: ["identify-patient", "readiness-bladder", "readiness-exercise", "readiness-intake", "explain-and-rest", "inform-patient"],
		htmlTopics: ["identify-patient", "readiness-bladder", "readiness-exercise", "readiness-intake", "explain-and-rest", "inform-patient"],
		answer: "Tomei um café há uns 10 minutos.",
		afterOne: "pending", completed: "completed", waitedMinutes: 20, open: false, stillEnabled: false,
	});

	// --- 5: soak the cotton, then wipe; without guidance, wiping with nothing counts as an error.
	assert.equal(await walkTo("chestpiece-disinfected"), true);
	assert.deepEqual(await run(() => {
		const manager = testApp.getInteractionManager(), scene = testApp._scene;
		const errorsBefore = testApp.getSimulationSnapshot().attempts.filter(attempt => !attempt.accepted).length;
		const dry = manager.handleMeshInteraction(scene.getMeshByName("stethoscope_Object_7"));
		const errorsAfterDry = testApp.getSimulationSnapshot().attempts.filter(attempt => !attempt.accepted).length - errorsBefore;
		manager.handleMeshInteraction(scene.getMeshByName("cotton-dish-body"));
		scene.render();
		const glow = scene.getMeshByName("cotton-ball-0").renderOverlay;
		const wiped = manager.handleMeshInteraction(scene.getMeshByName("stethoscope_Object_7"));
		scene.render();
		return { dry, errorsAfterDry, glow, wiped, flash: scene.getMeshByName("stethoscope_Object_7").renderOverlay };
	}), { dry: false, errorsAfterDry: 1, glow: true, wiped: true, flash: true });

	// --- 2/4/6: palpatory estimate without guidance: neutral controls, early report is an error, the patient complains.
	assert.equal(await walkTo("pulse-disappeared"), true);
	assert.deepEqual(await run(() => {
		const manager = testApp.getInteractionManager();
		const rejected = () => testApp.getSimulationSnapshot().attempts.filter(attempt => !attempt.accepted).length;
		const before = rejected();
		const html = document.querySelector("#step-guidance-hud").innerHTML;
		const neutral = ["hud-neutral-bulb", "hud-neutral-valve", "hud-note-reading"].every(id => html.includes(id)) && !html.includes("hud-confirm-action");
		const board = manager._xrPressureBoardControls.map(control => control.logicalTarget);
		// The board sits beside the measured wrist, and a
		// fingertip presses its buttons: hovering lights one, touching presses it once.
		const scene = testApp._scene;
		const root = scene.getTransformNodeByName("xr-pressure-board-root");
		const rightWrist = scene.getMeshByName("patient-wrist-direito").getAbsolutePosition();
		const boardNearWrist = root.position.subtract(rightWrist).length() < 0.5 && root.position.z < rightWrist.z;
		const button = scene.getMeshByName("xr-pressure-board-control-0");
		const Vector3 = root.position.constructor;
		const center = button.getAbsolutePosition().clone();
		const front = button.getDirection(new Vector3(0, 0, -1)).normalize();
		const poke = distance => manager.handleInstrumentHandFrame({ handId: "poker", wrist: null, palm: center.add(front.scale(distance + 0.1)), indexTip: center.add(front.scale(distance)), indexExtended: true, gesture: openHand, now: performance.now() + 1000 });
		poke(0.05);
		const hovered = manager._xrPressureBoardHover === 0 && button.metadata.logicalTarget === "note-reading";
		poke(0.005);
		const early = testApp.getSimulationSnapshot().attempts.at(-1).accepted;
		poke(0.004);
		const once = rejected() - before === 1;
		poke(0.3);
		manager.handleInstrumentHandLost("poker");
		for (let i = 0; i < 20; i++) manager._useInstrumentControl("instrument-bulb");
		testApp.getInteractionManager().updatePressureDisplay(testApp.getSimulationSnapshot().instruments.cuffPressure);
		const complaint = document.querySelector("#hud-toast")?.textContent ?? "";
		const peak = testApp.getSimulationSnapshot().instruments.cuffPressure;
		const reported = manager._noteReading();
		return { neutral, board, boardNearWrist, hovered, once, early, errors: rejected() - before, peak, complaint: complaint.includes("apertando"), reported, next: testApp.getCurrentSimulationAction().type };
	}), { neutral: true, board: ["note-reading"], boardNearWrist: true, hovered: true, once: true, early: false, errors: 1, peak: 200, complaint: true, reported: true, next: "slow-deflation-performed" });
	assert.deepEqual(await run(() => {
		const manager = testApp.getInteractionManager(), scene = testApp._scene;
		manager._useInstrumentControl("instrument-valve");
		const deflating = testApp.isPressureDeflationActive();
		manager._updatePulseIndicator();
		// The pulse cue sits on the pressure board, next to the gauge, and stays visible while it is absent.
		const onBoard = manager._pulseIndicator.parent === scene.getTransformNodeByName("xr-pressure-board-root") && manager._pulseIndicator.isEnabled();
		const absentAbove = !manager._pulsePalpable;
		// Deflate at 2 mmHg/s to just below Bruno's 158 mmHg.
		testApp.advanceSimulatedTime(22000);
		testApp._simulation.advancePressure(testApp.getSimulatedTime());
		manager._updatePulseIndicator();
		const back = manager._pulsePalpable;
		const recorded = manager._noteReading();
		return { deflating, onBoard, absentAbove, back, recorded, estimate: testApp.getSimulationSnapshot().observations["estimate-systolic:pulse-reappearance-recorded"] };
	}), { deflating: true, onBoard: true, absentAbove: true, back: true, recorded: true, estimate: 156 });

	// --- Tutorial: fingertip holds at the wrist and the cubital fossa.
	await run(() => testApp.resetSession("tutorial"));
	await run(() => { testApp._scene.activeCamera.position.set(3, 1.6, 3); testApp.getInteractionManager()._dialogueAudio.getClip = () => undefined; });
	assert.equal(await walkTo("radial-pulse-palpated"), true);
	const hold = (site, ms) => evaluate(`(() => {
		const manager = testApp.getInteractionManager();
		const arm = testApp.getSimulationSnapshot().config.arm;
		const point = ${JSON.stringify(site)} === "wrist" ? testApp._scene.getMeshByName("patient-wrist-" + arm).getAbsolutePosition().clone() : manager._cubitalFossa().clone();
		window.fakeNow = (window.fakeNow ?? performance.now()) + 1;
		let ringSeen = false;
		for (let t = 0; t <= ${ms}; t += 50) {
			window.fakeNow += 50;
			manager.handleInstrumentHandFrame({ handId: "right", wrist: null, palm: point.add(new point.constructor(0, 0.12, 0)), indexTip: point, indexExtended: true, gesture: openHand, now: window.fakeNow });
			ringSeen ||= manager._touchRing.isEnabled();
		}
		return { ringSeen, action: testApp.getCurrentSimulationAction()?.type, toast: document.querySelector("#hud-toast")?.textContent ?? "" };
	})()`);
	const leave = () => evaluate(`(() => {
		const manager = testApp.getInteractionManager();
		window.fakeNow += 50;
		const far = testApp._scene.activeCamera.position.clone();
		manager.handleInstrumentHandFrame({ handId: "right", wrist: null, palm: far, indexTip: far, indexExtended: true, gesture: openHand, now: window.fakeNow });
		return !manager._touchRing.isEnabled();
	})()`);
	const short = await hold("wrist", 500);
	assert.equal(short.action, "radial-pulse-palpated", "a brief touch does not palpate");
	await leave();
	const palpated = await hold("wrist", 1100);
	assert.equal(palpated.ringSeen, true);
	assert.equal(palpated.action, "pulse-disappeared");
	assert.match(palpated.toast, /Pulso radial palpável/);
	assert.equal(await leave(), true);

	// The guided estimate offers the specific confirmation and the live pulse state.
	assert.deepEqual(await run(() => {
		const html = document.querySelector("#step-guidance-hud").innerHTML;
		return { confirm: html.includes("Pulso desapareceu"), state: document.querySelector("#hud-pulse-state")?.textContent };
	}), { confirm: true, state: "palpável" });

	await run(() => testApp.resetSession("tutorial"));
	await run(() => { testApp._scene.activeCamera.position.set(3, 1.6, 3); });
	assert.equal(await walkTo("radial-pulse-palpated"), true);
	assert.deepEqual(await run(() => {
		const manager = testApp.getInteractionManager(), scene = testApp._scene;
		testApp.moveToStation("direito");
		manager._updatePulseIndicator();
		const wrist = scene.getMeshByName("patient-wrist-direito");
		const marked = manager._pulseIndicator.isEnabled() && !manager._pulseIndicator.parent
			&& manager._pulseIndicator.position.subtract(wrist.getAbsolutePosition()).length() < 0.03;
		const zero = testApp.getSimulationSnapshot().instruments.cuffPressure;
		const clicked = manager.handleMeshInteraction(wrist);
		manager._updatePulseIndicator();
		const palpable = manager._pulsePalpable;
		for (let i = 0; i < 30 && manager._pulsePalpable; i++) {
			document.querySelector("#hud-inflate-button").click();
			manager._updatePulseIndicator();
		}
		const absent = !manager._pulsePalpable && manager._pulseIndicator.isEnabled();
		const valve = scene.getMeshByName("instrument-valve");
		manager.handleMeshInteraction(valve);
		const slowlyDeflating = testApp.isPressureDeflationActive();
		const engine = scene.getEngine();
		const getDeltaTime = engine.getDeltaTime;
		const renderTurn = () => {
			engine.getDeltaTime = () => 250;
			try { scene.render(); } finally { engine.getDeltaTime = getDeltaTime; }
		};
		renderTurn();
		const openAngle = valve.rotation.y;
		manager.handleMeshInteraction(valve);
		renderTurn();
		const turnedBothWays = openAngle < -0.8 && Math.abs(valve.rotation.y) < 0.05;
		manager.handleMeshInteraction(valve);
		const pressure = testApp.getSimulationSnapshot().config.pressure.systolic - 1;
		testApp.advanceSimulatedTime((testApp.getSimulationSnapshot().instruments.cuffPressure - pressure) * 500);
		testApp._simulation.advancePressure(testApp.getSimulatedTime());
		manager._updatePulseIndicator();
		const returned = manager._pulsePalpable;
		document.querySelector("#hud-deflation-control").click();
		document.querySelector("#hud-confirm-action").click();
		const recorded = testApp.getSimulationSnapshot().observations["estimate-systolic:pulse-reappearance-recorded"];
		const valveCenter = valve.getBoundingInfo().boundingBox.centerWorld;
		const arrowTarget = manager._targetLerpPosition;
		const pointsToValve = manager._arrowRoot.isEnabled()
			&& Math.hypot(arrowTarget.x - valveCenter.x, arrowTarget.z - valveCenter.z) < 0.005
			&& arrowTarget.y > valveCenter.y;
		manager.handleMeshInteraction(valve);
		const emptied = testApp.getSimulationSnapshot().instruments.cuffPressure === 0
			&& testApp.getCurrentSimulationAction().type === "estimation-wait-finished"
			&& manager._xrPressureBoardRoot.isEnabled();
		return { marked, zero, clicked, palpable, absent, slowlyDeflating, turnedBothWays, returned, pointsToValve, emptied, recordedEstimate: Math.abs(recorded - pressure) <= 1 };
	}), { marked: true, zero: 0, clicked: true, palpable: true, absent: true, slowlyDeflating: true, turnedBothWays: true, returned: true, pointsToValve: true, emptied: true, recordedEstimate: true });

	assert.equal(await walkTo("cubital-artery-palpated"), true);
	assert.equal((await hold("fossa", 1100)).action, "chestpiece-placed");
	assert.equal((await hold("fossa", 1100)).action, "chestpiece-placed", "the same touch must be lifted before it counts again");
	await leave();
	assert.equal((await hold("fossa", 1100)).action, "rapid-inflation-increment");

	// --- 9: a hand near any interactable highlights it, the next step or not.
	assert.deepEqual(await run(() => {
		const manager = testApp.getInteractionManager(), scene = testApp._scene;
		const bottle = scene.getMeshByName("alcohol-bottle-body");
		const center = bottle.getBoundingInfo().boundingBox.centerWorld.clone();
		manager.handleInstrumentHandFrame({ handId: "left", wrist: null, palm: center, indexTip: center, indexExtended: false, gesture: openHand, now: (window.fakeNow += 50) });
		manager._updateProximityHighlight();manager._refreshOverlays();
		const near = bottle.renderOverlay;
		manager.handleInstrumentHandLost("left");
		manager.handleInstrumentHandLost("right");
		manager._updateProximityHighlight();manager._refreshOverlays();
		return { near, after: bottle.renderOverlay };
	}), { near: true, after: false });

	// --- 6: the patient breathes and turns the head toward a nearby learner.
	// Place the learner in the mannequin's own space (+Z up, -Y forward), in front and to one side.
	// Headless software rendering runs at a few frames per second, so step the
	// reactions with explicit timestamps (2 s at 20 updates per second) instead.
	const lookFrom = side => evaluate(`(() => {
		const scene = testApp._scene;
		const body = scene.meshes.find(mesh => mesh.metadata?.patientBody);
		const Vector3 = scene.activeCamera.position.constructor;
		const learner = Vector3.TransformCoordinates(new Vector3(${side} * 0.6, -1.0, 1.1), body.getWorldMatrix());
		scene.activeCamera.position.copyFrom(learner);
		const reactions = testApp.getInteractionManager()._patientReactions;
		window.reactionNow = Math.max(window.reactionNow ?? 0, performance.now()) + 1000;
		for (let step = 0; step < 40; step++) reactions.update(learner, window.reactionNow += 50);
		const manager = body.morphTargetManager;
		const shirt = body.material.subMaterials.some(material => material.name === "clothing-shirt-material");
		return { targets: manager?.numTargets, shirt, breath: manager.getTarget(0).influence, left: manager.getTarget(1).influence, right: manager.getTarget(2).influence };
	})()`);
	const first = await lookFrom(1);
	const second = await lookFrom(-1);
	assert.equal(first.targets, 3);
	assert.equal(first.shirt, true);
	assert.notEqual(first.breath, second.breath, "breathing moves");
	const turn = side => side.left - side.right;
	assert.ok(Math.abs(turn(first)) > 0.6 && Math.abs(turn(second)) > 0.6 && Math.sign(turn(first)) !== Math.sign(turn(second)),
		`the head follows the learner to either side: ${JSON.stringify({ first, second })}`);

	// --- Reset leaves no morph targets, overlays or touch feedback behind.
	assert.deepEqual(await run(() => {
		const body = testApp._scene.meshes.find(mesh => mesh.metadata?.patientBody);
		testApp.resetSession("evaluation");
		const next = testApp.getInteractionManager();
		return {
			morph: body.morphTargetManager?.numTargets,
			rings: testApp._scene.meshes.filter(mesh => mesh.name === "touch-hold-ring").length,
			pulses: testApp._scene.meshes.filter(mesh => mesh.name === "radial-pulse-indicator").length,
			cotton: next._cottonReady,
		};
	}), { morph: 3, rings: 1, pulses: 1, cotton: false });

	assert.deepEqual(errors, [], "no page exceptions");
	console.log("Interaction checks passed: split readiness questions with case answers and extended rest, cotton then chestpiece, neutral unguided controls, palpatory estimate with complaint and pulse cue, fingertip holds, proximity highlight, breathing and head turn, reset.");
} finally {
	socket.close();
}

// Optional integration check against a running Vite server and an isolated Chrome
// launched with --remote-debugging-port=9224 (override with INSTRUMENT_BROWSER_URL /
// INSTRUMENT_APP_URL). Covers the alcohol and cotton props and the
// stethoscope chestpiece on the cubital fossa.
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

try {
	await send("Runtime.enable");
	await send("Page.enable");
	await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 700, deviceScaleFactor: 1, mobile: false });
	await send("Page.navigate", { url: appUrl });
	await waitFor("!!document.querySelector('#start-button')");
	await run(async () => { window.testApp = (await import(document.querySelector('script[src*="/src/main.ts"]').src)).app; });
	await evaluate("document.querySelector('#patient-select').value = 'ana-standard'; document.querySelector('#start-button').click()");
	await waitFor("testApp.getSimulationSnapshot() !== null && !testApp._loading");
	// Keep the learner away from the patient so the spoken conversation never starts by itself.
	await run(() => {
		testApp._scene.activeCamera.position.set(3, 1.6, 3);
		testApp.getInteractionManager()._dialogueAudio.getClip = () => undefined;
	});

	// --- Props exist, alcohol/cotton are the disinfection target, the tape is absent.
	assert.deepEqual(await run(() => {
		const scene = testApp._scene;
		const alcohol = scene.getMeshByName("alcohol-bottle-body");
		const cotton = scene.getMeshByName("cotton-dish-body");
		const tape = scene.getMeshByName("measuring-tape-coil");
		const tray = scene.getMeshByName("tray").getBoundingInfo().boundingBox;
		const inside = mesh => {
			mesh.computeWorldMatrix(true);
			const center = mesh.getBoundingInfo().boundingBox.centerWorld;
			return center.x > tray.minimumWorld.x && center.x < tray.maximumWorld.x && center.z > tray.minimumWorld.z && center.z < tray.maximumWorld.z;
		};
		return {
			alcohol: alcohol.metadata.logicalTarget, cotton: cotton.metadata.logicalTarget,
			alcoholPickable: alcohol.isPickable, cottonPickable: cotton.isPickable, tapePresent: Boolean(tape),
			alcoholOnTray: inside(alcohol), cottonOnTray: inside(cotton),
			labels: ["alcohol-bottle-label", "cotton-dish-label"].every(name => !!scene.getMeshByName(name)),
		};
	}), { alcohol: "disinfection-supplies", cotton: "disinfection-supplies", alcoholPickable: true, cottonPickable: true, tapePresent: false, alcoholOnTray: true, cottonOnTray: true, labels: true });

	// --- Item 2 in two parts: soak the cotton, then wipe the chestpiece and the earpieces in order.
	const state = () => evaluate("testApp.getSimulationSnapshot().currentStepId + ':' + testApp.getCurrentSimulationAction().type");
	const touch = name => evaluate(`testApp.getInteractionManager().handleMeshInteraction(testApp._scene.getMeshByName("${name}"))`);
	assert.equal(await state(), "initial-hand-hygiene:hand-hygiene-performed");
	assert.equal(await touch("alcohol-bottle-body"), false, "the alcohol is not the first step");
	assert.equal(await state(), "initial-hand-hygiene:hand-hygiene-performed");
	assert.equal(await evaluate("testApp.getInteractionManager().executeActiveActionFromScene()"), true);
	assert.equal(await state(), "disinfect-stethoscope:chestpiece-disinfected");
	assert.equal(await touch("stethoscope_Object_7"), false, "wiping needs the soaked cotton first");
	assert.equal(await touch("alcohol-bottle-body"), true);
	assert.equal(await evaluate("testApp.getInteractionManager()._cottonReady"), true);
	assert.equal(await state(), "disinfect-stethoscope:chestpiece-disinfected", "taking the cotton is not the disinfection itself");
	assert.equal(await touch("stethoscope_Object_9"), false, "the earpieces come after the chestpiece");
	assert.equal(await touch("stethoscope_Object_7"), true);
	assert.equal(await state(), "disinfect-stethoscope:earpieces-disinfected");
	assert.equal(await touch("stethoscope_Object_11"), true);
	assert.equal(await state(), "prepare-materials:materials-gathered");
	assert.equal(await evaluate("testApp.getInteractionManager()._cottonReady"), false, "the cotton is used up");
	assert.equal(await evaluate("testApp.getSimulationSnapshot().attempts.filter(attempt => !attempt.accepted).length"), 0, "guided hints are not recorded as errors");

	// --- Walk the procedure up to the chestpiece placement.
	const advance = () => run(() => {
		const manager = testApp.getInteractionManager();
		const snapshot = testApp.getSimulationSnapshot();
		const step = snapshot.currentStepId;
		const type = testApp.getCurrentSimulationAction()?.type;
		if (["identify-patient", "check-readiness", "explain-and-rest", "inform-patient"].includes(step)) return testApp.completeSpokenDialogue(step);
		if (type === "estimation-wait-finished") {
			const button = testApp._scene.getMeshByName("xr-guidance-confirm-action");
			if (!button?.isEnabled(false) || !manager.handleMeshInteraction(button)) throw new Error("Shared interval button failed");
			return true;
		}
		if (type === "pulse-disappeared" && snapshot.instruments.cuffPressure < snapshot.config.pressure.systolic) return manager._dispatchInflationIncrement();
		// Deflation runs at 2 mmHg/s; jump simulated time to the pressure each reading needs.
		const { systolic, diastolic } = snapshot.config.pressure;
		const target = { "first-sound-recorded": systolic, "sound-disappearance-recorded": diastolic, "disappearance-confirmed": 0 }[type];
		const current = testApp._simulation.getCuffPressure();
		if (target !== undefined && current > target) {
			testApp.advanceSimulatedTime((current - target) / 2 * 1000);
			// Apply the jump now, as the render loop would, so the reading is the one on the gauge.
			testApp._simulation.advancePressure(testApp.getSimulatedTime());
		}
		if (type === "regular-beats-confirmed") {
			const chestpiece = testApp._scene.getMeshByName("stethoscope-chestpiece-diaphragm");
			if (!chestpiece?.isPickable || !manager.handleMeshInteraction(chestpiece)) throw new Error("Chestpiece confirmation failed");
			return true;
		}
		if (type === "disappearance-confirmed") {
			manager.updatePressureDisplay(0);
			const button = testApp._scene.getMeshByName("xr-pressure-board-control-0");
			if (button.metadata.logicalTarget !== "confirm-action" || !manager.handleMeshInteraction(button)) {
				throw new Error("Zero-pressure confirmation failed");
			}
			if (!testApp.getSimulationSnapshot().attempts.at(-1).inaccurate) throw new Error("Late confirmation not flagged");
			return true;
		}
		if (type === "measurement-documented") return manager.handleMeshInteraction(testApp._scene.getMeshByName("Clipboard_blinn1_0"));
		return manager.executeActiveActionFromScene();
	});
	for (let guard = 0; guard < 120 && (await evaluate("testApp.getCurrentSimulationAction()?.type")) !== "chestpiece-placed"; guard++) await advance();
	assert.equal(await evaluate("testApp.getCurrentSimulationAction()?.type"), "chestpiece-placed");
	assert.equal(await evaluate(`(() => {
		const manager = testApp.getInteractionManager();
		const anchor = manager._resolveTargetPosition("patient-arm", "chestpiece-placed");
		return manager._arrowRoot.scaling.y === 0.25 && manager._targetLerpPosition.y >= anchor.y + 0.13;
	})()`), true, "the compact chestpiece placement arrow clears the arm");

	assert.equal(await evaluate("testApp.getInteractionManager()._chestpiece.isVisible"), false, "no chestpiece before it is placed");

	assert.equal(await evaluate("testApp.getInteractionManager().executeActiveActionFromScene()"), true);
	const placement = await run(() => {
		const scene = testApp._scene;
		const root = scene.getTransformNodeByName("stethoscope-chestpiece-root");
		const cuff = scene.getMeshByName("fitted-cuff-sleeve");
		const body = scene.meshes.find(mesh => mesh.metadata?.patientBody);
		cuff.computeWorldMatrix(true);
		const cuffCenter = cuff.getAbsolutePosition();
		const down = new root.position.constructor(0, -1, 0);
		const hit = scene.pickWithRay(new (testApp._scene.activeCamera.getForwardRay().constructor)(root.getAbsolutePosition().add(new root.position.constructor(0, 0.05, 0)), down, 0.2), mesh => mesh === body);
		return {
			visible: testApp.getInteractionManager()._chestpiece.isVisible,
			enabled: root.isEnabled(),
			distanceFromCuff: +root.getAbsolutePosition().subtract(cuffCenter).length().toFixed(3),
			heightAboveArm: hit?.pickedPoint ? +(root.getAbsolutePosition().y - hit.pickedPoint.y).toFixed(3) : null,
			tube: !!scene.getMeshByName("stethoscope-chestpiece-tube")?.isEnabled(),
			pickable: scene.getMeshByName("stethoscope-chestpiece-diaphragm").isPickable,
		};
	});
	assert.equal(placement.visible && placement.enabled && placement.tube, true, "chestpiece and tube are shown");
	assert.equal(placement.pickable, false, "chestpiece must not intercept picks");
	assert.ok(placement.distanceFromCuff > 0.08 && placement.distanceFromCuff < 0.16, `chestpiece sits just below the cuff (${placement.distanceFromCuff} m)`);
	assert.ok(placement.heightAboveArm !== null && placement.heightAboveArm >= 0 && placement.heightAboveArm < 0.02, `chestpiece rests on the arm skin (${placement.heightAboveArm} m)`);

	// --- It stays through auscultation and leaves once the air is released.
	for (let guard = 0; guard < 200 && !(await evaluate("testApp.getSimulationSnapshot().completed")); guard++) {
		const action = await evaluate("testApp.getCurrentSimulationAction()?.type");
		const visible = await evaluate("testApp.getInteractionManager()._chestpiece.isVisible");
		if (["rapid-inflation-increment", "inflation-stopped", "deflation-started", "first-sound-recorded", "regular-beats-confirmed", "sound-disappearance-recorded", "disappearance-confirmed", "remaining-air-released"].includes(action)) {
			assert.equal(visible, true, `chestpiece stays during ${action}`);
		}
		await advance();
	}
	assert.equal(await evaluate("testApp.getSimulationSnapshot().completed"), true);
	assert.ok(await run(() => {
		const scene = testApp._scene;
		const camera = scene.activeCamera;
		const towardDebrief = scene.getTransformNodeByName("xr-guidance-slate-root").getAbsolutePosition().subtract(camera.position).normalize();
		return towardDebrief.constructor.Dot(towardDebrief, camera.getForwardRay().direction) > 0.99;
	}), "accepting the clipboard entry turns the desktop camera toward the debrief");

	assert.equal(await evaluate("testApp.getInteractionManager()._arrowRoot.isEnabled()"), false, "the final arrow clears when the record is accepted");
	assert.equal(await evaluate("testApp.getInteractionManager()._chestpiece.isVisible"), false, "chestpiece leaves after auscultation");
	// Once the cuff is off, everything used with it is put away, so nothing is left on the stand.
	const cuffEquipment = `["fitted-cuff-sleeve"].map(name => testApp._scene.getMeshByName(name)?.isEnabled())
		.concat(["sphygmo-root", "measurement-stand", "xr-pressure-board-root"].map(name => testApp._scene.getTransformNodeByName(name)?.isEnabled()))`;
	assert.deepEqual(await evaluate(cuffEquipment), [false, false, false, false], "cuff, gauge, stand and pressure board are put away");

	// --- A reset removes the visual completely and restores the props.
	await run(() => testApp.resetSession("tutorial"));
	assert.equal(await evaluate('!testApp._scene.getTransformNodeByName("stethoscope-chestpiece-root") && !testApp._scene.getMeshByName("stethoscope-chestpiece-tube")'), true);
	assert.equal(await evaluate('!!testApp._scene.getMeshByName("alcohol-bottle-body") && !!testApp._scene.getMeshByName("cotton-dish-body")'), true);
	assert.equal(await evaluate("testApp.getSimulationSnapshot().currentStepId"), "initial-hand-hygiene");
	assert.deepEqual(await evaluate(`["fitted-cuff-sleeve"].map(name => testApp._scene.getMeshByName(name)?.isEnabled())
		.concat(["sphygmo-root", "measurement-stand"].map(name => testApp._scene.getTransformNodeByName(name)?.isEnabled()))`), [true, true, true], "a reset brings the cuff equipment back");

	assert.deepEqual(errors, [], "no page exceptions");
	console.log("Supply props check passed: alcohol/cotton as disinfection target, the tape is absent, chestpiece on the cubital fossa during auscultation, cuff equipment put away after removal, removal and reset, no page exceptions.");
} finally {
	socket.close();
}

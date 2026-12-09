import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

// Compile only the framework-free engine; no browser, XR runtime, or new dependencies.
const output = mkdtempSync(join(tmpdir(), "bp-simulation-"));
after(() => rmSync(output, { recursive: true, force: true }));
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--ignoreConfig", "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "bundler", "--strict", "--skipLibCheck", "--outDir", output, "src/simulation/mockRunner.ts", "src/simulation/debrief.ts"], { stdio: "inherit" });
writeFileSync(join(output, "package.json"), '{"type":"module"}');
const load = (file) => import(pathToFileURL(join(output, file)).href);
const { SimulationController } = await load("SimulationController.js");
const { defaultConfig, auscultatoryScenario } = await load("auscultatoryScenario.js");
const { eligibleCuffs, cuffs, clinicalParameters, pdfSource, supportingContent } = await load("clinicalParameters.js");
const { MockClock, nextMockEvent, runMockScenario } = await load("mockRunner.js");
const { patientCases } = await load("patientCases.js");
const { buildDebrief } = await load("debrief.js");

test("condition types reject missing expectations, unused expectations and unknown rules", () => {
	execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--ignoreConfig", "--target", "ES2022", "--module", "ESNext", "--moduleResolution", "bundler", "--strict", "--skipLibCheck", "--noEmit", "tests/actionConditions.typecheck.ts"], { stdio: "inherit" });
});

function setup(config = defaultConfig, decoupledFlow = false) {
	const clock = new MockClock();
	return { clock, controller: new SimulationController(config, clock.now, decoupledFlow) };
}
function until(context, type) {
	for (let count = 0; context.controller.getCurrentAction()?.type !== type; count++) {
		assert.ok(count < 200, `Could not reach ${type}`);
		assert.equal(context.controller.dispatch(nextMockEvent(context.controller, context.clock)).accepted, true);
	}
}

test("all 26 source entries have stable unique IDs, prompts, targets and conditions", () => {
	assert.deepEqual(auscultatoryScenario.map(step => step.checklistNumber), Array.from({ length: 26 }, (_, i) => i + 1));
	assert.equal(new Set(auscultatoryScenario.map(step => step.id)).size, 26);
	for (const step of auscultatoryScenario) {
		assert.ok(step.prompt && step.targets.length && step.completionConditions.length && step.source);
		assert.ok(step.prerequisites.every(id => auscultatoryScenario.some(candidate => candidate.id === id)));
	}
});
test("ordinary path completes only applicable objectives and leaves cuff removed and empty", () => {
	const { session, elapsedMs, timeLabel } = runMockScenario();
	assert.equal(session.completed, true);
	assert.equal(session.steps["persistent-sounds"].status, "skipped");
	assert.ok(session.steps["persistent-sounds"].reason);
	assert.equal(Object.values(session.steps).filter(step => step.status === "completed").length, 25);
	assert.equal(session.instruments.cuffPressure, 0);
	assert.equal(session.instruments.cuffAttached, false);
	assert.equal(elapsedMs, 407000);
	assert.equal(timeLabel, "Tempo simulado");
});
test("persistent sounds branch occurs during deflation and records three values", () => {
	const config = patientCases.find(patient => patient.id === "diego-persistent").config;
	const { session } = runMockScenario(config);
	assert.equal(session.steps["identify-diastolic"].status, "skipped");
	assert.equal(session.steps["confirm-disappearance"].status, "skipped");
	assert.equal(session.steps["persistent-sounds"].status, "completed");
	assert.equal(session.observations["document-measurement:measurement-documented"].zero, 0);
	assert.equal(session.attempts.some(attempt => attempt.event.type === "sound-disappearance-recorded"), false);
});

const caseExpectations = {
	"ana-standard": { cuff: "adult", systolic: 118, diastolic: 66, arm: "direito", zero: undefined },
	"bruno-large-cuff": { cuff: "large-adult", systolic: 158, diastolic: 94, arm: "direito", zero: undefined },
	"clara-small-cuff": { cuff: "small-adult", systolic: 96, diastolic: 58, arm: "direito", zero: undefined },
	"diego-persistent": { cuff: "adult", systolic: 126, diastolic: 72, arm: "direito", zero: 0 },
	"elisa-infant-cuff": { cuff: "infant", systolic: 110, diastolic: 70, arm: "direito", zero: undefined },
};
for (const patientCase of patientCases) {
	test(`${patientCase.id}: completes with its own identity, cuff, pressure, arm and branch`, () => {
		const { session } = runMockScenario(patientCase.config);
		const expected = caseExpectations[patientCase.id];
		assert.equal(session.completed, true);
		assert.equal(session.observations["identify-patient:name-confirmed"], patientCase.config.patient.name);
		assert.equal(session.observations["identify-patient:birth-date-confirmed"], patientCase.config.patient.dateOfBirth);
		assert.equal(session.instruments.selectedCuff, expected.cuff);
		const record = session.observations["document-measurement:measurement-documented"];
		for (const field of ["systolic", "diastolic", "arm", "zero"]) assert.equal(record[field], expected[field]);
		assert.equal(session.steps["persistent-sounds"].status, expected.zero === 0 ? "completed" : "skipped");
		assert.equal(session.instruments.cuffPressure, 0);
		assert.equal(session.instruments.cuffAttached, false);
	});
	if (patientCase.id !== "ana-standard") {
		test(`${patientCase.id}: rejects Ana's identity and flags Ana's pressure as outside the tolerance`, () => {
			const context = setup(patientCase.config);
			until(context, "name-confirmed");
			assert.equal(context.controller.dispatch({ type: "name-confirmed", target: "patient", value: "Ana" }).accepted, false);
			until(context, "birth-date-confirmed");
			assert.equal(context.controller.dispatch({ type: "birth-date-confirmed", target: "patient", value: "1980-05-12" }).accepted, false);
			until(context, "first-sound-recorded");
			// Any gauge value is recorded, so the debrief can show it; Ana's 118 is flagged for this patient.
			const recorded = context.controller.dispatch({ type: "first-sound-recorded", target: "gauge", value: 118 });
			assert.equal(recorded.accepted, true);
			assert.equal(recorded.inaccurate, true);
			until(context, "measurement-documented");
			const event = nextMockEvent(context.controller, context.clock);
			assert.equal(context.controller.dispatch({ ...event, value: { ...event.value, systolic: 118, diastolic: 66 } }).accepted, false);
		});
	}
}
test("21 cm patient rejects the formerly overlapping small-adult cuff", () => {
	const context = setup(patientCases.find(patient => patient.id === "elisa-infant-cuff").config);
	until(context, "cuff-selected");
	assert.equal(context.controller.dispatch({ type: "cuff-selected", target: "cuffs", value: "small-adult" }).accepted, false);
	assert.equal(context.controller.dispatch({ type: "cuff-selected", target: "cuffs", value: "infant" }).accepted, true);
});
test("restarting a non-default patient preserves its case configuration", () => {
	const config = patientCases.find(patient => patient.id === "bruno-large-cuff").config;
	const context = setup(config);
	until(context, "measurement-documented");
	context.controller.restart();
	assert.deepEqual(context.controller.getSnapshot().config, config);
	assert.deepEqual(context.controller.getSnapshot().attempts, []);
});
test("unrelated, wrong-target and repeated events cannot bypass prerequisites", () => {
	const { controller } = setup();
	assert.equal(controller.dispatch({ type: "cuff-removed", target: "cuff", value: true }).accepted, false);
	assert.equal(controller.dispatch({ type: "hand-hygiene-performed", target: "cuff", value: true }).accepted, false);
	const hygiene = { type: "hand-hygiene-performed", target: "hygiene-station", value: true };
	assert.equal(controller.dispatch(hygiene).accepted, true);
	assert.equal(controller.dispatch(hygiene).accepted, false);
	assert.equal(controller.getSnapshot().currentStepId, "disinfect-stethoscope");
	assert.equal(controller.getSnapshot().attempts.length, 4);
});
test("all four hygiene occurrences require a new action", () => {
	const { session } = runMockScenario();
	const hygiene = session.attempts.filter(attempt => attempt.event.type === "hand-hygiene-performed");
	assert.equal(hygiene.length, 4);
	assert.equal(new Set(hygiene.map(attempt => attempt.stepId)).size, 4);
});
test("identity and readiness reject incorrect values without losing partial completion", () => {
	const context = setup();
	until(context, "birth-date-confirmed");
	assert.equal(context.controller.dispatch({ type: "birth-date-confirmed", target: "patient", value: "1900-01-01" }).accepted, false);
	assert.equal(context.controller.getSnapshot().steps["identify-patient"].status, "active");
	until(context, "exercise-history-checked");
	assert.equal(context.controller.dispatch({ type: "exercise-history-checked", target: "patient", value: 59 }).accepted, false);
});
test("2026 exercise interval rejects the old threshold and accepts 90 minutes", () => {
	const context = setup();
	until(context, "exercise-history-checked");
	for (const value of [60, 89, 89.99]) {
		assert.equal(context.controller.dispatch({ type: "exercise-history-checked", target: "patient", value }).accepted, false);
	}
	assert.equal(context.controller.dispatch({ type: "exercise-history-checked", target: "patient", value: 90 }).accepted, true);
	until(context, "intake-history-checked");
	assert.equal(context.controller.dispatch({ type: "intake-history-checked", target: "patient", value: 29 }).accepted, false);
	assert.equal(context.controller.dispatch({ type: "intake-history-checked", target: "patient", value: 30 }).accepted, true);
});
test("both chestpiece choices complete the procedure and reject the old boolean event", () => {
	for (const value of ["bell", "diaphragm"]) {
		const context = setup();
		until(context, "cubital-artery-palpated");
		assert.equal(context.controller.dispatch({ type: "chestpiece-placed", target: "patient-arm", value }).accepted, false);
		until(context, "chestpiece-placed");
		assert.equal(context.controller.dispatch({ type: "bell-placed", target: "stethoscope", value: true }).accepted, false);
		for (const invalid of [true, "earpieces", ""]) {
			assert.equal(context.controller.dispatch({ type: "chestpiece-placed", target: "patient-arm", value: invalid }).accepted, false);
		}
		assert.equal(context.controller.dispatch({ type: "chestpiece-placed", target: "patient-arm", value }).accepted, true);
		until(context, "measurement-documented");
		assert.equal(context.controller.dispatch(nextMockEvent(context.controller, context.clock)).accepted, true);
		assert.equal(context.controller.getSnapshot().completed, true);
		assert.equal(context.controller.getSnapshot().observations["place-bell:chestpiece-placed"], value);
	}
});
test("2026 cuff table preserves all seven ranges and bladder dimensions", () => {
	assert.deepEqual(cuffs.map(({ id, min, max, width, length }) => [id, min, max, width, length]), [
		["newborn", 0, 6, 3, 6], ["child", 6, 15, 5, 15], ["infant", 16, 21, 8, 21],
		["small-adult", 22, 26, 10, 24], ["adult", 27, 34, 13, 30],
		["large-adult", 35, 44, 16, 38], ["thigh", 45, 52, 20, 42],
	]);
	for (const [circumference, expected] of [
		[0, []], [5.9, ["newborn"]], [6, ["newborn", "child"]], [6.1, ["child"]],
		[15, ["child"]], [15.5, []], [16, ["infant"]], [21, ["infant"]], [21.5, []],
		[22, ["small-adult"]], [26, ["small-adult"]], [27, ["adult"]], [34, ["adult"]],
		[35, ["large-adult"]], [44, ["large-adult"]], [44.5, []], [45, ["thigh"]],
		[52, ["thigh"]], [52.1, []], [Infinity, []],
	]) assert.deepEqual(eligibleCuffs(circumference), expected, `${circumference} cm`);
	const config = structuredClone(defaultConfig);
	config.patient.armCircumferenceCm = 45;
	assert.equal(runMockScenario(config).session.instruments.selectedCuff, "thigh");
});
test("all source references use the revised PDF and supporting data preserve the new notes", () => {
	assert.equal(pdfSource, "references/checklist_v2.pdf");
	for (const step of auscultatoryScenario) assert.ok(step.source.startsWith(pdfSource));
	for (const parameter of Object.values(clinicalParameters)) assert.ok(parameter.source.startsWith(pdfSource));
	assert.equal(clinicalParameters.betweenMeasurements.minMs, 60000);
	assert.match(supportingContent.firstAssessment, /dois braços/);
	assert.equal(supportingContent.officeClassification.minimumAgeYears, 18);
	assert.equal(supportingContent.officeClassification.rows.at(-1).diastolic, "110");
	assert.match(supportingContent.officeClassification.pendingClarification, /sem sinal/);
});
test("quiet rest cannot finish before five minutes", () => {
	const context = setup();
	until(context, "quiet-rest-finished");
	const event = { type: "quiet-rest-finished", target: "patient", value: true };
	context.clock.advance(299999);
	assert.equal(context.controller.dispatch(event).accepted, false);
	context.clock.advance(1);
	assert.equal(context.controller.dispatch(event).accepted, true);
});
test("post-estimation wait requires one minute without an invented maximum", () => {
	for (const [elapsed, expected] of [[15000, false], [30000, false], [59999, false], [60000, true], [60001, true], [120000, true]]) {
		const context = setup();
		until(context, "estimation-wait-finished");
		context.clock.advance(elapsed);
		assert.equal(context.controller.dispatch({ type: "estimation-wait-finished", target: "cuff", value: true }).accepted, expected);
	}
});
test("cuff policy preserves overlap and does not extrapolate table gaps", () => {
	assert.deepEqual(eligibleCuffs(6), ["newborn", "child"]);
	assert.deepEqual(eligibleCuffs(21), ["infant"]);
	assert.deepEqual(eligibleCuffs(22), ["small-adult"]);
	assert.deepEqual(eligibleCuffs(26.5), []);
	assert.deepEqual(eligibleCuffs(NaN), []);
	const context = setup();
	until(context, "cuff-selected");
	const result = context.controller.dispatch({ type: "cuff-selected", target: "cuffs", value: "child" });
	assert.equal(result.accepted, false);
	assert.match(result.feedback, /Tabela 1/);
	assert.equal(context.controller.getSnapshot().instruments.selectedCuff, null);
});
test("inflation validates increments and deflation rate", () => {
	const context = setup();
	until(context, "rapid-inflation-increment");
	assert.equal(context.controller.dispatch({ type: "rapid-inflation-increment", target: "cuff", value: 140 }).accepted, false);
	assert.equal(context.controller.getSnapshot().instruments.cuffPressure, 0);
	until(context, "deflation-started");
	assert.equal(context.controller.getSnapshot().instruments.cuffPressure, 140);
	assert.equal(context.controller.dispatch({ type: "deflation-started", target: "cuff", value: 3 }).accepted, false);
});
test("phase V records near silence, then confirmation requires a further drop before release", () => {
	const context = setup();
	until(context, "sound-disappearance-recorded");
	const record = { type: "sound-disappearance-recorded", target: "gauge" };
	assert.equal(context.controller.dispatch({ ...record, value: 64 }).accepted, true);
	assert.ok(!context.controller.getSnapshot().attempts.at(-1).inaccurate);
	assert.equal(context.controller.dispatch({ type: "remaining-air-released", target: "cuff", value: 0 }).accepted, false);
	assert.equal(context.controller.dispatch({ type: "disappearance-confirmed", target: "stethoscope", value: 45 }).accepted, false);
	assert.equal(context.controller.dispatch({ type: "disappearance-confirmed", target: "stethoscope", value: 44 }).accepted, true);
});

test("at zero a missed confirmation window can be completed with a debrief penalty", () => {
	const context = setup();
	until(context, "disappearance-confirmed");
	const { controller, clock } = context;
	const event = { type: "disappearance-confirmed", target: "stethoscope", value: 0 };
	assert.equal(controller.dispatch(event).accepted, false);
	clock.advance(controller.getCuffPressure() / clinicalParameters.deflation.mmHgPerSecond * 1000 + 1000);
	assert.equal(controller.dispatch(event).inaccurate, true);
	assert.equal(controller.getCurrentAction().type, "remaining-air-released");
});

for (const lateReading of [62, 0]) {
	test(`a late diastolic of ${lateReading} mmHg is saved and lowers both scores`, () => {
		const context = setup();
		const { controller, clock } = context;
		until(context, "sound-disappearance-recorded");
		clock.advance((controller.getCuffPressure() - lateReading) / clinicalParameters.deflation.mmHgPerSecond * 1000);
		controller.advancePressure(clock.now());
		const value = Math.round(controller.getCuffPressure() / 2) * 2;
		assert.equal(value, lateReading);
		const result = controller.dispatch({ type: "sound-disappearance-recorded", target: "gauge", value });
		assert.deepEqual([result.accepted, result.inaccurate], [true, true]);

		const report = buildDebrief(finish(context));
		const onTime = buildDebrief(finish(setup()));
		assert.equal(report.readings.recordedDiastolic, lateReading);
		assert.equal(report.readings.diastolicAccurate, false);
		assert.deepEqual(report.stepsWithErrors.map(step => [step.stepId, step.errors]), [["identify-diastolic", 1]]);
		assert.ok(report.physicalScore < onTime.physicalScore);
		assert.ok(report.totalScore < onTime.totalScore);
	});
}
test("final documentation is mandatory and exact readings and metadata are validated", () => {
	const context = setup();
	until(context, "measurement-documented");
	assert.equal(context.controller.getSnapshot().completed, false);
	const event = nextMockEvent(context.controller, context.clock);
	for (const change of [{ systolic: 120 }, { professional: "" }, { performed: false }, { arm: "esquerdo" }, { dateTime: "invalid" }, { position: "deitado" }]) {
		assert.equal(context.controller.dispatch({ ...event, value: { ...event.value, ...change } }).accepted, false);
	}
	assert.equal(context.controller.dispatch(event).accepted, true);
	assert.equal(context.controller.getSnapshot().completed, true);
	assert.equal(context.controller.dispatch(event).accepted, false);
});
test("persistent branch rejects missing zero", () => {
	const context = setup({ ...defaultConfig, persistentSounds: true });
	until(context, "three-values-recorded");
	const event = nextMockEvent(context.controller, context.clock);
	delete event.value.zero;
	assert.equal(context.controller.dispatch(event).accepted, false);
});
test("restart resets timers, observations, instruments, attempts and branch decisions", () => {
	const context = setup({ ...defaultConfig, persistentSounds: true });
	const initial = context.controller.getSnapshot();
	until(context, "measurement-documented");
	context.controller.restart();
	assert.deepEqual(context.controller.getSnapshot(), initial);
	until(context, "quiet-rest-finished");
	context.controller.restart();
	assert.deepEqual(context.controller.getSnapshot(), initial);
});
test("snapshot and input mutation cannot alter session state", () => {
	const config = structuredClone(defaultConfig);
	const { controller } = setup(config);
	config.patient.name = "Changed";
	const snapshot = controller.getSnapshot();
	snapshot.steps["initial-hand-hygiene"].status = "completed";
	assert.equal(controller.getSnapshot().steps["initial-hand-hygiene"].status, "active");
	assert.equal(controller.getSnapshot().config.patient.name, defaultConfig.patient.name);
});

function finish(context) {
	for (let count = 0; !context.controller.getSnapshot().completed; count++) {
		assert.ok(count < 200, "Could not finish the scenario");
		assert.equal(context.controller.dispatch(nextMockEvent(context.controller, context.clock)).accepted, true);
	}
	return context.controller.getSnapshot();
}
test("debrief gives full procedure credit and reports the readings when no attempt was rejected", () => {
	const report = buildDebrief(finish(setup()));
	assert.equal(report.physicalScore, 100);
	assert.equal(report.flawlessStepCount, report.physicalStepCount);
	assert.ok(report.physicalStepCount > 0);
	assert.deepEqual(report.stepsWithErrors, []);
	assert.equal(report.readings.recordedSystolic, defaultConfig.pressure.systolic);
	assert.equal(report.readings.recordedDiastolic, defaultConfig.pressure.diastolic);
	assert.equal(report.readings.referenceSystolic, defaultConfig.pressure.systolic);
});
test("debrief deducts rejected attempts from the step where they happened", () => {
	const context = setup();
	until(context, "pulse-reappearance-recorded");
	assert.equal(context.controller.dispatch({ type: "pulse-reappearance-recorded", target: "gauge", value: 999 }).accepted, false);
	const report = buildDebrief(finish(context));
	assert.deepEqual(report.stepsWithErrors.map(step => [step.stepId, step.checklistNumber, step.errors]), [["estimate-systolic", 14, 1]]);
	assert.ok(report.stepsWithErrors[0].lastFeedback.length > 0);
	assert.ok(report.physicalScore < 100);
	assert.equal(report.flawlessStepCount, report.physicalStepCount - 1);
});
test("repeated errors keep lowering the procedure score instead of capping at one step", () => {
	const elisa = patientCases.find(patient => patient.id === "elisa-infant-cuff").config;
	const context = setup(elisa);
	for (const topic of ["identify-patient", "check-readiness", "explain-and-rest"]) {
		assert.equal(context.controller.dispatchLateralDialogue(topic).accepted, true);
	}
	until(context, "first-sound-recorded");
	assert.equal(context.controller.dispatch({ type: "first-sound-recorded", target: "gauge", value: 126 }).inaccurate, true);
	until(context, "sound-disappearance-recorded");
	assert.equal(context.controller.dispatch({ type: "sound-disappearance-recorded", target: "gauge", value: 108 }).inaccurate, true);
	until(context, "disappearance-confirmed");
	for (let i = 0; i < 16; i++) {
		assert.equal(context.controller.dispatch({ type: "disappearance-confirmed", target: "stethoscope", value: 300 }).accepted, false);
	}
	finish(context);
	assert.equal(context.controller.dispatchLateralDialogue("inform-patient").accepted, true);
	const report = buildDebrief(context.controller.getSnapshot());
	assert.equal(report.physicalStepCount, 17);
	assert.equal(report.stepsWithErrors.find(step => step.stepId === "confirm-disappearance").errors, 16);
	assert.equal(report.readings.recordedSystolic, 126);
	assert.equal(report.readings.recordedDiastolic, 108);
	assert.equal(report.physicalScore, 47);
	// Systolic 16 mmHg off (12 beyond tolerance: 40 points), diastolic 38 off (0 points),
	// estimate accurate (100): measurement 20 + 16 + 0 = 36.
	assert.equal(report.measurementScore, 36);
	assert.equal(report.totalScore, Math.round(47 * 0.35 + 36 * 0.35 + report.communicationScore * 0.3));
	assert.equal(report.totalScore, 59);
});
test("debrief scores communication from omission and timing", () => {
	const omitted = buildDebrief(finish(setup()));
	assert.equal(omitted.communicationScore, 0);
	assert.equal(omitted.measurementScore, 100);
	assert.equal(omitted.totalScore, Math.round(omitted.physicalScore * 0.35 + 100 * 0.35));

	const controller = new SimulationController(defaultConfig, new MockClock().now, true);
	controller.dispatchLateralDialogue("identify-patient");
	controller.dispatchLateralDialogue("check-readiness");
	controller.dispatchLateralDialogue("explain-and-rest");
	controller.dispatchLateralDialogue("inform-patient");
	const report = buildDebrief(controller.getSnapshot());
	// Results were communicated before auscultation, so only that topic is mistimed.
	assert.deepEqual(report.communication.map(record => record.timing), ["ideal", "ideal", "ideal", "early"]);
	assert.equal(report.communicationScore, 90);
});

// The room uses decoupledFlow=true: conversation is optional and setup is supplied.
for (const patientCase of patientCases) {
	test(`${patientCase.id}: room workflow completes without blocking on omitted conversation`, () => {
		const context = setup(patientCase.config, true);
		until(context, "eye-level-aligned");
		const prepared = context.controller.getSnapshot();
		for (const id of ["measure-arm-and-select-cuff", "position-patient", "align-cuff", "fit-cuff"]) {
			assert.equal(prepared.steps[id].status, "completed", id);
			assert.equal(prepared.attempts.some(attempt => attempt.stepId === id), false);
		}
		assert.equal(prepared.instruments.cuffAttached, true);
		assert.equal(prepared.instruments.selectedCuff, caseExpectations[patientCase.id].cuff);
		const session = finish(context);
		assert.equal(session.completed, true);
		assert.equal(session.currentStepId, null);
		assert.equal(session.instruments.cuffPressure, 0);
		assert.equal(session.instruments.cuffAttached, false);
		assert.equal(session.steps["persistent-sounds"].status, patientCase.config.persistentSounds ? "completed" : "skipped");
		for (const id of ["identify-diastolic", "confirm-disappearance"]) {
			assert.equal(session.steps[id].status, patientCase.config.persistentSounds ? "skipped" : "completed");
		}
		const record = session.observations["document-measurement:measurement-documented"];
		assert.equal(record.systolic, patientCase.config.pressure.systolic);
		assert.equal(record.diastolic, patientCase.config.pressure.diastolic);
		assert.equal(record.zero, patientCase.config.persistentSounds ? 0 : undefined);
		const report = buildDebrief(session);
		assert.equal(report.physicalScore, 100);
		assert.equal(report.communicationScore, 0);
		assert.equal(report.measurementScore, 100);
		assert.equal(report.totalScore, 70);
		assert.equal(report.communication.length, 4);
		assert.ok(report.communication.every(record => record.status === "omitted"));
	});
}

for (const persistentSounds of [false, true]) {
	test(`room workflow with ideal conversation completes and resets (persistent=${persistentSounds})`, () => {
		const context = setup({ ...defaultConfig, persistentSounds }, true);
		const initial = context.controller.getSnapshot();
		for (const topic of ["identify-patient", "check-readiness", "explain-and-rest"]) {
			const before = context.controller.getCurrentAction();
			assert.equal(context.controller.dispatchLateralDialogue(topic).accepted, true);
			assert.deepEqual(context.controller.getCurrentAction(), before, "Conversation must not advance the physical action");
		}
		until(context, "cuff-removed");
		assert.equal(context.controller.dispatchLateralDialogue("inform-patient").accepted, true);
		const report = buildDebrief(finish(context));
		assert.ok(report.communication.every(record => record.timing === "ideal"));
		assert.equal(report.totalScore, 100);
		context.controller.restart();
		assert.deepEqual(context.controller.getSnapshot(), initial);
		assert.equal(context.controller.isDecoupledFlow(), true);
		assert.equal(finish(context).completed, true);
	});
}

function startDeflation() {
	const context = setup(defaultConfig, true);
	until(context, "deflation-started");
	assert.equal(context.controller.dispatch({ type: "deflation-started", target: "cuff", value: 2 }).accepted, true);
	assert.equal(context.controller.getCuffPressure(), 140);
	return context;
}

test("continuous deflation follows elapsed time across irregular updates and clamps at zero", () => {
	const { controller, clock } = startDeflation();
	assert.equal(controller.isDeflationActive(), true);
	assert.equal(controller.isDeflationPaused(), false);
	assert.equal(controller.advancePressure(), false);
	clock.advance(250);
	assert.equal(controller.advancePressure(), true);
	assert.equal(controller.getCuffPressure(), 139.5);
	clock.advance(1750);
	controller.advancePressure();
	assert.equal(controller.getCuffPressure(), 136);
	clock.advance(68000);
	controller.advancePressure();
	assert.equal(controller.getCuffPressure(), 0);
	clock.advance(60000);
	assert.equal(controller.advancePressure(), false);
	assert.equal(controller.getCuffPressure(), 0);
});

test("deflation pause captures elapsed pressure and resume excludes paused time", () => {
	const { controller, clock } = startDeflation();
	clock.advance(1250);
	assert.equal(controller.toggleDeflationPause(), true);
	assert.equal(controller.getCuffPressure(), 137.5);
	assert.equal(controller.isDeflationPaused(), true);
	clock.advance(30000);
	assert.equal(controller.advancePressure(), false);
	assert.equal(controller.getCuffPressure(), 137.5);
	assert.equal(controller.toggleDeflationPause(), true);
	assert.equal(controller.isDeflationPaused(), false);
	assert.equal(controller.advancePressure(), false);
	clock.advance(2000);
	controller.advancePressure();
	assert.equal(controller.getCuffPressure(), 133.5);
	controller.toggleDeflationPause();
	clock.advance(5000);
	controller.toggleDeflationPause();
	clock.advance(500);
	controller.advancePressure();
	assert.equal(controller.getCuffPressure(), 132.5);
});

test("dispatch updates continuous pressure without a render-loop update", () => {
	const { controller, clock } = startDeflation();
	clock.advance(11000);
	assert.equal(controller.dispatch({ type: "first-sound-recorded", target: "gauge", value: 118 }).accepted, true);
	assert.equal(controller.getCuffPressure(), 118);
	assert.equal(controller.getSnapshot().observations["identify-systolic:first-sound-recorded"], 118);
});

for (const paused of [false, true]) {
	test(`restart clears continuous deflation and allows a fresh cycle (paused=${paused})`, () => {
		const context = startDeflation();
		context.clock.advance(1000);
		context.controller.advancePressure();
		if (paused) context.controller.toggleDeflationPause();
		context.controller.restart();
		context.clock.advance(100000);
		assert.equal(context.controller.isDeflationActive(), false);
		assert.equal(context.controller.isDeflationPaused(), false);
		assert.equal(context.controller.toggleDeflationPause(), false);
		assert.equal(context.controller.advancePressure(), false);
		assert.equal(context.controller.getCuffPressure(), 0);
		until(context, "deflation-started");
		context.controller.dispatch({ type: "deflation-started", target: "cuff", value: 2 });
		context.clock.advance(1000);
		context.controller.advancePressure();
		assert.equal(context.controller.getCuffPressure(), 138);
	});
}

for (const { config } of patientCases) {
	test(`${config.patient.name}: tutorial waits for ordered spoken topics and preserves setup`, () => {
		const clock = new MockClock();
		const controller = new SimulationController(config, clock.now, true, true);
		const topics = ["identify-patient", "check-readiness", "explain-and-rest", "inform-patient"];
		const completed = [];
		assert.equal(controller.completeSpokenDialogue("identify-patient"), false);
		for (let count = 0; !controller.getSnapshot().completed; count++) {
			assert.ok(count < 200);
			const id = controller.getSnapshot().currentStepId;
			if (topics.includes(id)) {
				assert.equal(controller.completeSpokenDialogue(topics[(topics.indexOf(id) + 1) % 4]), false);
				assert.equal(controller.getSnapshot().currentStepId, id);
				if (id === "explain-and-rest") clock.advance(300000);
				assert.equal(controller.completeSpokenDialogue(id), true);
				assert.equal(controller.completeSpokenDialogue(id), false);
				completed.push(id);
			} else assert.equal(controller.dispatch(nextMockEvent(controller, clock)).accepted, true);
		}
		assert.deepEqual(completed, topics);
		assert.equal(buildDebrief(controller.getSnapshot()).communicationScore, 100);
		assert.equal(controller.getSnapshot().steps["fit-cuff"]?.status ?? controller.getSnapshot().steps[auscultatoryScenario[11].id].status, "completed");
		controller.restart();
		assert.equal(controller.completeSpokenDialogue("inform-patient"), false);
	});
}

test("palpatory estimate: free inflation, early report rejected, slow deflation runs at 2 mmHg/s", () => {
	const context = setup();
	until(context, "pulse-disappeared");
	const { controller, clock } = context;
	const { systolic } = defaultConfig.pressure;
	const pump = () => controller.dispatch({ type: "estimation-inflation-increment", target: "cuff", value: controller.getCuffPressure() + 10 });
	// Increments must follow the gauge; a skipped value is rejected.
	assert.equal(controller.dispatch({ type: "estimation-inflation-increment", target: "cuff", value: 50 }).accepted, false);
	for (let i = 0; i < 5; i++) assert.equal(pump().accepted, true);
	assert.equal(controller.getCuffPressure(), 50);
	assert.equal(controller.getCurrentAction().type, "pulse-disappeared");
	// Reporting the pulse gone while it is still palpable is an error.
	assert.equal(controller.dispatch({ type: "pulse-disappeared", target: "cuff", value: 50 }).accepted, false);
	while (controller.getCuffPressure() < systolic) assert.equal(pump().accepted, true);
	const peak = controller.getCuffPressure();
	assert.equal(controller.dispatch({ type: "pulse-disappeared", target: "cuff", value: peak }).accepted, true);
	assert.equal(controller.dispatch({ type: "slow-deflation-performed", target: "cuff", value: true }).accepted, true);
	assert.equal(controller.isDeflationActive(), true);
	clock.advance(5000);
	controller.advancePressure(clock.now());
	assert.equal(controller.getCuffPressure(), peak - 10);
	// The reading is the learner's: within two seconds of deflation of the reference.
	assert.equal(controller.dispatch({ type: "pulse-reappearance-recorded", target: "gauge", value: systolic + 4 }).accepted, true);
	assert.equal(controller.getSnapshot().observations["estimate-systolic:pulse-reappearance-recorded"], systolic + 4);
	assert.equal(controller.dispatch({ type: "estimation-air-released", target: "cuff", value: 0 }).accepted, true);
	assert.equal(controller.isDeflationActive(), false);
	assert.equal(controller.getCuffPressure(), 0);
});

test("palpatory inflation stops at the gauge limit", () => {
	const context = setup();
	until(context, "pulse-disappeared");
	const { controller } = context;
	for (let pressure = 10; pressure <= 300; pressure += 10) {
		assert.equal(controller.dispatch({ type: "estimation-inflation-increment", target: "cuff", value: pressure }).accepted, true);
	}
	assert.equal(controller.dispatch({ type: "estimation-inflation-increment", target: "cuff", value: 310 }).accepted, false);
});

test("evaluation readiness: three separate questions with case-specific answers", () => {
	const bruno = patientCases.find(item => item.id === "bruno-large-cuff").config;
	const controller = new SimulationController(bruno, new MockClock().now, true, false);
	const bladder = controller.dispatchLateralDialogue("readiness-bladder");
	assert.match(bladder.dialogueText, /vazia/);
	assert.match(bladder.feedback, /Ainda faltam/);
	assert.equal(controller.getSnapshot().steps["check-readiness"].status, "pending");
	const intake = controller.dispatchLateralDialogue("readiness-intake");
	assert.match(intake.dialogueText, /café há uns 10 minutos/);
	assert.match(intake.feedback, /Condição não atendida/);
	// The reported coffee extends the rest to cover the 30-minute interval.
	assert.equal(controller.getRequiredRestMs(), 20 * 60_000);
	const partial = buildDebrief(controller.getSnapshot());
	assert.deepEqual(partial.readiness.missing, ["exercício nos últimos 90 min"]);
	assert.equal(partial.communicationScore, 100 - 25 * 3 - 8);
	controller.dispatchLateralDialogue("readiness-exercise");
	const snapshot = controller.getSnapshot();
	assert.equal(snapshot.steps["check-readiness"].status, "completed");
	assert.equal(snapshot.communicationRecords["check-readiness"].status, "completed");
	assert.match(snapshot.communicationRecords["check-readiness"].feedback, /um café há 10 min/);
	controller.dispatchLateralDialogue("explain-and-rest");
	const report = buildDebrief(controller.getSnapshot());
	assert.deepEqual(report.readiness.missing, []);
	assert.match(report.readiness.findings[0], /repouso cobriu o intervalo/);
});

test("evaluation readiness: an unasked condition is reported in the debrief", () => {
	const diego = patientCases.find(item => item.id === "diego-persistent").config;
	const controller = new SimulationController(diego, new MockClock().now, true, false);
	controller.dispatchLateralDialogue("readiness-bladder");
	controller.dispatchLateralDialogue("explain-and-rest");
	const report = buildDebrief(controller.getSnapshot());
	assert.equal(report.readiness.missing.length, 2);
	assert.match(report.readiness.findings[0], /Não perguntado: o paciente tinha uma caminhada rápida há 45 min/);
	assert.equal(controller.getRequiredRestMs(), 5 * 60_000);
});

test("the guided dialogue keeps the recorded answers regardless of the case", () => {
	const bruno = patientCases.find(item => item.id === "bruno-large-cuff").config;
	const controller = new SimulationController(bruno, new MockClock().now, true, true);
	assert.equal(controller.getSnapshot().readiness.intakeMinutes, 120);
	controller.dispatchLateralDialogue("check-readiness");
	assert.deepEqual(buildDebrief(controller.getSnapshot()).readiness, { missing: [], findings: [] });
});

test("readings far from the reference are recorded, flagged, scored and shown in the debrief", () => {
	const context = setup();
	const { controller } = context;
	const { systolic, diastolic } = defaultConfig.pressure;
	until(context, "first-sound-recorded");
	const first = controller.dispatch({ type: "first-sound-recorded", target: "gauge", value: systolic + 30 });
	assert.deepEqual([first.accepted, first.inaccurate], [true, true]);
	assert.match(first.feedback, /fora da tolerância/);
	assert.equal(controller.getSnapshot().observations["identify-systolic:first-sound-recorded"], systolic + 30);
	// A value the gauge cannot show is still rejected.
	until(context, "sound-disappearance-recorded");
	assert.equal(controller.dispatch({ type: "sound-disappearance-recorded", target: "gauge", value: 350 }).accepted, false);
	const low = controller.dispatch({ type: "sound-disappearance-recorded", target: "gauge", value: diastolic + 20 });
	assert.deepEqual([low.accepted, low.inaccurate], [true, true]);
	// Listening continues 20–30 mmHg below the diastolic the learner recorded.
	assert.equal(controller.dispatch({ type: "disappearance-confirmed", target: "stethoscope", value: diastolic - 25 }).accepted, false);
	assert.equal(controller.dispatch({ type: "disappearance-confirmed", target: "stethoscope", value: diastolic - 5 }).accepted, true);
	const report = buildDebrief(finish(context));
	assert.equal(report.readings.recordedSystolic, systolic + 30);
	assert.equal(report.readings.recordedDiastolic, diastolic + 20);
	assert.deepEqual([report.readings.estimateAccurate, report.readings.systolicAccurate, report.readings.diastolicAccurate], [true, false, false]);
	const flagged = report.stepsWithErrors.map(step => step.stepId);
	assert.ok(flagged.includes("identify-systolic") && flagged.includes("identify-diastolic"));
	assert.match(report.stepsWithErrors.find(step => step.stepId === "identify-systolic").lastFeedback, /fora da tolerância/);
	assert.ok(report.physicalScore < 100);
	// Systolic 30 mmHg off (26 beyond its tolerance) scores 0; diastolic 20 off (18 beyond) scores 10.
	assert.deepEqual(report.readings.points, { estimate: 100, systolic: 0, diastolic: 10 });
	assert.equal(report.measurementScore, 24);
	assert.equal(report.totalScore, Math.round(report.physicalScore * 0.35 + 24 * 0.35 + report.communicationScore * 0.3));
});

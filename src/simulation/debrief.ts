import { auscultatoryScenario } from "./auscultatoryScenario.js";
import { CONVERSATION_STEP_IDS, PRE_ESTABLISHED_STEP_IDS } from "./SimulationController.js";
import { readingTolerance } from "./clinicalParameters.js";
import { defaultReadiness, readinessIssues, readinessObservationKeys, readinessQuestionLabels } from "./readiness.js";
import { READINESS_QUESTIONS } from "./types.js";
import type { CommunicationRecord, SessionState } from "./types.js";

export interface StepAssessment {
	stepId: string;
	checklistNumber: number;
	prompt: string;
	/** Rejected submissions while this step was active. */
	errors: number;
	lastFeedback: string;
}

export interface ReadingAssessment {
	recordedSystolic: number | null;
	recordedDiastolic: number | null;
	/** Palpatory estimate (item 14). */
	recordedEstimate: number | null;
	referenceSystolic: number;
	referenceDiastolic: number;
	persistentSounds: boolean;
	/** Points (0–100) of each reading in the measurement score. */
	points: { estimate: number; systolic: number; diastolic: number };
	/** False when the recorded value was outside the tolerance; null when nothing was recorded. */
	systolicAccurate: boolean | null;
	diastolicAccurate: boolean | null;
	estimateAccurate: boolean | null;
}

/** The three preparation questions of checklist item 6, asked one by one in evaluation. */
export interface ReadinessAssessment {
	/** Labels of the questions never asked. */
	missing: string[];
	/** What the patient reported that did not meet the checklist, and whether it was handled. */
	findings: string[];
}

export interface DebriefReport {
	totalScore: number;
	physicalScore: number;
	/** Accuracy of the recorded pressures against the case reference. */
	measurementScore: number;
	communicationScore: number;
	physicalStepCount: number;
	flawlessStepCount: number;
	stepsWithErrors: StepAssessment[];
	readings: ReadingAssessment;
	communication: CommunicationRecord[];
	readiness: ReadinessAssessment;
}

// Scoring policy (formative, not clinically validated): each rejected attempt or
// inaccurate reading costs half a physical-step credit. Penalties accumulate
// across the whole procedure, so repeating an error keeps lowering the score.
// Communication loses 25 points per omitted topic and 10 per mistimed one.
// How the three parts weigh in the total is set below.
const errorPenalty = 0.5;
// Measurement accuracy: a reading within its tolerance is worth 100 points and loses 5 per
// mmHg beyond it (0 at 20 mmHg beyond); an unrecorded reading is worth 0. The systolic and
// diastolic weigh 40% each and the palpatory estimate 20%. The total weighs the procedure
// 35%, the measurement 35% and the communication 30%, so a wrong pressure costs far more
// than a single wrong click.
const pointsPerMmHgBeyondTolerance = 5;
const measurementWeights = { estimate: 0.2, systolic: 0.4, diastolic: 0.4 };
const totalWeights = { physical: 0.35, measurement: 0.35, communication: 0.3 };

function readingPoints(recorded: number | null, reference: number, tolerance: number): number {
	if (recorded === null) return 0;
	const beyond = Math.max(0, Math.abs(recorded - reference) - tolerance);
	return Math.max(0, 100 - beyond * pointsPerMmHgBeyondTolerance);
}
const omittedCommunicationPenalty = 25;
const mistimedCommunicationPenalty = 10;
// Asking only some of the preparation questions loses 8 points per question left out.
const missingReadinessQuestionPenalty = 8;

function assessReadiness(session: SessionState): ReadinessAssessment {
	const asked = (question: typeof READINESS_QUESTIONS[number]) => session.observations[readinessObservationKeys[question]] !== undefined;
	const missing = READINESS_QUESTIONS.filter(question => !asked(question)).map(question => readinessQuestionLabels[question]);
	const handled = session.observations["check-readiness:interval-respected"] === true;
	const findings = readinessIssues(session.readiness ?? defaultReadiness).map(issue => {
		if (!asked(issue.question)) return `Não perguntado: o paciente tinha ${issue.description}. Sem essa pergunta, a pressão medida pode estar alterada.`;
		if (issue.outstandingMs === 0) return `Identificado: ${issue.description}. Conduta esperada: ${issue.resolution}.`;
		return handled
			? `Identificado: ${issue.description}. O repouso cobriu o intervalo antes da medida.`
			: `Identificado: ${issue.description}, mas a medida não aguardou o intervalo (${issue.resolution}).`;
	});
	return { missing, findings };
}

export function buildDebrief(session: SessionState): DebriefReport {
	const excluded = new Set([...CONVERSATION_STEP_IDS, ...PRE_ESTABLISHED_STEP_IDS]);
	const physicalSteps = auscultatoryScenario.filter(step =>
		!excluded.has(step.id) && session.steps[step.id]?.status === "completed");

	const assessments = physicalSteps.map(step => {
		const rejected = session.attempts.filter(attempt => attempt.stepId === step.id && (!attempt.accepted || attempt.inaccurate));
		return {
			stepId: step.id,
			checklistNumber: step.checklistNumber,
			prompt: step.prompt,
			errors: rejected.length,
			lastFeedback: rejected.at(-1)?.feedback ?? "",
		};
	});
	const totalErrors = assessments.reduce((sum, step) => sum + step.errors, 0);
	const credit = Math.max(0, assessments.length - errorPenalty * totalErrors);
	const physicalScore = assessments.length ? Math.round((credit / assessments.length) * 100) : 0;

	const communication = CONVERSATION_STEP_IDS
		.map(id => session.communicationRecords?.[id])
		.filter((record): record is CommunicationRecord => Boolean(record));
	let communicationScore = 100;
	const readiness = assessReadiness(session);
	for (const id of CONVERSATION_STEP_IDS) {
		const record = session.communicationRecords?.[id];
		const partialReadiness = id === "check-readiness" && readiness.missing.length > 0 && readiness.missing.length < READINESS_QUESTIONS.length;
		if (partialReadiness && record?.status !== "completed") {
			communicationScore -= missingReadinessQuestionPenalty * readiness.missing.length;
		} else if (!record || record.status === "omitted") communicationScore -= omittedCommunicationPenalty;
		else if (record.timing !== "ideal") communicationScore -= mistimedCommunicationPenalty;
	}
	communicationScore = Math.max(0, communicationScore);

	const { pressure, persistentSounds } = session.config;
	const observed = (key: string) => {
		const value = session.observations[key];
		return typeof value === "number" ? value : null;
	};

	// Accuracy of the reading that was finally recorded for each action.
	const accuracy = (type: string): boolean | null => {
		const recorded = session.attempts.filter(attempt => attempt.accepted && attempt.event.type === type).at(-1);
		return recorded ? !recorded.inaccurate : null;
	};
	const diastolicType = persistentSounds ? "muffling-recorded" : "sound-disappearance-recorded";

	const tolerance = readingTolerance;
	const recordedSystolic = observed("identify-systolic:first-sound-recorded");
	const recordedDiastolic = observed(persistentSounds ? "persistent-sounds:muffling-recorded" : "identify-diastolic:sound-disappearance-recorded");
	const recordedEstimate = observed("estimate-systolic:pulse-disappeared");
	const points = {
		estimate: readingPoints(recordedEstimate, pressure.systolic, tolerance.estimateMmHg),
		systolic: readingPoints(recordedSystolic, pressure.systolic, tolerance.systolicMmHg),
		diastolic: readingPoints(recordedDiastolic, pressure.diastolic, tolerance.diastolicMmHg),
	};
	const measurementScore = Math.round(points.estimate * measurementWeights.estimate
		+ points.systolic * measurementWeights.systolic + points.diastolic * measurementWeights.diastolic);

	return {
		totalScore: Math.round(physicalScore * totalWeights.physical + measurementScore * totalWeights.measurement
			+ communicationScore * totalWeights.communication),
		physicalScore,
		measurementScore,
		communicationScore,
		physicalStepCount: assessments.length,
		flawlessStepCount: assessments.filter(step => step.errors === 0).length,
		stepsWithErrors: assessments.filter(step => step.errors > 0),
		readings: {
			recordedSystolic,
			recordedDiastolic,
			recordedEstimate,
			points,
			referenceSystolic: pressure.systolic,
			referenceDiastolic: pressure.diastolic,
			persistentSounds,
			systolicAccurate: accuracy("first-sound-recorded"),
			diastolicAccurate: accuracy(diastolicType),
			estimateAccurate: recordedEstimate === null ? null : points.estimate === 100,
		},
		communication,
		readiness,
	};
}

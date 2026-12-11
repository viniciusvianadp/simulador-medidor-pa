# Implementation Plan

This document records stable product scope and procedural source mapping. Current task status belongs in the [feature register](FEATURE_REGISTER.md). Visual conventions belong in the [clinical room specification](CLINICAL_ROOM_VISUAL_SPEC.md).

## Product scope

Build a Portuguese-language guided simulator for auscultatory blood-pressure measurement. The scenario uses one measured arm per session. The patient starts seated with the arm supported at heart level and the correct cuff already fitted. Spare cuffs and a measuring tape are present as visual room props, but the simplified flow does not ask the learner to select or fit them. Preparation and measurement follow the supplied checklist, with setup conditions established in the scene where specified. Patient communication is available on demand, remains non-blocking, and is assessed for timing in the debrief.

Do not add bilateral session orchestration or manual cuff fitting without an explicit scope change. Clinical teaching content, thresholds, timing, and scoring require subject-matter review before they are treated as validated. The supervisor's revised pending items and their acceptance criteria are in the [follow-up plan](CLINICAL_REVIEW_PLAN.md).

## Sources and implementation

- The supplied `checklist_v2.pdf` is the procedural source. It supersedes earlier checklist copies. Source files are local and may be Git-ignored.
- Scenario sequence and branching: `src/simulation/auscultatoryScenario.ts`.
- Clinical parameters: `src/simulation/clinicalParameters.ts`.
- Scene positions and stations: `src/scene/clinicalLayout.ts`.
- Runtime room composition and model loading: `src/App.ts`.
- XR input: `src/scripts/xr.ts`.
- Scene interactions, guidance, audio and dialogue: `src/interaction/`.
- Simulation engine and debrief: `src/simulation/`.

## Workflow

The scenario maps to the supplied checklist and includes the conditional persistent-sounds path. Posture, artery alignment, and cuff fitting are represented by the initial scene. For the radial estimate, record the pressure when the pulse returns during slow deflation. Release the remaining air, verify zero, and wait 30 seconds before the auscultatory phase. Systolic and diastolic values will be collected once at the end of measurement, rather than through intermediate registration actions. The response format and updated debrief behavior remain to be implemented. Patient identification, readiness/anamnese, explanation/rest, and results communication remain separately accessible and non-blocking.

The source checklist's bilateral first-assessment note is not part of the current one-arm session workflow. Any change to that scope or clinical parameters requires review against the supplied source and the subject-matter reviewer.

## Visual references

`Start_menu.png`, `example_hands_and_step.png`, and `example_room.png` are composition references only. Adapt them to this project and its Portuguese interface. Current room palette, scale, and visual conventions are in [the visual specification](CLINICAL_ROOM_VISUAL_SPEC.md).

# Implementation Plan

This document records stable product scope and procedural source mapping. Current task status belongs in the [feature register](FEATURE_REGISTER.md). Visual conventions belong in the [clinical room specification](CLINICAL_ROOM_VISUAL_SPEC.md).

## Product scope

Build a Portuguese-language guided simulator for auscultatory blood-pressure measurement. The scenario uses one measured arm per session. The patient starts seated with the arm supported at heart level and a fitted cuff. Preparation and measurement follow the supplied checklist, with setup conditions established in the scene where specified. Patient communication is available on demand, remains non-blocking, and is assessed for timing in the debrief.

Do not add bilateral session orchestration or manual cuff fitting without an explicit scope change. Clinical teaching content, thresholds, timing, and scoring require subject-matter review before they are treated as validated.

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

The scenario contains 26 numbered checklist steps and the conditional persistent-sounds path. Steps for sizing, posture, artery alignment, and cuff fitting are represented by the initial scene and satisfied as specified by the scenario. Patient identification, readiness/anamnese, explanation/rest, and results communication remain separately accessible and non-blocking. The debrief records communication timing and omissions alongside physical performance and recorded readings.

The source checklist's bilateral first-assessment note is not part of the current one-arm session workflow. Any change to that scope or clinical parameters requires review against the supplied source and the subject-matter reviewer.

## Visual references

`Start_menu.png`, `example_hands_and_step.png`, and `example_room.png` are composition references only. Adapt them to this project and its Portuguese interface. Current room palette, scale, and visual conventions are in [the visual specification](CLINICAL_ROOM_VISUAL_SPEC.md).

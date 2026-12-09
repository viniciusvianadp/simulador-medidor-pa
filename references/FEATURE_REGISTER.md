# Feature and Task Register

This is the single source of truth for planned work, open review, and feature status. Keep entries actionable and brief. Put implementation details in code and durable design constraints in the relevant spec. Add evidence only when it changes status or guides follow-up.

## Scope

- Portuguese guided simulator for single-arm auscultatory blood-pressure measurement.
- Patient is seated, arm supported at heart level, and cuff fitted before the learner starts.
- Patient dialogue remains available on demand and does not block physical steps.
- The 26-step workflow and conditional sound branch follow the supplied checklist. Clinical values and scoring remain subject to specialist review.

## Open work

| ID | Area | Status | Next action |
| --- | --- | --- | --- |
| R1 | XR interaction and reach | Open | Walk through both hands, grabs, fingertip controls, dialogue, pressure board, and arm access on the target headset. Record device/browser and fix verified reach, occlusion, or accidental activation issues. |
| R2 | Equipment and patient visuals | Open | Review cuff fit, gauge readability and attachment, bulb hose path, chestpiece visibility, and patient silhouette from learner viewpoints in XR. Recent desktop placement changes still need visual confirmation. |
| R3 | Dialogue and voice | Open | Listen to bundled Portuguese dialogue and check dialogue panel readability, comfort, close/skip targeting, and patient response timing on the target headset. |
| R4 | Measurement audio | Open | Complete the pressure-phase and persistent-sounds walkthrough, including headset audibility and stop/reset behavior. Confirm the fixed 72 bpm beat assumption with the clinical reviewer. |
| R5 | Clinical review | Open | Have the subject-matter reviewer approve procedural content, inflation/deflation timing, reading tolerances, patient cases, and formative scoring weights. Record decisions before changing the clinical model. |
| R6 | Room and character scope | Deferred | Revisit a replacement patient model or room expansion only if the current model/layout blocks validation or the project explicitly resumes that scope. |

## Revisão de fidelidade clínica

O [plano de revisão](CLINICAL_REVIEW_PLAN.md) descreve as propostas e os critérios de aceitação.

| ID | Proposta | Status |
| --- | --- | --- |
| R7 | Apresentação do profissional | Abertura gravada e verificada no tutorial em desktop. Pendente implementar uma ação própria de apresentação na avaliação e verificar seu registro no debriefing. |
| R8 | Conversa com menos cliques | Aberto |
| R9 | Estimativa palpatória visível | Tutorial verificado no Chromium desktop, do zero ao registro do reaparecimento. O emulador confirmou o indicador no punho e o avanço por seleção à distância. Pendentes: revisão da gravação contínua com a docente, teste de leitura e alcance no headset físico e decisão sobre exigir contato com o punho durante a insuflação em XR. |
| R10 | Visibilidade do manômetro e início pela pera | Em análise. A pera já inicia a insuflação após o alinhamento do manômetro e a palpação inicial. Falta avaliar como orientar o alinhamento sem exigir um clique no relógio e comparar a leitura no manguito e na mesa. |
| R11 | Identificação dos apoios | Aberto |
| R12 | Curvatura da mangueira | Aberto |
| R13 | Destaque às ações clínicas | Aberto |

## Recently completed

| Area | Current behavior |
| --- | --- |
| Scenario and guidance | 26-step single-arm flow, conditional persistent-sounds branch, desktop/XR guidance, reset, and formative debrief are implemented. |
| Communication | Non-blocking patient dialogue with recorded timing and debrief feedback. |
| Instruments | Fitted cuff and connected sphygmomanometer, visible pressure response, bulb/valve controls, carried-bulb XR interaction, and chestpiece visual are implemented. |
| Preparation | Supply interactions, documentation, and target arrows are implemented. |
| Layout | Shared positions live in `src/scene/clinicalLayout.ts`; current station/equipment placement has desktop walkthrough evidence. |

## Working rules

- Add new user-reported tasks here once, with an ID, status, and a concrete next action.
- Update the existing row when scope or status changes. Do not copy the same task into a second tracker.
- Use `IMPLEMENTATION_PLAN.md` for stable workflow decisions and source mapping, not task status or chronological progress.
- Use `CLINICAL_ROOM_VISUAL_SPEC.md` for visual conventions and current layout pointers, not implementation tracking.
- Keep clinical decisions distinct from engineering validation. A passing test does not imply clinical approval.
- Close a task when its acceptance evidence is recorded. Keep only concise unresolved follow-up in this table.

## References

- [Implementation plan](IMPLEMENTATION_PLAN.md)
- [Clinical room visual specification](CLINICAL_ROOM_VISUAL_SPEC.md)
- Current layout source: `src/scene/clinicalLayout.ts`
- Scenario source: `src/simulation/auscultatoryScenario.ts`

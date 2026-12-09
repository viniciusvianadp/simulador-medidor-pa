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
| R2 | Equipment and patient visuals | Open | Review cuff fit, gauge readability and attachment, bulb hose path, chestpiece visibility, and patient silhouette from learner viewpoints in XR. The stethoscope tube clears the visible forearm from the desktop measurement station. Check clearance while moving in XR. |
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
| R10 | Visibilidade do manômetro e início pela pera | No desktop, painel verde reposicionado ao lado do braço, no espaço liberado pela retirada da bandeja de manguitos (R11). A primeira compressão da pera inicia a insuflação após a palpação. Pendente no headset físico: verificar se o painel verde, o mostrador no manguito e o braço ficam visíveis juntos a partir da estação de medida e se os controles ficam ao alcance. |
| R11 | Apoios e manguitos avulsos | Integrado ao R10. Bandeja, manguitos avulsos e armação metálica retirados da cena. A retirada da armação foi conferida em captura do Chromium. A mesa branca apoia a pera. |
| R12 | Curvatura da mangueira | A mangueira da pera sai pelo lado da mesa e cai em direção ao tampo. A mangueira curta do manômetro se encaixa em um conector visível no manguito, abaixo do mostrador. No Chromium, a mangueira acompanhou a pera em simulações de pegada com as duas mãos e voltou à posição de repouso após a soltura. Pendente conferir a folga e a passagem pelo braço, apoio e mesa durante o uso no headset físico. |
| R13 | Destaque às ações clínicas | Aberto |

## Recently completed

| Area | Current behavior |
| --- | --- |
| Scenario and guidance | 26-step single-arm flow, conditional persistent-sounds branch, shared in-room guidance, reset, menu return, and formative debrief are implemented. In XR the debrief appears above the clipboard, facing the learner at completion. Physical headset readability and comfort remain open. |
| Communication | Non-blocking patient dialogue with recorded timing and debrief feedback. |
| Instruments | Fitted cuff and connected sphygmomanometer, visible pressure response, bulb/valve controls, carried-bulb XR interaction, and listening confirmation via the placed chestpiece are implemented. Tutorial target arrows share one compact size, with clearance for the cotton and alignment to the cuff-mounted dial. Reaching zero after missing the final confirmation window allows completion and records the timing error in the debrief. |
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

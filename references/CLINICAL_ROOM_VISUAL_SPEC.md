# Clinical Room Visual Specification

This document records stable visual conventions for the runtime room. It is not a task tracker. Current implementation and placement values live in `src/scene/clinicalLayout.ts`, and model composition lives in `src/App.ts`. Current review tasks are listed in the [feature register](FEATURE_REGISTER.md).

## Visual direction

Use a calm clinical palette, matte surfaces, clear silhouettes, and readable contrast between skin, clothing, cuff, instruments, and room. User-facing interface text is Portuguese. Reference images guide composition and do not supply project branding.

| Material | Color | Use |
| --- | --- | --- |
| Wall | `#F2F2E9` | Warm pale background |
| Floor | `#C5D8D1` | Quiet green-gray floor |
| Trim | `#FFFFFF` | Frames and instrument surfaces |
| Green | `#1B5947` | Interface and small accents |
| Upholstery | `#52786E` | Chair and supports |
| Metal | `#B6C3BF` | Furniture and instruments |
| Dark | `#253C38` | Tubing and high-contrast details |
| Skin | `#C89778` | Mannequin |
| Shirt / trousers | `#E3E6DA` / `#586866` | Patient clothing |

## Scale and conventions

- One scene unit represents one meter. Babylon uses +Y up, +Z toward the rear wall, and +X to the learner's right while facing into the room.
- Use stable lowercase kebab-case mesh names and `esquerdo` / `direito` arm identifiers.
- Keep room bounds, learner stations, teleport points, patient anchors, and item positions centralized in `src/scene/clinicalLayout.ts`.
- Prefer simple matte geometry and shared materials. Keep decorative meshes non-pickable.
- The procedural room blockout documented here was removed on 2026-11-16. The current room is assembled from GLBs and procedural scene additions at runtime. The old generator and Editor scene are historical and must not be used as current build instructions.

## Runtime asset sources

Models are loaded from `assets/Models` through `src/App.ts`. Do not depend on duplicate Editor-managed copies under `public/scene/assets/Models`. The runtime room is not loaded from an Editor scene export.

## Validation boundary

Desktop screenshots and browser checks establish desktop appearance and code behavior. They do not establish headset comfort, physical reach, visibility in XR, or clinical validity. Record those reviews separately in the feature register.

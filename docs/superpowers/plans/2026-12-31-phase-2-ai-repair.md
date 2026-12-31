# Phase 2: AI Image Removal Implementation Plan

**Goal:** Rebuild what was behind large marks over one-of-a-kind shapes with an AI model that runs on the device.

**Spec:** `docs/superpowers/specs/2026-12-31-watermark-remover-design.md`

## Measured before building (i3-1115G4, Intel UHD, 8 GB, about 2 GB free, Chrome 159)

- The original model took 42 to 46 s to load. Most of its 16,677 steps only recompute fixed numbers. Working those out once at build time leaves 3,899 steps and a 12 to 17 s load. The picture is identical (0 of 2,097,152 values differ).
- A repair took about 6.6 s once warm. The first took 11 to 24 s while the graphics chip prepared.
- The processor gives the same picture (largest difference 1 of 255), but slowly.

## Constraints

- Everything repairs through `repair()`. Fast mode keeps working if any part of the AI fails.
- Unmarked pixels stay exactly the same.
- First page load stays under 500 KB. The AI is fetched only when a mark needs it.
- No hosted file over 25 MiB. This applies to the AI library's engine file (27.4 MiB) as well as the model.

## Tasks

- [x] **Files:** `scripts/prepare-ai.mjs` fetches the model, checks its SHA-256, simplifies it, and writes 8 MiB parts to `public/ai/`.
- [x] **Store:** `src/models/store.ts` downloads parts with progress, checks each one, keeps good ones, and resumes after an interruption.
- [x] **Tiles:** `src/engine/best-fill.ts` crops around the mark, cuts large marks into overlapping tiles and blends them.
- [x] **AI worker:** `src/engine/lama.ts` and `lama-worker.ts`: graphics chip first, then processor. Cancel ends it at once. It closes after two idle minutes to free memory.
- [x] **Screen:** choice of AI or Fast, progress, Cancel, time taken, and a plain message when Fast mode had to step in.
- [x] **Checks:** all Phase 1 tests, new unit and browser tests with a stand-in AI, and one run with the real AI.

## Decisions

- Marks on plain backgrounds use Fast mode even when AI is chosen: it is already exact there, and needs no download.
- Marks next to transparent areas use Fast mode, because the model has no notion of transparency.
- Browsers allow the graphics chip and saved files only on secure addresses. On a phone opened through a plain Wi-Fi address, the app offers Fast mode only.

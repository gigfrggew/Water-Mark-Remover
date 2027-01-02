# Phase 2 guide: how the AI repair works

Phase 1 could remove a mark by copying nearby texture. Phase 2 adds an AI that **paints what was probably behind the mark**. It runs inside the browser, so there is no server and no picture ever leaves the device.

## What was added

| Feature | What the user sees |
|---|---|
| AI repair | An **AI / Fast** choice next to "Remove watermark" |
| One-time download | 41 MB, the first time a mark needs the AI, then kept on the device |
| Progress and Cancel | Download %, repair %, and a Cancel button (or Escape) |
| Automatic backup plan | If the AI can't run, Fast mode does the job and the app says why |
| Time taken | "Repaired with AI in 10 s" |

## The whole journey

```mermaid
flowchart TD
  A[Click Remove watermark] --> B[Split the red marks into separate areas]
  B --> C{AI chosen?}
  C -- No --> F[Fast mode: copy matching texture]
  C -- Yes --> D{Plain background, or see-through pixels nearby?}
  D -- Yes --> F
  D -- No --> E[Cut the area into tiles]
  E --> G[AI paints each tile in a Web Worker]
  G --> H[Blend the tiles back into the picture]
  G -- AI can't run --> F
  F --> I[Show before and after]
  H --> I
```

## Words to know

| Word | Meaning |
|---|---|
| **Inpainting** | Filling a missing part of a picture so it looks natural |
| **Mask** | A same-size grid that says which pixels to rebuild (the red marks) |
| **Model** | The trained AI, stored as a file of numbers ("weights") |
| **LaMa** | The open-source inpainting model used here (Apache 2.0) |
| **ONNX** | A common file format for AI models, so they can run outside the tool that trained them |
| **ONNX Runtime Web** | The library that runs ONNX models in a browser (MIT) |
| **WebGPU** | Lets a web page use the graphics chip (GPU) for calculations |
| **WebAssembly (WASM)** | Near-native code in the browser. Runs the AI on the processor (CPU) when there is no GPU |
| **Web Worker** | A background thread, so heavy work doesn't freeze the page |
| **Tile** | One piece of picture that the AI is shown, 256 to 512 pixels on each side |
| **Quantized** | Weights stored with fewer bits (4 and 8 instead of 32), which makes the file much smaller |

## How each part works

### 1. One entry point: `repair()`
**File:** `src/engine/repair.ts`

Every repair goes through `repair(image, mask, options)`. The option `mode` is `'fast'` or `'best'` (AI). The screens don't know how a repair is done, so a better model can be swapped in later without changing them.

Even with AI chosen, `suitsFastFill()` picks Fast mode when:
- **the background is plain**, because Fast mode is already exact there
- **there are see-through pixels nearby**, because the model doesn't understand transparency

### 2. Tiles: showing the AI just enough picture
**File:** `src/engine/best-fill.ts`

1. **Cut.** `planTiles()` cuts a mark into pieces of up to 440 pixels. Neighbours overlap by 32 pixels.
2. **Add context.** Each piece is shown to the AI with the picture around it, because the AI needs clues. Each side is 1.75 times the mark's, from 256 to 512 pixels. Above that, the picture is shrunk to fit. The AI's time grows with the area, so small marks and narrow banners are done much sooner.
3. **Hide the watermark.** `shrink()` sends two arrays: the picture, and a "hole" map where 1 means missing. No watermark colour is sent, or it would leak into the result.
4. **Paint.** Tiles run one after another, so each can see what the previous one painted.
5. **Blend.** `sharesOf()` mixes old and new gradually across the overlap, so no line shows at the join.

Only marked pixels are written back. **Every other pixel stays exactly the same**, and a test checks this.

### 3. Running the AI in the background
**Files:** `src/engine/lama.ts` (page side), `src/engine/lama-worker.ts` (worker side)

The page and the worker talk by messages:

```
page   -> worker   { base, gpu }          "start up"
worker -> page     { status: download }   progress
worker -> page     { ready }
page   -> worker   { image, hole,         one tile
                     width, height }
worker -> page     { painted }            the result
```

- The arrays are **transferred**, not copied, which saves time and memory.
- **Cancel** terminates the worker, so it stops at once even in the middle of a calculation.
- Once the AI is on the device, it opens with the first mark you draw, so it is ready sooner. `openEarly()` never downloads anything for a first use.
- After 2 idle minutes the worker closes to free memory. The next repair has to prepare the AI again, but doesn't download it again.

### 4. Downloading once
**File:** `src/models/store.ts`

- The model and engine are served in parts of up to 8 MB. `files-2.json` lists each part with its size and **SHA-256** hash (a fingerprint of its contents).
- Each part is checked against its hash, then kept in the browser's **Cache Storage**. A damaged part is never used.
- If the connection drops, finished parts are kept and only the rest is downloaded next time.

### 5. When something goes wrong
**Files:** `src/device/capabilities.ts`, `src/image/remove.ts`

```
graphics chip (WebGPU)  ->  processor (WASM)  ->  Fast mode
```

- The app checks what the device **can do**, never its brand. It needs a secure page (HTTPS or localhost), and offers only Fast mode on devices that report under 3 GB of memory.
- Some graphics chips give wrong answers without an error. `believable()` checks that the AI returned the *unmarked* pixels nearly unchanged. If not, the processor redoes the tile.
- When the AI can't be used, the code throws `AiUnavailable` with a reason, `download` or `device`. `removeMarked()` catches it and repeats that mark in Fast mode.

### 6. Making the model load faster
**Files:** `scripts/prepare-ai.mjs`, `scripts/simplify-model.mjs`

These run before `npm run dev` and `npm run build`, and do the slow work only once. Most of the model's 16,677 steps only recalculated fixed numbers. The script works those out in advance and stores the answers, a technique called **constant folding**.

| On an i3 laptop | Before | After |
|---|---|---|
| Steps in the model | 16,677 | 3,899 |
| Load time | 42 to 46 s | 12 to 17 s |
| Picture produced | | Identical |

### 7. The screen
**Files:** `src/ui/app.tsx`, `src/ui/controls.tsx`, `src/ui/stage.tsx`

- `app.tsx` holds the state: mode, progress, messages, and an `AbortController` for Cancel.
- `stage.tsx` now redraws only when something visible changes, not on every progress update. That matters on very large photos.

## How it is tested

| Command | What it checks |
|---|---|
| `npm test` | Tiles, blending, downloads and hashes, without a browser |
| `npm run test:e2e` | The real app in Chrome with a small **stand-in** for the AI, so failures such as "no internet" or "broken graphics chip" can be tested quickly |
| `npm run test:ai` | One repair with the real AI. Run `npm run build` first |

## Good to know

- **Big text:** brush only the letters. One big box hides everything behind it, and the result is blurry.
- **Speed:** about 36 s for the first repair on an i3 laptop, then about 10 s. Without a graphics chip it is slower.
- **Hosting:** the live site must send the two `Cross-Origin` headers in `vite.config.ts`. Browsers need them before WASM can use several processor cores.
- **Not tried yet:** real phones, Safari and Firefox.

## Read the code in this order

1. `src/image/remove.ts`: the loop over all marks, and the fallback
2. `src/engine/repair.ts`: AI or Fast
3. `src/engine/best-fill.ts`: tiles and blending
4. `src/engine/lama.ts`, then `lama-worker.ts`: running the AI
5. `src/models/store.ts`: downloading and keeping it

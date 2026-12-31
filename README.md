# Watermark Remover

A lightweight web app that removes watermarks, logos, date stamps and text from pictures. Everything runs in the browser: pictures are never uploaded, there are no usage limits, and the saved file keeps its full width and height.

Only edit content you own or have permission to edit.

**Status:** Phase 1 of 7 is built and passes its automated tests. It is waiting for its hands-on test, and has not been tried on a real phone yet. Offline use, installing and video are later phases.

## What works now

- Open JPG, PNG or WebP by click, drag and drop, or paste (up to 50 megapixels)
- Mark with a box or brush, fix with the eraser, undo and redo
- Zoom and pan by mouse, touch or keyboard, with a magnifier under your finger
- Compare before and after, then save as PNG, JPG or WebP
- Layouts for phones, tablets and computers, in portrait and landscape

The app fills smooth areas from their edges and rebuilds textured areas, such as grass or stones, by copying matching texture from the same picture.

**Known limit:** a large mark over a one-of-a-kind shape (a door, a flower, a face) comes off, but the repair can be visible. The AI model in Phase 2 is meant to fix that.

## Run it

You need [Node.js](https://nodejs.org) 22.12 or newer (not 23 or 25), Git and Google Chrome.

```
git clone -b phase-1-editor https://github.com/gigfrggew/Water-Mark-Remover.git
cd Water-Mark-Remover
npm ci
npm run dev
```

Open the address it prints. For the finished build, use `npm run build` and then `npm run preview`.

## Test it

| Command | What it does |
|---|---|
| `npm test` | Unit tests |
| `npm run test:e2e` | Browser tests, using your installed Chrome |
| `bash scripts/test-all.sh` | Build, unit tests and browser tests (use Git Bash on Windows) |

Stop any running `npm run preview` before the browser tests: Vite allows one preview per project. Some unit tests measure speed, so a busy computer can make them fail.

## Where things are

| Folder | Contents |
|---|---|
| `src/engine` | The repair itself. Everything goes through `repair()` in `repair.ts` |
| `src/masks` | Marks, undo history, and splitting marks into areas |
| `src/image` | Opening, cleaning and saving pictures |
| `src/ui` | The screens, drawing and gestures |
| `tests` | Unit tests, browser tests and generated test pictures |
| `docs/superpowers` | [The full plan](docs/superpowers/specs/2026-12-31-watermark-remover-design.md) and [the Phase 1 task list](docs/superpowers/plans/2026-12-31-phase-1-editor.md) |

## Carry on from here

Work is on the branch `phase-1-editor`. `main` holds only the plan until Phase 1 passes. Each phase starts only after the one before it has been tested by hand and approved.

**1. Finish Phase 1 by testing it**

- [ ] Open three of your own pictures: by click, by drag and by paste
- [ ] Mark a logo with the box and the brush, then undo and redo
- [ ] Remove a logo on a plain background
- [ ] Check that the saved picture has the same width and height
- [ ] On a phone, in portrait and landscape: open, zoom, mark and save

For the phone, run `npm run build`, then `npm run preview -- --host`, and open the Network address on the same Wi-Fi. Share stays hidden there because browsers only allow it on HTTPS.

**2. When it passes:** merge `phase-1-editor` into `main` and tag it.

**3. Then Phase 2, the AI repair.** Agree the downloads first: `onnxruntime-web` 1.31.x and the 37 MB model `lama_int4_int8_r4.onnx` from `othytenk/lama-int4-int8` (Apache 2.0). Notes from the research:

- Import the WebGPU build of `onnxruntime-web`. The default build has a Slice bug that breaks this model.
- The model works on 512 x 512 pictures and needs the session option `session.disable_quant_qdq = "1"`.
- Expected SHA-256: `4e3b78a253eb4abf21896811c928ffa91214b916e5d6ced24cecdd7999b4aaa1`
- Cloudflare Pages allows 25 MiB per file, so the model must be stored in parts.

**Left for later**

- Saved pictures lose hidden details such as date and location, and wide-colour photos are saved as standard colour.
- On iPhone, Save image downloads the file and Share is the second button. The plan wanted the share sheet first.
- Not yet run in Safari or Firefox.

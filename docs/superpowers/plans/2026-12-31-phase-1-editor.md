# Phase 1: Image Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Open an image, mark a watermark, clean it with Fast mode, compare, and save it at full resolution, on phones, tablets and computers.

**Architecture:** Marks are stored as small vector edits, not pixels, so undo is cheap on phones. The mask is turned into pixels only when removing. Removal reads just the area around the mark, repairs it through the `repair()` seam, and writes it back into a full-size copy.

**Tech Stack:** TypeScript 7, Vite 8, Preact 11, Vitest 5, Playwright 1.66 (installed Chrome, no bundled browser).

**Spec:** `docs/superpowers/specs/2026-12-31-watermark-remover-design.md` (the approved phased plan)

## Global Constraints

- First page load under 0.5 MB compressed. No web fonts, no network requests after load.
- Inputs: JPG, PNG, WebP. Outputs: PNG, JPG, WebP (WebP only where the browser can encode it).
- Output width and height always equal the input's. Pixels outside the mask are unchanged in PNG output.
- Layout holds at 320, 360, 390, 430, 768, 1024 and 1440 px, portrait and landscape: no sideways scroll, nothing cut off.
- Touch targets at least 44 px. Text contrast at least 4.5:1. Page zoom never disabled. Hover styles only behind `(hover: hover) and (pointer: fine)`.
- Never detect a brand or model; check capabilities only.
- Copy is plain English. Notice text: "Only edit content you own or have permission to edit."
- One accent: rubylith red, after the red film retouchers used for masking. Everything else is neutral grey.

## Review Focus

1. Transparent PNG: transparency survives, and the fill doesn't drag in dark edges. (Tasks 2, 3)
2. Phone photo with a rotation tag: opens upright, saves upright. (Task 3)
3. Mark touching or running past the image edge: no crash, no black pixels. (Tasks 1, 2)
4. Mark covering the whole image: a clear message, never a blank result. (Task 2)
5. Not an image, damaged, or far too large: a clear message, and the current work is kept. (Task 3)

---

### Task 1: Marks and undo

**Files:** Create `src/masks/mask.ts`, `src/masks/edits.ts`, `src/masks/history.ts`. Test: `tests/unit/masks.test.ts`

**Produces:**
- `interface Mask { width: number; height: number; data: Uint8Array }` (0 keep, 255 remove)
- `type Point = { x: number; y: number }`
- `type Edit = { kind: 'box'; from: Point; to: Point } | { kind: 'stroke'; points: Point[]; radius: number; erase: boolean }` (image pixels)
- `renderMask(width, height, edits: readonly Edit[]): Mask`
- `maskBounds(mask): Rect | null` with `Rect = { x, y, width, height }`
- `interface History { done: readonly Edit[]; undone: readonly Edit[] }`, `emptyHistory`, `add(h, e)`, `undo(h)`, `redo(h)`

- [ ] Failing tests: box works dragged in any direction; box past the edge is clipped; stroke has round ends of the given radius and no gaps between far-apart points; eraser clears only where it passes; later marks win over earlier erasing; bounds are tight, null when empty; undo then redo restores; a new mark clears redo; undo on empty is safe.
- [ ] Watch them fail, implement, watch them pass, commit.

### Task 2: Fast mode

**Files:** Create `src/engine/fast-fill.ts`, `src/engine/repair.ts`. Test: `tests/unit/repair.test.ts`, `tests/fixtures/synthetic.ts`

**Consumes:** `Mask`, `maskBounds`.
**Produces:**
- `type Pixels = { width: number; height: number; data: Uint8ClampedArray }` (an `ImageData` fits)
- `repair(image: Pixels, mask: Mask, opts: { mode: 'fast'; signal?: AbortSignal; onProgress?: (fraction: number) => void }): Promise<Pixels>`. Phase 2 widens `mode` to include `'best'`.
- `class NothingToRepairFrom extends Error`

Method: average known pixels down a pyramid, fill back up, then smooth inside the mask only. Colours are weighted by alpha.

- [ ] Failing tests: flat colour restored exactly; gradient restored to at least 40 dB inside the mask; pixels outside the mask identical; input not modified; transparent surroundings stay transparent with no dark edge; mark on a corner is filled; fully covered image rejects with `NothingToRepairFrom`; empty mask returns equal pixels; aborted signal rejects with `AbortError`; 1000 x 1000 mark finishes under 2 s.
- [ ] Watch them fail, implement, watch them pass, commit.

### Task 3: Open, remove and save

**Files:** Create `src/image/open.ts`, `src/image/remove.ts`, `src/image/save.ts`. Test: `tests/unit/image.test.ts`, `tests/e2e/image.spec.ts`

**Produces:**
- `openImage(file: Blob & { name?: string }): Promise<Opened>` with `Opened = { canvas: HTMLCanvasElement; name: string; type: OutputType }`
- `type OutputType = 'image/png' | 'image/jpeg' | 'image/webp'`; `sniffType(bytes: Uint8Array): OutputType | null`
- `class OpenError extends Error { reason: 'unsupported' | 'damaged' | 'too-large' }`; limit 50 million pixels
- `removeMarked(source: HTMLCanvasElement, edits: readonly Edit[], signal?: AbortSignal): Promise<HTMLCanvasElement>`
- `encode(canvas, type): Promise<Blob>` (JPG and WebP quality 0.95; JPG on white), `canEncode(type)`, `outputName(name, type)`, `save(blob, name): Promise<'saved' | 'cancelled'>` (share sheet on touch-first devices that can share files, otherwise download)

- [ ] Failing unit tests: type is read from the bytes, not the file name; output names (`photo.jpg` to `photo-clean.png`, no extension, several dots).
- [ ] Failing browser tests: rotated JPG opens upright; transparent PNG keeps its alpha; saved PNG has the original size and identical pixels outside the mark; text file, damaged file and oversized image each give their own message.
- [ ] Watch them fail, implement, watch them pass, commit.

### Task 4: View maths

**Files:** Create `src/ui/view.ts`. Test: `tests/unit/view.test.ts`

**Produces:** `interface View { scale: number; x: number; y: number }`, `fit(image: Size, stage: Size, padding: number): View` (never enlarges past 1:1), `zoomAt(view, factor, at: Point, image, stage): View` (range: fit x 0.5 to 16), `pan(view, dx, dy, image, stage): View` (image can't be lost off-screen), `toImage(view, p): Point`, `toStage(view, p): Point`

- [ ] Failing tests: the point under the cursor stays put while zooming; limits hold; round trip `toImage(toStage(p))`; a sliver of image always stays reachable.
- [ ] Watch them fail, implement, watch them pass, commit.

### Task 5: Editor

**Files:** Create `index.html`, `src/main.tsx`, `src/ui/{app,stage,controls,icons}.tsx`, `src/ui/styles.css`. Test: `tests/e2e/editor.spec.ts`

**Behaviour:**
- Start: one main action, "Choose an image"; drop anywhere; paste anywhere.
- Mark: Box, Brush, Eraser, Move; brush size; undo, redo; zoom in, zoom out, fit; main action "Remove watermark", disabled until something is marked, with the reason shown.
- Result: before/after divider with a labelled slider; format choice; main action "Save image"; "Keep cleaning" (continue from the result); "Back to marks".
- Replacing an image with unsaved work asks first.
- Touch: one finger draws, a second finger cancels that stroke and zooms or pans; a magnifier shows the spot under the finger.
- Keys: R box, B brush, E eraser, H move, `[` `]` size, Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y, `+` `-` `0`. With the picture focused: arrows move a crosshair, Enter starts and ends a mark, Esc cancels.
- Phone: picture on top, controls at the bottom inside the safe area. Short landscape: controls at the side. 900 px and wider: side panel.

- [ ] Failing browser tests: full journey by file, drop and paste; undo and redo by button and key; keyboard-only journey; two-finger gesture leaves no stray mark; unsaved-work question; error message for a bad file.
- [ ] Watch them fail, implement, watch them pass, commit.

### Task 6: Every screen size and the size budget

**Files:** Create `tests/e2e/layout.spec.ts`, `scripts/check-size.mjs`.

- [ ] Failing tests at all listed sizes, both orientations, in each of the three states: no sideways scroll; every control fully on screen and at least 44 x 44 px; picture area at least 40% of a phone's height in portrait. Dark and light contrast at least 4.5:1.
- [ ] `npm run build` fails if the first load is over 500 KB compressed.
- [ ] Watch them fail, fix, watch them pass, commit.

### Final

- [ ] Unit, browser, type and size checks all pass. Fresh-context code review. Hand over with the user's checklist.

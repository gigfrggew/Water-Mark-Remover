# Watermark Remover Web App: Phased Plan

## Context

You want a lightweight web app that removes watermarks and logos from images and videos, keeps HD quality, works online and offline, and has no usage limits. You chose the on-device approach: the AI model downloads once and runs in the browser. You then asked for research into the leading apps, any better features added without disturbing the core, and a phased plan where **each phase starts only after you have tested and approved the previous one**. It must also install and work on Android, iOS, Windows, Mac and other systems, and fit every phone size.

`D:\WaterMarkRemover` is empty, so this is a new project.

## What the leading apps do, and what we take from them

Big vendors mostly upload your file and process it on their own servers, then charge by credits. That is why they have limits. Their internal designs aren't public; this comparison uses their own product pages. ClearPix is the closest to our approach: it runs in the browser and publishes how it works.

| Feature | Who has it | Our app |
|---|---|---|
| Manual brush or box | Dewatermark, Media.io, HitPaw | Core (Phase 1) |
| AI repair for images | All | Core (Phase 2) |
| Works offline, no upload, unlimited | Not offered by the upload-based sites | **Core, our advantage** (Phase 3) |
| Video removal | Vmake, HitPaw, WatermarkRemover.io (2 min max) | Core (Phase 4) |
| Short preview before the full video | Vmake (first 5 s) | Core (Phase 4) |
| **Automatic detection** | Dewatermark, Vmake, HitPaw | **Added** (Phase 5) |
| **Moving watermarks** | Vmake, HitPaw | **Added** (Phase 5) |
| **Protect zones** (areas never to touch) | Vmake | **Added** (Phase 5) |
| **Batch with ZIP download** | Dewatermark (50 images), Vmake (30 videos) | **Added** (Phase 6) |
| **HD upscale** | Pixelbin | **Added, images only** (Phase 6) |
| Paste from clipboard | Dewatermark | **Added** (Phase 1) |
| **Resume an interrupted video** | Not seen on the pages reviewed | **Added**, because videos can be slow on your PC (Phase 4) |

**Left out on purpose:** accounts, credits and cloud GPUs (they break "unlimited" and "offline"); PDF and paste-a-link import (links to other sites are usually blocked by browsers without a server); video upscaling (far too slow on a normal PC); removing hidden AI-origin marks such as SynthID or C2PA.

## Works on every device

One web app covers all systems, so there are no separate Android, iOS or Windows versions to build.

| Device | How it installs | Images | Video |
|---|---|---|---|
| Windows, Mac, Linux, Chromebook (Chrome or Edge) | Install button | Full | Full |
| Mac (Safari) | File > Add to Dock | Full | Full |
| Android (Chrome, Edge, Samsung Internet) | Install button | Full | Short clips |
| iPhone and iPad (iOS 26 or newer) | Share > Add to Home Screen | Full, if memory allows | Short clips |
| iPhone and iPad (iOS 16.4 to 18) | Share > Add to Home Screen | Slower: no graphics-chip AI | Short clips, Fast mode first |
| Firefox on Android | Browser menu | Slower | Not available: the browser lacks the video tools |

**How it adapts.** The app checks what each device can do, never its brand or model:
- **Strong device:** AI on the graphics chip.
- **No graphics-chip support:** AI on the processor, slower.
- **Too little memory, or the AI fails:** Fast mode, with a plain explanation. The app must not crash or show a dead button.

**Limits no web app can avoid**
- iPhones close a tab that uses roughly 1.5-2 GB of memory (developer reports, not an Apple figure). The AI runs in a worker that is shut down after use to free memory. **AI mode on older or low-memory phones can't be promised;** Fast mode is the fallback.
- Phones may pause the app when the screen locks or you switch apps. The app keeps the screen awake while working, and videos resume from the last saved point.
- iPhones show no automatic install prompt, so the app shows the steps instead.

**Responsive layout**
- Works from 320 px wide phones up to large monitors, in portrait and landscape, including foldables and tablets.
- Phones get the image on top and a thumb-reach toolbar at the bottom. Desktops get a side panel.
- Touch: one finger draws, two fingers zoom and pan, and a magnifier shows what is under your finger.
- Content stays clear of notches and home bars. No sideways scrolling, and page zoom is never disabled.
- Phones save through the share sheet, so results can go to Photos. Computers use a normal download.

## What "efficient and scalable" means here

No app can be 100% efficient, so these are the targets we test instead:

- **Light:** the page itself is under 0.5 MB compressed. The AI (about 45 MB) downloads once, only when first needed.
- **Scalable:** the site is only static files, and each visitor's device does the work. More users add download traffic, not GPU cost. Cloudflare Pages lists static requests as free and unlimited.
- **Quality:** pixels outside the marked area and its soft edge are unchanged in PNG output. Resolution never changes unless the user asks to upscale.
- **Stable:** cancel responds within 1 second between AI repairs, and long videos never load fully into memory.

**Expected speed on your PC (estimates, not measured):** 5-15 s per AI repair. A 30-second video takes about 1-6 min with a still background, 30-90 min with some movement, and 1¼-3¾ hours with constant movement. Phase 2 shows real image times during normal use, which tells us what to expect before we build video.

## Technology

| Part | Choice | Licence |
|---|---|---|
| App | TypeScript, Vite, Preact (about 4 KB) | MIT |
| AI engine | `onnxruntime-web` 1.31.x: graphics chip (WebGPU) first, processor (WASM) as backup | MIT |
| Repair model | `othytenk/lama-int4-int8`, file `lama_int4_int8_r4.onnx`, 37 MB | Apache 2.0 |
| Text detection | `PaddlePaddle/PP-OCRv5_mobile_det_onnx`, about 5 MB | Apache 2.0 |
| Image upscale | Real-ESRGAN compact model; confirm the exact file and licence in Phase 6 | BSD-3 (code) |
| Video | `mediabunny` 1.66.x with the browser's WebCodecs | MPL 2.0 |
| Tests | Vitest, plus Playwright driving your installed Chrome (its bundled browser can't handle H.264) | MIT / Apache 2.0 |

Avoided because of licences: MI-GAN weights (non-commercial), YOLO11 (AGPL), copying code from `inpaint-web` (GPL). ClearPix's MIT core (`SharksevenRo/browser-watermark-removal`) is a reference for known pitfalls.

## Architecture

```
UI (Preact) -> Mask source -> Repair engine (worker) -> Export
                 |                 |
   drawn / detected / tracked   fast fill / LaMa AI
```

Two fixed seams keep extra features from disturbing the core:

- **`src/engine/repair.ts`**: `repair(image: ImageData, mask: Mask, opts: { mode: 'fast' | 'best', signal: AbortSignal, onProgress }): Promise<ImageData>`. Every feature repairs through this one function.
- **`src/masks/source.ts`**: `MaskSource.maskAt(frameIndex: number, frame: ImageData): Promise<Mask>`. Phase 4 uses a drawn mask. Phase 5 adds detected and tracked masks without editing the video code.

Other main files: `src/engine/{fast-fill,lama,worker}.ts`, `src/models/store.ts` (download, SHA-256 check, saved storage), `src/video/{process,reuse,scene-cut,checkpoint}.ts`, `src/detect/{text,static-logo,track}.ts`, `src/batch/queue.ts`, `src/ui/*`, `src/sw.ts` (offline), `tests/fixtures/` (generated clean and watermarked pairs, so quality can be scored).

`src/device/capabilities.ts` is the one place that decides what a device can do: `detectCapabilities(): Promise<{ ai: 'gpu' | 'cpu' | 'none', video: boolean, install: 'prompt' | 'manual' | 'none' }>`.

Phase 5 and 6 features load only when opened. If one fails, manual removal still works.

## How every phase runs

1. I write a short task list for the phase in `docs/superpowers/plans/`.
2. I build it test-first, then run all tests, **including every earlier phase's tests**.
3. I check it in real Chrome and at phone, tablet and desktop sizes, then give you a link and a short test checklist.
4. **You test it, on your PC and on your phone.** If something fails, I fix it and you test again.
5. The next phase starts **only when you say it passed**. Each approved phase is saved as a git commit and tag, so we can always go back.

Before I install any packages or download a model, I'll name them with their sizes and ask you first.

**Testing on a real phone:** phone browsers allow AI and offline features only on a secure (HTTPS) address. An Android phone can test over a USB cable. An iPhone needs a hosted test link, so I'd ask you to set up the free Cloudflare account at Phase 2 if you want iPhone tests. I'd ask before publishing that link, since anyone who has it could open it.

---

## Phase 1: App and editor (no AI yet)

**Builds:** project setup; open by click, drag-and-drop or paste (JPG, PNG, WebP); zoom and pan; box, brush and eraser; undo and redo; Fast mode; before/after slider; download as PNG, JPG or WebP; a short "only use content you own or may edit" note.

**Design:** calm, neutral grey workspace so colours are judged correctly, one accent colour, system fonts, light and dark. One main action per screen. It must work with a keyboard, with 44 px touch targets. The phone, tablet and desktop layouts are all built here, not added at the end.

**You test:**
- [ ] Open three of your own images each way: click, drag, paste
- [ ] Mark a logo with the box and brush, then undo and redo
- [ ] Fast mode cleans a logo on a plain background
- [ ] The download has the same width and height as the original
- [ ] On your phone: open a photo, zoom, mark with a finger and save it, in portrait and landscape

## Phase 2: AI image removal (the core)

**Builds:** the LaMa model in a background worker; one-time download with progress and file check; cropping around the mark so detail stays sharp; soft edges; large marks handled in overlapping tiles; graphics chip first, with automatic switch to the processor if it fails or gives wrong output; cancel; time taken shown on each result; the device check with its processor and Fast mode fallbacks. If the 37 MB model proves too heavy for phones, I bring you options before Phase 3.

**You test:**
- [ ] Logos on a textured background, text over a photo, and one large mark
- [ ] The result looks natural and the rest of the image is unchanged
- [ ] Repair time on your PC is acceptable
- [ ] The second repair doesn't download the model again
- [ ] The same image on your phone: AI finishes, or it switches to Fast mode without crashing

## Phase 3: Offline and installable

**Builds:** install button on supported browsers and step-by-step install help on iPhone, iPad and Mac Safari; app icons for every system; offline copy of the app and AI; "Ready for offline use" status; update notice that never interrupts work; clear messages for low storage or a broken download, with retry; model stored in parts under 25 MB (the hosting limit).

**You test:**
- [ ] Install it, turn off Wi-Fi, restart the PC, and remove a watermark
- [ ] Turn Wi-Fi back on and confirm it works the same
- [ ] Install it on your phone, turn on airplane mode, and remove a watermark

## Phase 4: Video removal (the core)

**Builds:** MP4, MOV and WebM input; mark once for all frames; 5-second preview; Fast and Best modes; repair reuse while the background is still, compared with the last real repair so errors can't build up; a fresh repair at every scene cut; smoothing against flicker; original audio copied where the format allows; time-left estimate, cancel, and **resume after closing the tab**. The screen stays awake while it works. The first limit is 2 minutes per clip on computers and 30 seconds on phones, raised only if tests allow.

**You test:**
- [ ] A still clip, a moving clip and a clip with scene cuts, 10-30 seconds each
- [ ] Preview matches the final result; sound stays in sync; resolution is unchanged
- [ ] Close the tab halfway, reopen, and resume
- [ ] A 10-second clip filmed on your phone, processed on that phone
- [ ] Decide whether the speed is acceptable in each mode

## Phase 5: Smart tools

**Builds:** automatic detection that **suggests** areas for you to confirm, never removing anything by itself (text detection, plus logos that stay fixed across video frames); protect zones; tracking for moving watermarks, with manual correction.

**Known limit:** detection will miss some logos, especially logo-only marks in single images. The brush always remains available.

**You test:**
- [ ] Auto-detect on ten images and three videos; note misses and wrong picks
- [ ] A protect zone stays untouched
- [ ] A moving watermark is followed through a clip
- [ ] Manual removal works exactly as before

## Phase 6: Batch and HD upscale

**Builds:** up to 50 images in a queue, processed one at a time to protect memory; reuse one marked area across same-size images; one failure doesn't stop the rest; ZIP download; optional 2x upscale for images. Video queue only if Phase 4 speeds make it useful.

**You test:**
- [ ] 20 images in one batch, including one damaged file
- [ ] Upscale a small image and compare it with the original

## Phase 7: Polish and launch

**Builds:** accessibility checks; a full device pass across Chrome, Edge, Safari, Samsung Internet and Firefox, with clear messages where a feature isn't available; performance and memory checks; security review; licence credits page; Cloudflare Pages deployment.

**You do:** create the free hosting account. I ask before anything goes public.

**You test:**
- [ ] The live site on your PC, an Android phone and an iPhone, online then offline (borrow any you don't own)
- [ ] A Mac, if you can borrow one; otherwise Mac Safari is reported as untested
- [ ] The full checklist from every earlier phase

---

## Inputs most likely to break it (each gets a test)

1. **Phone videos** filmed sideways, with variable frame rate or HDR: correct rotation, sync and colours (Phase 4).
2. **Very large photos** (over 24 MP) on 8 GB RAM: finishes or explains the limit; the tab must not crash (Phase 2).
3. **Interrupted model download:** resumes or retries, and never uses a broken file (Phases 2 and 3).
4. **Transparent PNGs and rotated phone photos:** transparency and orientation kept (Phase 1).
5. **Low-memory phones, or a locked screen mid-job:** falls back or resumes, with no lost work (Phases 2 and 4).
6. **Marks touching the image edge or covering most of it:** edges repaired cleanly; a warning when too little is left to work from (Phase 2).

## Verification

- `npm test`: unit tests, plus quality scores on generated clean/watermarked pairs. Pixels outside the mask's soft edge must match exactly in PNG output.
- `npm run test:e2e`: the full journey in installed Chrome, including an offline run and a video export checked for size, length and audio.
- Layout tests at 320, 360, 390, 430, 768, 1024 and 1440 px, portrait and landscape: no sideways scroll, nothing cut off.
- Real phones are the final word. Emulated sizes can't prove touch, memory or install behaviour, so I'll list any device that hasn't been tested.
- `npm run build`: fails if the first page load is over 0.5 MB compressed.
- Your checklist at the end of each phase is the final gate.

## Skills

Your SKILLS repo is a catalogue of links with no runnable skills inside it. I used the matching copies in your local `voltex-skills` marketplace. Following your own rule of one workflow per project, I chose **superpowers** and left out `agent-skills-addy`.

**Used for this plan**
- `superpowers:brainstorming`: requirements and approach
- `superpowers:writing-plans`: phases, tests and risk list
- `mattpocock-skills:codebase-design`: the two seams that protect the core
- `emilkowalski-skills:apple-design`: interface principles
- `emilkowalski-skills:mobile-native`: phone layout, touch and real-device testing rules
- `ui-ux-pro-max`: accessibility and feedback checks (its purple palette was rejected because it would affect colour judgement)

**To use while building**
- Every phase: `superpowers:executing-plans`, `test-driven-development`, `verification-before-completion`; `systematic-debugging` when something breaks; `requesting-code-review` before your test
- Phases 1 and 3: `taste-skill`, `emilkowalski-skills:mobile-native`, `emilkowalski-skills:break-ui`
- Phase 7: `vercel-agent-skills:web-design-guidelines`, `cloudflare:cloudflare`, and `security-audit-skill` (saved but not turned on; I'll ask first)

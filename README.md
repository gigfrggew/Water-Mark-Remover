# Watermark Remover

A lightweight web app that removes watermarks, logos, date stamps and text from pictures. Everything runs in the browser: pictures are never uploaded, there are no usage limits, and the saved file keeps its full width and height.

Only edit content you own or have permission to edit.

**Status:** Phases 1 (editor), 2 (AI repair) and 3 (offline and installable) of 7 are done. Phase 4 (video) is built and waiting to be tested by hand.

**New here?** [The Phase 2 guide](docs/PHASE-2-GUIDE.md) explains how the AI repair works, [the Phase 3 guide](docs/PHASE-3-GUIDE.md) explains offline use and installing, and [the smarter repair guide](docs/SMARTER-REPAIR-GUIDE.md) explains how the real picture comes back, in simple words.

## What works now

- Open JPG, PNG or WebP by click, drag and drop, or paste (up to 50 megapixels)
- Mark with a box or brush, fix with the eraser, undo and redo
- Zoom and pan by mouse, touch or keyboard, with a magnifier under your finger
- Compare before and after, then save as PNG, JPG or WebP
- Layouts for phones, tablets and computers, in portrait and landscape
- Repair with **AI**, which paints what was behind the mark, or **Fast**, which copies matching texture from the picture
- **See-through watermarks are lifted off**, so the real picture under them comes back. Only the thin edges are painted new
- See progress and the time taken, and cancel at any moment
- Clean videos (MP4, MOV, WebM): up to 2 minutes on computers and 30 seconds on phones, with a 5-second preview. The size, timing and sound stay the same
- Give each mark in a video its own start and end, so a banner that shows up halfway doesn't change the rest
- When the camera moves, put the real background back from nearby frames that show it. What no frame shows is repaired and carried along with the picture, so it flickers less
- Stop a video and continue later, even after closing the tab
- Install it like a normal app, and use it without internet once it says **Ready for offline use**

The AI downloads once (41 MB), the first time a mark needs it, then stays on the device. Plain backgrounds never need it. It runs on the graphics chip, or on the processor where that isn't possible. If it can't run or download, Fast mode steps in and the app says why.

**Tip:** for big text, brush over just the letters instead of drawing one box around them. The AI then sees the picture between the letters and repairs it much better. Cover each letter fully: any bit left out stays and can spread.

**How lifting works:** a see-through watermark follows one rule everywhere: `seen = picture x keep + add`. The app learns that rule from the watermark's edges, finds the strokes inside your mark, and turns the rule around. On busy pictures, where most edges are not the watermark's, it tries white and black at every strength instead. If it isn't sure, it changes nothing and repairs the whole mark as before.

**Box or brush:** a box works best on small marks, and on white marks over fairly calm pictures. For a large, tiled or coloured watermark on a busy picture, brush over just the letters. A box would repaint everything inside it. If a letter stays behind, brush over it and remove again.

The code for lifting is in `src/engine/see-through.ts`.

**Limits of lifting:** solid logos have no picture left under them, so they are painted as before. So are spots the watermark pushed to pure white or black. A faint trace can stay where letters and logo overlap. Watermarks with several colours may not be recognised. Large marks take a few seconds longer.

**Videos:** the mark must stay in one place, but it doesn't have to be there all the time: move to the frame where it appears and press **Starts here**, and where it goes press **Ends here**. Outside that time the picture is left alone. The `‹` and `›` buttons move one frame. Fast mode is the default. AI only paints what no nearby frame shows and no earlier repair fits, so it is quick on still backgrounds. On moving ones it is still slow without a graphics chip: up to about 15 seconds for each frame. Try a preview first.

**Known limits:** see-through marks are lifted off pictures only, not videos yet. HDR videos are saved with standard colours, and one unfinished video is kept at a time. One box over a very large area comes out blurry. AI needs a secure address (HTTPS or localhost), so a phone opened through a plain Wi-Fi address gets Fast mode only.

## Run it

You need [Node.js](https://nodejs.org) 22.12 or newer (not 23 or 25), Git and Google Chrome.

```
git clone https://github.com/gigfrggew/Water-Mark-Remover.git
cd Water-Mark-Remover
git checkout phase-4-video
npm ci
npm run dev
```

The first run also downloads the AI model (37 MB) and prepares it, which takes a minute or two.

Open the address it prints. For the finished build, use `npm run build` and then `npm run preview`. Offline use and installing only work there, not in `npm run dev`.

## Test it

| Command | What it does |
|---|---|
| `npm test` | Unit tests |
| `npm run test:e2e` | Browser tests, using your installed Chrome and a stand-in for the AI |
| `npm run test:ai` | Repairs with the real AI, online and offline. Run `npm run build` first |
| `bash scripts/test-all.sh` | Build, unit tests and browser tests (use Git Bash on Windows) |

Stop any running `npm run preview` before the browser tests: Vite allows one preview per project. Some unit tests measure speed, so a busy computer can make them fail.

## Put it online (Vercel)

`vercel.json` holds all the settings, so nothing has to be typed in.

1. Sign in at [vercel.com](https://vercel.com) with GitHub, on the free Hobby plan.
2. Choose **Add New**, then **Project**, and import this repository. Leave every setting as it is and press **Deploy**.
3. From then on, every push to `main` updates the live site. A push to another branch makes a separate preview.

To undo a bad update, open the project's **Deployments** on Vercel and roll back to an earlier one. The Hobby plan is for non-commercial use and includes 100 GB of traffic a month, which is about 2,400 people using the AI for the first time (41 MB each). Above that, Vercel can pause the site.

## Where things are

| Folder | Contents |
|---|---|
| `src/engine` | The repair itself. Everything goes through `repair()` in `repair.ts` |
| `src/models` | Downloading the AI, checking it and keeping it on the device |
| `src/device` | What this device can do |
| `src/offline`, `src/sw.ts` | Keeping the app on the device, updates and installing |
| `src/masks` | Marks, undo history, and splitting marks into areas |
| `src/image` | Opening, cleaning and saving pictures |
| `src/video` | Opening, cleaning and joining videos, and saved progress |
| `src/ui` | The screens, drawing and gestures |
| `scripts` | `prepare-ai.mjs` gets the AI ready to serve; `simplify-model.mjs` makes it load faster; `make-test-videos.sh` makes the test clips |
| `tests` | Unit tests, browser tests and generated test pictures |
| `docs/superpowers` | [The full plan](docs/superpowers/specs/2026-12-31-watermark-remover-design.md) and [the Phase 1 task list](docs/superpowers/plans/2026-12-31-phase-1-editor.md), and [the Phase 2 one](docs/superpowers/plans/2026-12-31-phase-2-ai-repair.md) |

## Carry on from here

`main` holds the approved Phases 1 to 3. `phase-4-video` holds Phase 4. Each phase gets its own branch, and is merged only after it has been tested by hand and approved.

**To approve Phase 4, try these by hand** with clips of 10 to 30 seconds:

- [ ] A clip with a still background, a moving one, and one with scene cuts
- [ ] A mark with a start or end only changes the video during that time
- [ ] The preview looks like the final video
- [ ] The sound is in step, and the width and height are unchanged
- [ ] Close the tab halfway, open the app again and press Continue
- [ ] The speed is acceptable on your computer
- [ ] A clip filmed on a phone

**Left for later**

- `vercel.json` sends the two `Cross-Origin` headers that let the AI use several processor cores. Another host needs the same ones, or the AI is slower without a graphics chip.
- The project is built with Node.js 22, which gets no more updates after April 2027. Move to 24 before then.
- Saved pictures lose hidden details such as date and location, and wide-colour photos are saved as standard colour.
- On iPhone, Save image downloads the file and Share is the second button. The plan wanted the share sheet first.
- Phase 3 was tested by hand on a computer. Installing and airplane mode on a phone are still to be tested, and need a secure (HTTPS) address.
- Video has only been run in Chrome on a computer, not on a phone.
- Not yet run in Safari or Firefox. The Safari install steps are written from the plan, not tried on a real device.
- A browser may still clear saved files when a device runs very low on space. The app then downloads them again.
- The host must not cache `sw.js` for long, or updates arrive late.

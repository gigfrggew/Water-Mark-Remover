# Phase 4 guide: how video works

Mark a watermark once, and the app removes it from every frame. Everything happens on the device, so the video is never uploaded.

## What was added

| Feature | What the user sees |
|---|---|
| Videos | MP4, MOV and WebM: up to 2 minutes on computers, 30 seconds on phones |
| Time for each mark | **Starts here** and **Ends here**, and `‹` `›` to move one frame |
| Preview | 5 seconds from the frame you are looking at, before doing the whole video |
| Real background | When the camera moves, the hidden part is taken from frames that show it |
| Less flicker | One repair is carried along with the picture, instead of a new one for each frame |
| Stop and Continue | Finished pieces are kept, also after closing the tab |

## The whole journey

```mermaid
flowchart TD
  A[Read the next frame] --> B{Is a mark there at this time?}
  B -- No --> H[Keep the picture of this frame]
  B -- Yes --> C[Look for the hidden pixels in nearby frames]
  C --> D[Still missing: use an earlier repair, moved along]
  D --> E{Still a real gap?}
  E -- No --> G[Smooth the seams]
  E -- Yes --> F[Fast mode or the AI paints the gap]
  F --> G
  G --> H
  H --> I[Encode, and store a finished piece every 2 seconds]
  I --> J[Join the pieces and copy the sound across unchanged]
```

## Words to know

| Word | Meaning |
|---|---|
| **Codec** | The method used to compress a video, such as H.264 |
| **Decode / encode** | Unpack frames into pixels / pack pixels back into a video |
| **WebCodecs** | The browser's own video decoder and encoder |
| **Mediabunny** | The library that reads and writes video files (MPL 2.0) |
| **Muxing** | Putting picture and sound together in one file |
| **Motion tracking** | Finding the same points in two frames, to learn how the picture moved |
| **Affine move** | A move made of shifting, turning, zooming and slanting. Six numbers describe it |
| **Scene cut** | A jump to a different shot. Nothing is ever copied across one |
| **Key** | A repaired frame that is kept, so its repair can be used again |
| **IndexedDB** | A database in the browser. Unfinished videos are kept there |

## How each part works

### 1. A start and an end for each mark
**Files:** `src/masks/timing.ts`, `src/masks/source.ts`

Setting a time is an edit like any other, so undo and Continue work with it. `maskAt()` gives the marks for one moment. Outside its time, a mark is not repaired.

### 2. The real background
**Files:** `src/video/ahead.ts`, `camera.ts`, `motion.ts`, `background.ts`

- `Ahead` reads the video some frames before they are needed, and keeps only the part around each mark. The pictures it keeps may take up to 110 MB, or 50 MB on phones and small computers.
- `Camera` follows the whole picture. Then the area around the mark is followed more exactly.
- `search()` looks up to 45 frames back and ahead. It uses a pixel only if the picture **around** the mark fits in both frames, and mixes up to three frames so that one odd frame can't spoil it.
- A title that stands still over a moving picture is recognised, so it is never copied into the repair.

### 3. One repair, carried along
**Files:** `src/video/spot.ts`, `src/video/seams.ts`

- What no frame shows is painted once and kept as a **key**. Later frames move that painting along with the picture.
- It is used again only while it still fits. When more than a quarter is missing, the AI starts afresh from real pixels only. Otherwise a small mistake would guide the next painting, and grow.
- The AI is slow, so it paints **ahead**: one frame now and one up to 30 frames later, as far as the picture still fits. The frames between are made from both paintings. If the two differ, only one is used, because a mix would show both at once.
- Where the picture changes fast, the paintings are closer together, down to every third frame. A frame that still doesn't fit gets its own painting.
- `hideSeams()` evens out the steps between pieces that come from different frames.

### 4. Sound, size and saved progress
**Files:** `src/video/process.ts`, `mux.ts`, `parts.ts`

- The sound is **copied, not encoded again**, so it stays exactly the same.
- A piece is stored after every 2 seconds of video. Stopping loses very little.
- The result is written to a file on the device where the browser allows it, so a long video doesn't have to fit in memory.

## A smaller AI was tried

MI-GAN was ten times faster than the AI used here, but less exact on 12 of 14 test spots, and it drew things that were never there. It was left out. The numbers are in [the Phase 4 plan](superpowers/plans/2027-01-01-phase-4-video.md).

## How it is tested

The unit tests use small made-up films whose real background is known, so the repair can be compared with the truth. The browser tests clean real video files and check the frames, size, sound, timing and Continue.

## Good to know

- **Fast is the default for videos.** AI needs up to about 15 seconds for each frame it paints without a graphics chip, so moving videos take many minutes.
- Where no frame shows the background, the repair is a guess. Soft patches can be seen on busy, moving pictures.
- Things that move on their own, such as a sliding gate, are harder than a moving camera.
- The mark must stay in one place on the screen. See-through marks are lifted off pictures only, not videos.
- Not tried yet: video on real phones, Safari and Firefox.

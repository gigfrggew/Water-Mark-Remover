# Phase 4: Video Removal Implementation Plan

**Goal:** Mark a watermark once and remove it from every frame, keeping sound, length and resolution.

**Spec:** `docs/superpowers/specs/2026-12-31-watermark-remover-design.md`

## Constraints

- One new package: `mediabunny` 1.66.8 (MPL 2.0), which reads and writes video files. It loads only when a video is opened.
- Every frame is repaired through `repair()`. Pictures work exactly as before.
- The video is read and written piece by piece, never held whole in memory.

## Tasks

- [x] **Open:** tell videos from pictures by their contents, check length and codec, show any frame for marking.
- [x] **Reuse:** repair again only when the surroundings of the mark change, always compared with the last real repair.
- [x] **Process:** read, repair, encode, and copy the sound across untouched.
- [x] **Saved progress:** keep finished pieces and the video on the device; continue after a stop or a closed tab.
- [x] **Screen:** frame slider, 5-second preview, AI or Fast, time left, Stop and Continue, before and after.
- [x] **Checks:** still, moving and multi-scene clips, a sideways phone clip with uneven frame times, WebM, sound, resume.

## Decisions

- Fast is the default for video, because AI on a moving video can take hours on a small computer.
- The result is MP4 (H.264) for MP4 and MOV, and WebM for WebM.
- Sideways phone videos are saved upright. HDR videos are saved in standard colour, and the app says so.
- One unfinished video is kept at a time.

## Better results, step by step

Each step is tested by hand and approved before the next one starts.

- [x] **4A, time per mark:** each mark has a start and an end, and frames outside that time are not repaired. What is red on a frame is what will be removed from it. Setting a time is an edit like any other, so undo and resume work with it.
- [x] **4B, real background:** follow the camera and take the covered pixels from nearby frames that show them, never across a scene cut.
- [x] **4C, one repair carried along:** repair a spot no frame shows once, move that repair with the picture, and redo it when it stops fitting.
- [ ] **4D, a smaller AI:** compare MI-GAN with the current AI, and keep it only if it is faster and looks as good.

# Phase 3: Offline and Installable Implementation Plan

**Goal:** The app opens and repairs pictures without internet, and installs like a normal app.

**Spec:** `docs/superpowers/specs/2026-12-31-watermark-remover-design.md`

## Constraints

- No new packages. Phases 1 and 2 keep working exactly as before, also where offline use isn't possible.
- First page load stays under 500 KB. The AI is still downloaded only when needed or asked for.
- An update never interrupts work, and never breaks a tab that is still open on the old version.

## Tasks

- [x] **App copy:** `src/sw.ts` keeps the page's own files. The build writes the list of files into it.
- [x] **AI copy:** `src/models/store.ts` also keeps the AI library, can download everything ahead of use, and keeps the old AI until a new one is complete.
- [x] **Screen:** status, "Save for offline use", progress, Cancel, clear messages and "Try again" on the start screen.
- [x] **Install:** button where the browser offers it, steps in Safari, icons and manifest.
- [x] **Updates:** a notice on the start screen only.
- [x] **Checks:** browser tests against a real server that is switched off, plus one offline run with the real AI.

## Decisions

- "Ready for offline use" appears only when the page and the AI are both on the device. Where the AI can't run, the page alone is enough.
- The list of AI files is replaced only after every new part has arrived, so a half-finished update never costs the working copy.
- The service worker keeps the previous version's files as well, for tabs still open on it.

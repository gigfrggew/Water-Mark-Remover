# Phase 3 guide: how offline use and installing work

After one visit, the app opens and repairs pictures with no internet, and it can be installed like a normal app.

## What was added

| Feature | What the user sees |
|---|---|
| Save ahead of time | **Save for offline use (41 MB)**, with progress, Cancel and Try again |
| Status | **Ready for offline use**, only when everything needed is on the device |
| Installing | An **Install app** button in Chrome and Edge, written steps in Safari |
| Updates | "A new version is ready", on the start screen only |

## Words to know

| Word | Meaning |
|---|---|
| **PWA** (Progressive Web App) | A website that can be installed and can work offline |
| **Service worker** | A script that sits between the page and the network and can answer requests itself |
| **Cache Storage** | Browser storage for whole files, used by the service worker and by the AI store |
| **Web app manifest** | A JSON file with the app's name, icons and colours. Browsers need it to install the app |
| **Precache** | Saving a fixed list of files ahead of time |
| **Origin** | Address plus port. `localhost:5173` and `localhost:4173` have separate storage |

## Two separate copies

```mermaid
flowchart LR
  P[Page] -->|asks for app files| S[Service worker]
  S --> A[(Cache: app-VERSION<br/>page, code, icons)]
  S -->|only if not saved| N[Internet]
  P -->|AI files| M[AI store]
  M --> B[(Cache: ai<br/>model, engine, library)]
  M -->|only if not saved| N
```

They are separate because the app is small and changes often, while the AI is large and rarely changes. Updating the app doesn't download the AI again.

## How each part works

### 1. Saving the app
**Files:** `src/sw.ts`, `vite.config.ts`, `src/offline/app-copy.ts`

- After a build, the `list-files` plugin in `vite.config.ts` writes the list of files and a version into `sw.js`. The version is a hash, so any change gives a new one.
- **install:** saves every file on the list. If one fails, the whole version is dropped.
- **activate:** removes old copies, but keeps the previous one for tabs that are still using it.
- **fetch:** answers from the saved copy first, and uses the network only if the file isn't there.

This is why offline use needs `npm run build`: `npm run dev` has no finished list of files.

### 2. Saving the AI
**File:** `src/models/store.ts`

- `saveForOffline()` downloads only the missing parts and checks each one's SHA-256 hash.
- The list of AI files is replaced **last**. If an update stops halfway, the old AI still works.
- Problems are told apart: `DownloadFailed` (connection) or `CannotKeep` (no space, or storage is blocked).

### 3. Updating safely
1. The browser finds a changed `sw.js` and saves the new version in the background.
2. The new version **waits**. The start screen shows "A new version is ready".
3. **Update now** sends the message `update`. The new service worker calls `skipWaiting()` and the page reloads.

Nobody loses work, because an open picture is never reloaded.

### 4. Installing
**Files:** `src/offline/install.ts`, `public/manifest.webmanifest`

- Chrome and Edge send a `beforeinstallprompt` event. The app keeps it and uses it when the button is clicked.
- Safari has no such event, so the app shows the steps instead.

### 5. The screen
**File:** `src/ui/offline.tsx`

`useOffline()` holds the state, and `OfflinePanel` shows it. A download carries on while you edit a picture.

## How it is tested

`tests/e2e/offline.spec.ts` starts a real web server and then **switches it off**, which is a true loss of connection. It covers offline repair, damaged downloads, a full device, updates in two tabs, and installing. `npm run test:ai` also repairs one picture with the real AI and no connection.

## Good to know

- A browser can clear saved files when the device is very low on space. The app then downloads them again.
- Offline use needs a secure address: HTTPS or localhost.
- Not tried yet: real phones and Safari.

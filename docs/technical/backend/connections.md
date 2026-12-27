---
covers: [src/web/server.ts, src/renderer/src/webApi.ts, src/renderer/src/platform.ts, src/main/index.ts, src/main/ipc.ts, src/preload/*, vite.web.config.ts, electron.vite.config.ts]
---

# Connections

The window calls `window.api`. Its contract is `Api` in `src/shared/types.ts`.

## Browser version

`platform.ts` installs `webApi` when nothing else has provided `window.api`. Each call becomes a POST to `/api/<method>`, handled by `projectServer`, a Vite plugin.

`npm start` builds the app and serves the result. `npm run dev` serves the source files, which reload when they change. React is several times slower there, enough to feel while typing.

The server protects the user's files:

- It listens only on this computer.
- It refuses requests without the `X-Research-Assistant` header or from another origin, so other websites cannot use it.
- A project must be a folder directly inside the projects folder.
- A request may be at most 200 MB.

`RA_PROJECTS_DIR` sets the projects folder and `PORT` the port.

## Desktop version

`src/preload/index.ts` provides `window.api` and forwards calls to `registerIpc`. The window is sandboxed and has no access to Node. `src/main/index.ts` lets it save before it closes.

The desktop version has only been partly tested, and only on Windows. It encrypts the keys, see [AI checks](ai.md#settings).

## Adding an action

Add it to `Api`, `src/web/server.ts` and `webApi.ts`, then to `ipc.ts` and the list in `src/preload/index.ts`.

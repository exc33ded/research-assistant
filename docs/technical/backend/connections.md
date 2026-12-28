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

It asks for a folder for each new project (starting where the last one is) and for each export. It encrypts the keys, see [AI services](ai-services.md#keys).

`npm run electron:pack` makes `dist/Research-Assistant-Setup.exe` with electron-builder, set up under `build` in `package.json`. Only the packages that the main process loads are in `dependencies`, because those are packed; what the window uses is already in its build. `tests/desktop.mjs` uses the packaged app: create, write, export, restart, and with `RA_TEST_PDF` also the search by meaning. `extraFiles` puts `LICENSE` and `COMMERCIAL-LICENSE.md` next to the app, so that everyone who gets it also gets its license. The installer is not signed, and it is only tested on Windows 11.

`src/main/updates.ts` looks for a newer GitHub release at each start with electron-updater, downloads it, and installs it when the app closes or the user presses **Restart now**. The window closes, and so saves, before the installer starts. `Updates.tsx` shows the state. For each release, raise `version` in `package.json`, run `npm run electron:pack`, and attach all three files from `dist`: `Research-Assistant-Setup.exe`, its `.blockmap` and `latest.yml`. Without `latest.yml`, no app finds the release.

## Adding an action

Add it to `Api`, `src/web/server.ts` and `webApi.ts`, then to `ipc.ts` and the list in `src/preload/index.ts`.

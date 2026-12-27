# Stage 1: Projects, Editor, PDFs, BibTeX and Manual Citing

**Goal:** a usable writing app: create a project, add PDFs, get correct BibTeX, write LaTeX, cite with `@`, and export for Overleaf. No AI yet.

**Spec:** `docs/superpowers/specs/2026-12-25-research-assistant-design.md`

**Contract:** `src/shared/types.ts`. All parts are built against it, in parallel. Changing it requires telling the coordinator.

**Stack:** Electron, electron-vite, React, TypeScript, CodeMirror 6, PDF.js, MiniSearch, Vitest, Playwright.

**Browser first (user decision, 2026-12-25):** the app runs in a browser through a small local server (`src/web/server.ts`, `src/renderer/src/webApi.ts`, `npm start`). The window and storage code are shared. Electron is connected after the browser version works.

## Work split

Each owner edits only the listed files.

| Part | Files | Verify |
|---|---|---|
| 0. Scaffold (coordinator) | `package.json`, `tsconfig.json`, `electron.vite.config.ts`, `src/shared/types.ts` | Install succeeds |
| 1. Main process | `src/main/index.ts`, `src/main/project.ts`, `src/main/ipc.ts`, `src/preload/index.ts`, `src/preload/api.d.ts`, `tests/project.test.ts` | Create, save, reopen, import and export on a temporary folder; crash-safe writes; path escapes rejected |
| 2. Bibliography | `src/main/bibliography.ts`, `src/shared/bibtex.ts`, `src/shared/title.ts`, `tests/bibliography.test.ts`, `tests/bibtex.test.ts` | BERT found by DOI, by arXiv ID and by title; "Spectrum-BERT" rejected; unique cite keys |
| 3. PDFs | `src/renderer/src/pdf/*`, `tests/pdf.test.ts` | Text and page numbers correct from a real PDF; scan detected; search finds the right passage |
| 4. Editor | `src/renderer/src/editor/*`, `tests/editor.test.ts` | Citation labels, `@` picker and LaTeX round trip unchanged |
| 5. Window (coordinator) | `src/renderer/index.html`, `src/renderer/src/main.tsx`, `App.tsx`, `styles.css`, `tests/app.spec.ts` | Real app: create, add PDF, cite, export |

## Interfaces between parts

```ts
// src/shared/bibtex.ts
interface BibEntry { type: string; key: string; raw: string; fields: Record<string, string> }
parseBib(text: string): BibEntry[]                 // raw keeps the original text
setKey(raw: string, key: string): string
makeKey(authors: string[], year: string, title: string, taken: Iterable<string>): string  // devlin2019bert
mergeBib(existing: string, owned: { key: string; bibtex: string }[], previouslyOwned: string[]): string
// keeps entries the app does not own exactly as the user wrote them

// src/shared/title.ts
titleSimilarity(a: string, b: string): number      // 0 to 1
isSameTitle(a: string, b: string): boolean

// src/main/bibliography.ts
identify(firstPagesText: string, metadataTitle: string, fetchFn?: typeof fetch): Promise<BibCandidate | null>

// src/renderer/src/pdf/extract.ts
extractPdf(bytes: Uint8Array, paperId: string): Promise<{ passages: Passage[]; firstPagesText: string; metadataTitle: string; pageCount: number; searchable: boolean }>

// src/renderer/src/pdf/search.ts
createSearch(passages: Passage[]): { search(query: string, limit?: number): { passage: Passage; score: number }[] }

// src/renderer/src/pdf/PdfViewer.tsx
PdfViewer(props: { bytes: Uint8Array; page: number; highlight?: string; onClose(): void })

// src/renderer/src/editor/Editor.tsx
Editor(props: { projectDir: string; initialText: string; papers: Paper[]; onChange(text: string): void; onOpenPaper(paper: Paper): void })
```

## Order

1. Coordinator: scaffold and contract.
2. Parts 1 to 4 in parallel, each with its own tests.
3. Coordinator: window, then the full test set and a real run of the app.
4. Independent review, fixes, then docs and README sync.

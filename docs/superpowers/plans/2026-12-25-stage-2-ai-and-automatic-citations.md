# Stage 2: Automatic Citations

**Goal:** when the user pauses, new or changed sentences are checked with one AI request, strong matches from their PDFs are cited, and every citation can be traced to a page and quote.

**Spec:** `docs/superpowers/specs/2026-12-25-research-assistant-design.md`

## Decisions (2026-12-25)

| Topic | Decision | Why |
|---|---|---|
| Embeddings | `bge-small-en-v1.5`, on the user's computer, together with keyword search | On 20 claims from 3 papers a supporting passage was in the top 12 for 20, against 16 for keywords alone |
| Vector database | None. One file of vectors per paper, compared exactly | About 8 ms for 100 papers, 86 ms for 1,000. `src/main/search.ts` is the only place to change if that stops being enough |
| Passages per request | At most 8 a sentence and 24 a request (the spec said 12) | Requests are limited, not length |
| Existing sentences | Checked only when the user presses "Check whole draft" | Opening an imported draft must not use up a day's requests |
| AI checks | Off until turned on | Free models may keep what they are sent, so the user must choose |
| Key | `OPENROUTER_API_KEY` in `.env` | Entering it in the app comes with the desktop version, which can encrypt it |

## Parts

1. `src/main/search.ts`: index and search. Verify: finds passages by keyword and by meaning; works without the model.
2. `src/main/ai.ts`: settings, limits, one request per check, reply and quote checks. Verify with a fake AI service.
3. `src/renderer/src/editor/sentences.ts`: sentences and fingerprints. Verify every row of the spec's edit table.
4. `src/renderer/src/editor/reviewer.ts`, `review.ts`: when to check, inserting citations, highlights, hover cards.
5. `ReviewPanel.tsx`, `AiDialog.tsx`, `Workspace.tsx`: list, settings, source pages. Verify in the real app with a fake AI, then once with a real model on public text.

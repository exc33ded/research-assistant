# Research Assistant: Design

Date: 2026-12-25
Status: awaiting user review

## Purpose

A desktop writing app for research papers. The user writes. The app cites from the user's own PDFs, shows exactly where each citation came from, and points out unclear writing, missing citations and grammar problems. It is a reviewer, not a writer: it never supplies replacement prose.

## Decisions made

| Topic | Decision |
|---|---|
| Platform | TypeScript throughout. Built and used in a browser with a local server first, then wrapped as an Electron desktop app for Windows |
| Writing format | Real LaTeX, with citations displayed as labels such as `[Devlin 2019]`. The Text view hides the commands |
| Citing from the user's PDFs | Automatic when the match is strong; suggestion otherwise |
| Manual citing | Type `@` and pick a paper |
| Paper mentioned but not in the library | Flag it and look it up online; user chooses Add, Later or Ignore |
| Review timing | Automatic on pause, plus an Analyze button; automatic part can be turned off |
| Analyze | Guidance only, no replacement sentences |
| AI access | User's own key for OpenRouter or another OpenAI-compatible service |
| Full paper discovery | Out of scope, see `docs/FUTURE_WORK.md` |

## Project folder

```
<project>/
  paper.tex         the draft
  references.bib    kept in sync with the library
  papers/           PDFs
  .assistant/       search index, citation sources, sentence cache, ignored items
```

One `.tex` file per project in v1. An existing `.tex` and `.bib` can be imported. Export copies `paper.tex` and `references.bib` for upload to Overleaf.

## Components

Each part can be tested without the others.

| Part | Does | Uses |
|---|---|---|
| Project store | Opens, saves and autosaves projects; atomic writes | Node file APIs |
| PDF library | Extracts text per page, splits it into passages, searches them | PDF.js, MiniSearch |
| Bibliography | Finds DOI, arXiv ID or title; fetches BibTeX; writes `references.bib` | Crossref, arXiv, doi.org |
| Editor | LaTeX editing, citation labels, highlights, hover cards | CodeMirror 6 |
| Grammar | Local checks with LaTeX hidden | harper.js |
| Change tracker | Decides which sentences need an AI check | none |
| AI client | Sends requests, validates replies, enforces limits | Official `openai` SDK with a configurable `baseURL` |
| Quote checker | Confirms a quote exists in the PDF text | none |
| Paper lookup | Finds a named paper and its abstract | OpenAlex, arXiv; Semantic Scholar optional |

## Adding a PDF

1. Extract text page by page. If there is no text (a scan), tell the user it cannot be searched.
2. Split into passages of roughly 150 words, each remembering its page.
3. Identify the paper by DOI, then arXiv ID, then title. Fetch BibTeX from a database, never from the AI.
4. If the returned title does not closely match the PDF, ask the user to confirm. Until confirmed, the paper is not used for automatic citations.

## Checking sentences

### When a sentence is checked

Text is split into sentences. Each is reduced to a fingerprint that ignores LaTeX citations and comments, extra spaces, capital letters and sentence-ending punctuation. Punctuation inside numbers (`3.5`) is kept.

| Edit | AI request? |
|---|---|
| Full stop, spacing or capital letter changed | No, same fingerprint |
| Citation added or removed | No |
| Paragraph moved, or an edit undone | No, saved result reused |
| Any word or number changed | Yes, that sentence only |
| New sentence | Yes, that sentence only |
| New PDF added | Yes, for sentences that still have no source |

A changed word is always rechecked, however small, because `now` to `not` reverses the meaning.

Results are saved in `.assistant/` and survive restarts. Because a sentence can become unclear when its neighbours change, Analyze ignores saved clarity results and rereads the full selection.

### One request per check

1. Wait until the user has paused for 3 seconds and the changed sentence is complete.
2. Gather every changed sentence in the paragraph.
3. Search the PDFs locally, by words and by meaning, for the best passages: at most 8 a sentence and 24 in total.
4. Send the changed sentences, the paragraph for context, and those passages in **one** request.
5. The reply lists, per sentence: whether it is unclear and why; whether it needs a citation; which passage supports it, the exact quote and whether the support is strong or partial; and the full title of any specific work mentioned but not cited.

### Turning the reply into highlights

A citation is inserted automatically only if all of these hold:

- the AI rates the support as strong;
- the quote is found in the stated passage, after normalising spaces, ligatures and line-break hyphens;
- the paper's BibTeX is confirmed;
- the sentence has not changed since the request was sent;
- the user has not removed or ignored that citation there before.

A quote that is not found is discarded. A partial match becomes a suggestion. A claim with no match is marked "citation needed".

Automatic citations are marked as new until reviewed, and each can be undone in one step.

## Analyze

Works on the selection or the whole draft. It returns comments, each tied to a sentence or paragraph, about order, missing pieces, clarity, unsupported claims, uncited works and awkward grammar. Each comment states the problem and how to approach fixing it. The prompt forbids replacement sentences.

Long drafts are split by section to fit the chosen model, with an outline of the whole paper included in each request. The number of requests is shown before it starts.

## Paper lookup

1. The AI supplies the full title of the work the user mentioned.
2. Search OpenAlex, then arXiv. Accept only a close title match, never simply the first result.
3. Show title, authors, year, abstract and link. If no abstract is available, say so.
4. **Add** inserts the citation and BibTeX, marked "not verified against a PDF". **Later** keeps the highlight and lists it. **Ignore** hides that mention permanently.

Only the title is sent to these services. The user can turn each source on or off and add keys.

## AI access

### Key and identity

There are no accounts and no server. Each installation uses the key its owner enters, so usage and billing belong to that person. No key is ever shipped with the app. The key is encrypted with Electron `safeStorage`, stays in the main process, and is never written to a project folder or log.

### Models

- Settings hold a service address, a key and a model name. OpenRouter is the default service.
- For OpenRouter, the model list is loaded from its public models endpoint, with a "free only" filter. Any model name can also be typed.
- Two choices: a model for automatic checks and a model for Analyze. They may be the same.
- **Test** sends one small request to confirm that the model works and follows the reply format.
- Models with structured output support receive a JSON schema. Others receive the format in the prompt. All replies are validated either way.

### Staying within limits

OpenRouter's free models allow 20 requests a minute and 50 a day, or 1,000 a day after buying at least $10 of credit. Failed requests also count.

- The SDK's automatic retries are turned off (`maxRetries: 0`), because each retry would use up a request.
- One request at a time. Edits made meanwhile are combined into the next one.
- The app counts requests and shows how many remain. The daily limit is editable.
- The last 10 requests of the day are reserved for Analyze and manual checks.
- On a rate-limit reply, automatic checks pause until the stated reset time. There is no rapid retrying.
- An invalid reply is retried once, then reported.

### Privacy

The draft text being checked and the matching passages are sent to the chosen service. PDFs are not uploaded. A "no data retention" switch asks OpenRouter to use only zero-retention providers. It is on by default, and the app explains when it makes a chosen model unavailable.

## Screen

- Left: projects and papers. Centre: editor. Right: Analyze comments and the Later list. Bottom: AI status and requests remaining.
- Red: unclear. Orange: citation needed. Blue: grammar. Green: new automatic citation. Each has a distinct underline so colour is not the only cue.
- Hovering over a citation shows the paper, page and quote. Clicking opens the PDF at that page.

## Failure behaviour

- No internet, no key or no requests left: writing, grammar, PDF search and manual citing keep working.
- AI failures appear in the status bar and never change the draft.
- PDF text is treated as untrusted. AI replies can only refer to passages the app supplied and cannot trigger any other action.

## Testing

Automated tests: fingerprints for every row in the edit table, LaTeX hiding with correct positions, quote checking, title matching, citation insertion and undo, and limit handling with a fake AI service.

Accuracy set: about 50 sentences with known correct papers, including some with no correct paper. Run it per model to measure how often automatic citations are right. This decides whether a model is trusted to cite automatically.

## Changes made while building stage 3 (2026-12-26)

- **Word export** was added: a `.docx` file with real Word citations, in IEEE or APA style.
- **Automatic citations wait** until the cursor has left the paragraph, so the text being written never moves. They are not in the undo history. Undoing a sentence removes its citation.
- **Colours:** spelling and grammar are red wavy lines under words, as in other programs. Unclear sentences are red too, with a light background and a straight line.
- **Analyze** sends the whole draft or selection in one request. It is not split by section, and the number of requests is not shown first, because it is always one. It uses the same model as the checks. No requests are reserved for it.
- **Grammar** uses Harper 3.2.0, with 17 of its rules switched off for papers.

## Text view added after stage 3 (2026-12-26)

For people who do not know LaTeX. The draft is shown as a normal document, and the file stays real LaTeX.

- **One file, two views.** The Text view only draws the LaTeX in another way, so switching converts nothing and loses nothing. It is the default, and the choice is remembered.
- **Typing cannot break the LaTeX.** Special characters are escaped, and a command is never left without its end.
- **Formulas** are edited visually with MathLive.
- **Tables and figures** are previews, and are edited in the LaTeX view for now. (Changed below.)

## Settings, look and a complete editor (2026-12-26)

- **Settings** has the AI key, the models and a test. Nothing is sent before the user has saved them.
- **Look:** light and dark mode, focus mode, text size and an outline. The reasons are in `docs/technical/frontend/look.md`.
- **Everything a paper needs has a button** in the Text view: styles, alignment, kinds of lists, formulas, images, tables, references, links, footnotes, code, an abstract, a table of contents and page breaks. The LaTeX view is only needed for what the app does not know, such as merged cells.
- **A tour** shows each part once, when a project is first opened.
- **Not included:** a preview of the finished pages, which needs LaTeX on the user's computer.

## Build order

1. Projects, editor, PDFs, BibTeX, manual citing, import and export
2. AI settings, change tracker, automatic citations, hover-to-source
3. Grammar and Analyze
4. Paper lookup

Each stage gets its own implementation plan and is usable when finished.

## Known limits

- The quote check proves that the text exists, not that it supports the claim. The user must review automatic citations.
- Free models that answer carefully need about half a minute per check, and more when they are busy.
- Free models vary in quality and availability.

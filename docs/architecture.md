# Architecture

## Overview

Research Assistant is a single-page app that talks to a small server on the same computer. The server keeps each project as ordinary files in a folder and looks papers up online. A desktop (Electron) version shares almost all of the code.

## Diagram

```mermaid
flowchart LR
  window[App window] -->|browser version: requests| server[Local server]
  window -->|desktop version: messages| desktop[Electron main process]
  window --> grammar[Spelling and grammar]
  server --> storage[Project storage]
  desktop --> storage
  server --> lookup[Paper lookup]
  desktop --> lookup
  storage -->|reads and writes| files[(Project folder)]
  storage --> word[Word export]
  lookup -->|title, DOI or arXiv ID| arxiv[arXiv]
  lookup -->|title or DOI| crossref[Crossref and doi.org]
  lookup -->|title| openalex[OpenAlex and Semantic Scholar]
  server --> checks[AI checks]
  desktop --> checks
  checks --> search[Search on this computer]
  search --> storage
  checks -->|sentences and passages| ai[OpenRouter or another AI service]
  checks -->|nothing of the user| catalog[models.dev]
  checks -->|the same, instead| programs[Claude Code, Codex or OpenCode]
  server --> zotero[Zotero connection]
  desktop --> zotero
  zotero --> storage
  zotero -->|references and PDFs| library[Zotero on this computer]
```

## Parts

- **App window:** everything the user sees. It owns the text being edited and reads the PDFs, so PDF text extraction happens here. See [workspace](technical/frontend/workspace.md), [editor](technical/frontend/editor.md), [Text view](technical/frontend/text-view.md), [inserting](technical/frontend/inserting.md), [pasting](technical/frontend/pasting.md), [look and settings](technical/frontend/look.md) and [PDFs](technical/frontend/pdf.md).
- **Spelling and grammar:** runs inside the window, in a worker, and sends nothing anywhere. See [grammar](technical/frontend/grammar.md).
- **Local server and Electron main process:** two ways of offering the same set of actions to the window. See [connections](technical/backend/connections.md).
- **Project storage:** the only part that touches project files. See [storage](technical/backend/storage.md).
- **Word export:** turns the draft and its references into a `.docx` file. See [Word export](technical/backend/word.md).
- **Paper lookup:** finds the published record and BibTeX for a PDF, and papers that the draft names but the project does not have. See [paper lookup](technical/backend/paper-lookup.md).
- **Zotero connection:** adds the references of a project to a folder in the user's Zotero, without copies. See [Zotero](technical/backend/zotero.md).
- **Search:** finds passages in the user's PDFs by words and by meaning. It runs on the user's computer. See [search](technical/backend/search.md).
- **AI checks:** the only part that talks to the AI service. It holds the keys and the limits, and checks every quote. See [AI checks](technical/backend/ai.md), [AI services with a key](technical/backend/ai-services.md), [AI programs on this computer](technical/backend/ai-programs.md) and, for what the user sees, [review](technical/frontend/review.md).

## How a request flows

Adding a PDF:

1. The user chooses a PDF. The window sends it to storage, which copies it into the project.
2. The window extracts the text, page by page.
3. The window sends the first pages' text and the PDF's own title to paper lookup.
4. Paper lookup asks arXiv and Crossref, and returns the best match and whether it is sure.
5. The window sends the details and text to storage. If the match is sure, storage gives the paper a cite key and adds it to `references.bib`. If not, the user is asked to check it first.

Citing by itself, once the user has set up the AI:

1. The user pauses. The window finds the new and changed sentences of a paragraph.
2. AI checks asks search for matching passages, and sends them with the sentences in one request.
3. Quotes that are not in the passages are thrown away.
4. The window marks the sentence. If the support is strong, it adds the citation once the user has left the paragraph.

When the sentence names a paper that is not in the project, the window asks paper lookup for its title and shows what was found. It is added to `references.bib` and cited only when the user says so.

Asking for advice with **Analyze** is one request with the headings and sentences of the draft. The answer is a list of points, each tied to a sentence.

## Design decisions

- **Browser first, desktop second.** The browser version is easier to work on. Both use one contract, so the window does not know which it is running in.
- **Plain files, no database.** `paper.tex` and `references.bib` can be opened in any editor and uploaded to Overleaf as they are. The cost is that the app has to notice when another tab or program changes them.
- **The draft is real LaTeX.** The Text view hides the commands, but the file always holds the LaTeX itself, so there is nothing to convert for Overleaf or when switching views. The cost is that every edit in the Text view has to be checked so that it leaves valid LaTeX.
- **A cite key never changes once given.** The draft may already use it.
- **An unsure match is never cited silently.** A wrong reference is worse than a question.
- **Careful rather than instant AI answers.** Checks run while the user goes on writing, so the model is given time to reason, up to a limit.
- **Nothing moves while the user writes.** New marks wait for a pause, and automatic citations wait until the cursor has left the paragraph.
- **Few requests.** A sentence is asked about only once, even if its punctuation changes. Spelling, grammar and search run on the user's computer, so they need no requests.
- **Advice, never wording.** The AI's replies have no field for a new sentence, and advice that contains one is dropped.
- **No vector database.** Comparing every passage is fast enough for hundreds of papers, and leaves nothing to install.

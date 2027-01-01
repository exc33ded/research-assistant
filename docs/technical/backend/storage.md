---
covers: [src/main/project.ts, src/main/references.ts, src/shared/bibtex.ts, src/shared/types.ts]
---

# Storage

`src/main/project.ts` is the only code that reads or writes project files. It does not depend on Electron.

## A project folder

| Path | Holds |
| --- | --- |
| `paper.tex` | The draft |
| `references.bib` | The references. The user may add their own entries |
| `papers/` | The PDFs |
| `figures/` | The images added in the app |
| `.assistant/library.json` | Each paper's details |
| `.assistant/passages.json` | The text of the PDFs |
| `.assistant/vectors/` | The index for search by meaning |
| `.assistant/review.json` | Results of AI checks, the last advice, and what the user ignored |
| `.assistant/zotero.json` | The project's folder in [Zotero](zotero.md), and the item of each reference |
| `.assistant/backups/` | Earlier drafts |

## Rules

- **Writes are crash-safe.** A file is written under a temporary name and then renamed.
- **One task at a time per project.** `inOrder` queues them.
- **`saveTex` checks before it writes.** It returns false, and writes nothing, if the file holds a text the caller does not know.
- **Text must be UTF-8.** Anything else is refused, since saving it again would lose letters.
- **Damaged lists are set aside,** not overwritten.

## Papers and references

A paper's id comes from its content, so the same PDF is never added twice. A paper gets its cite key when it is first confirmed and keeps it.

`addEntry` adds a work without a PDF to `references.bib`, see [paper lookup](paper-lookup.md).

`referenceOf` turns an entry without a PDF into what the window shows: author, year, title and an address. The address comes from the DOI, the arXiv number or the `url` field, in that order. Only `https` addresses are kept, since the file may come from someone else. The Word export reads names with the same code.

`.assistant/origins.json` says where each of these references came from: a database online, an imported `.bib` file, or Zotero. It is kept apart from `references.bib`, which is exported. For works added before this was recorded, the review still knows the database. Entries that the user typed have no origin.

If `references.bib` already has an entry with the same title, the paper takes over that entry and its key, so existing citations keep working and the work is not listed twice. Removing the paper then removes that entry. `removeReference` removes an entry without a PDF. As there is no recycle bin for it, the old `references.bib` goes to the backups first.

`mergeBib` rewrites only the entries that belong to papers. `protectTitle` adds braces around names such as BERT, which many BibTeX styles would print in lower case.

## Images

`addImage` accepts what LaTeX can use, by how the file starts and not by its name: PNG, JPEG and PDF. It makes a name without spaces or accents, and never overwrites another image. `readImage` finds one, also when the draft leaves out the ending.

## Import

`importDraft` backs up the old draft, adds the imported references, and points `\bibliography` and `\addbibresource` at `references.bib`. It returns notes for the user about skipped keys, a missing bibliography command, and images that the draft shows but the project does not have. `webApi.ts` adds the names of chosen files that were left out.

## Export

`exportDraft` never overwrites anything: `withFreeName` adds a number to the name if it is taken. For Overleaf it writes a folder with the draft, the references and the images that the draft uses. It returns a note about images that are missing or outside the project. For Word see [Word export](word.md).

---
covers: [src/renderer/src/editor/Editor.tsx, src/renderer/src/editor/latex.ts, src/renderer/src/editor/citations.ts, src/renderer/src/editor/completion.ts, src/renderer/src/editor/editor.css]
---

# Editor

`Editor` wraps CodeMirror. The document is the LaTeX itself, in both views. The LaTeX view shows it as it is, with colours. The [Text view](text-view.md) hides the commands. `viewSlot` holds the extensions of the current view, so switching keeps the document, the undo history and the marks.

CodeMirror stores lines without their endings. A draft with Windows line endings gets them back when `onChange` is called, so positions in the editor differ from positions in such a file.

## Reading LaTeX

`latex.ts` has no dependency on the editor.

- `findCitations` finds citation commands and their keys, skipping comments and verbatim text.
- `isFullCitation` is false for commands that print only part of a reference or nothing, such as `\citeauthor` and `\nocite`. These count as uses of a paper, but are not shown as labels.
- `isProse` says whether a citation would work at a position.
- `insertCitation` returns the change that cites a key. It goes before a sentence's full stop and joins a neighbouring citation, unless that one has a page note.

## Labels and hover cards

`citationLabels` replaces each full citation with a label. In the LaTeX view, the one at the cursor is shown as LaTeX. In the Text view it stays a label (`hidesLatex`). It gets its data from two facets: `libraryPapers` (papers with PDFs) and `libraryReferences` (works that are only in `references.bib`). Both get a label with the author and year. A click opens the PDF, or the page online when there is no PDF. A key in neither is shown as missing. In the Text view, the References part of the draft lists the cited works and where each came from. A missing one has red words and no line, since a wavy line means spelling. When the source of a citation is known, its card shows the page and quote. The card closes when the PDF opens, so that it does not cover the marked quote. See [review](review.md).

## The @ picker

`completeCitation` offers papers, and then references without a PDF, after `@` and inside the braces of a citation command.

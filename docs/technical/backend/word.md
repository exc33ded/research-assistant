---
covers: [src/main/word/*, src/shared/latexText.ts, src/shared/lists.ts]
---

# Word export

`texToWord` turns the draft and its references into a `.docx` file, and returns notes about everything it left out or changed. It uses the `docx` package. It touches no files itself: `exportDraft` in `project.ts` gives it a function that reads images.

## How it reads the draft

It walks through the LaTeX once and builds the document. It does this twice, because a `\ref` may point to something further on.

Accents and symbols are read by `src/shared/latexText.ts`, which the [Text view](../frontend/text-view.md) uses too.

Theorems, sections, lists and references get the numbers LaTeX gives them. Two things are not imitated: `\numberwithin` and `\appendix`, which change the numbers. Only `\numberwithin` is left out without a note.

Lists keep their kind of number, their first number and their own marks (`lists.ts`). Alignment and page breaks are kept, and `\tableofcontents` becomes a table of contents that Word fills in when its fields are updated. A table with more than eight columns gets smaller letters, because Word would otherwise break its numbers in the middle.

Commands without a match in Word are never dropped silently. Their text stays, is highlighted, and is listed in the notes with its line number. Commands that only change the layout are listed together.

A draft can come from someone else, so nothing in it may freeze or stop the app. Brackets and environments are matched in one pass, and there are limits on nesting, on how far macros may grow and on the width of table cells. A normal paper takes well under a second. Drafts made to be slow, such as one with 20,000 figures, took up to 13 seconds.

An image must be a PNG, JPEG or GIF file inside the project folder. `readInside` checks this on the path itself before it touches the disk: on Windows, only looking at a path such as `//server/file` sends the user's login to that server. It then checks where links lead.

## Citations

Each citation is a real Word citation, tied to a source in the file's own source list, so Word can change the style or update the reference list. `toSource` chooses the kind of source for which Word prints the most fields. Names from `@string` are filled in, and an entry with `crossref` gets the missing fields from its parent.

The styles on offer are in `src/shared/wordStyles.ts`, which the menu, the check of the format and the export all use. Each names what stands in the text for a citation: a number, the author and the year, or only the author.

Word's styles set some limits:

- APA is the 6th edition, Chicago the 16th and MLA the 7th. There is no Vancouver.
- MLA prints no year. `\citet` is therefore the plain name, followed by a citation only for a page, or for the title when two works have the same authors. Otherwise Word would print empty brackets. `\citeyearpar` becomes plain text.
- Harvard prints "s.l.:s.n." for a missing place and publisher, and no DOIs.
- The IEEE style prints no DOIs, and ignores text before or after a citation, so that text is placed beside it.
- `\citealp` and `\citealt` cannot leave out the brackets, except in IEEE, so they become plain text.

`noteUnprinted` compares the references with the finished list and names the details that the style leaves out.

`finish` corrects what `docx` 9.21 writes differently from Word. It depends on the exact output of that version, so the version is pinned. After an upgrade, open an export in Word and update its fields: the numbers and the reference list must not change.

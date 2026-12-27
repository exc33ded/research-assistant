---
covers: [src/renderer/src/editor/grammar.ts, src/renderer/src/editor/prose.ts]
---

# Spelling and grammar

`languageMarks` checks the draft with [Harper](https://writewithharper.com) (`harper.js`), in a web worker on the user's computer. Nothing is sent anywhere.

## From LaTeX to text

Harper does not read LaTeX. `paragraphs` in `prose.ts` gives each paragraph as it is printed, with the position of every character in the draft, so that a mark lands on the right word.

- A formula becomes `X` and `\citet` becomes `Smith`, to keep the sentence whole.
- `gaps` holds the places where something printed was hidden, such as a citation. Formatting such as `\emph{...}` leaves no gap.

Captions are checked too, which the AI does not do. Headings and footnotes are not checked.

## When it checks

Harper is loaded at the first pause, not when the draft opens, because it is a 20 MB file. After half a second without typing, new and changed paragraphs are checked one by one, those on the screen first. Results are kept by the text of the paragraph.

While the user types, marks only disappear. New ones wait for a pause. A word at the cursor is not marked, and in an unfinished sentence only spelling is.

## Fewer false alarms

Harper is made for everyday English. Three published papers (17,600 words) gave 31.5 false alarms per 1,000 words, and 7.8 after these filters:

- `OFF` lists 17 rules that are wrong or unwanted in papers. They are switched off by name, so `harper.js` is pinned to one version.
- Anything that touches a stand-in is dropped. So is anything but spelling next to a gap.
- Words with a digit or a capital inside, such as `wav2vec` and `BLEU`, are not spelling mistakes.
- Words from the titles and authors of the user's papers are known.
- A small letter at the start of a list item is fine, since the items often go on with the sentence above.

It is not a full proofreader: it found 9 of 16 planted mistakes.

## Fixing

The card opens on hover, or with `F8`. A fix is one undo step. No fix is offered when it would remove a command inside the marked words.

Ignored words and the kind of English are kept in the browser's storage, for all projects.

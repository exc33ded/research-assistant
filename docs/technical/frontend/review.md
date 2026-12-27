---
covers: [src/renderer/src/editor/sentences.ts, src/renderer/src/editor/reviewer.ts, src/renderer/src/editor/review.ts, src/renderer/src/ReviewPanel.tsx, src/renderer/src/AiSwitch.tsx, src/renderer/src/Legend.tsx]
---

# Review

## Which sentences are checked

`splitSentences` finds the finished sentences of the draft and gives each a fingerprint that ignores citations, comments, formatting, spacing, capitals and punctuation outside numbers. Headings, tables, captions, footnotes and the preamble are skipped. Formulas count as part of a sentence.

`Reviewer` keeps every result by fingerprint, so a sentence is asked about only once, even if it is moved or an edit is undone.

- Three seconds after the last edit, it sends new and changed sentences, one paragraph and at most four sentences at a time, one request after another.
- When the user ends a paragraph with a new line, it is checked at once.
- If the user starts typing again, it goes on with the paragraphs the cursor is not in. In a simulation this cut the wait after pasting nine paragraphs and typing on from 99 to 18 seconds. Two or three requests at a time, or a longer pause, did not help.
- When a draft is opened with more than 40 unchecked sentences, these wait until the user presses **Check whole draft**, so that an imported draft does not use up a day's requests. With fewer, they are checked like new ones. After **Stop checking**, the rest wait again.
- After a failure nothing more is sent until the next pause in typing. The failed sentences wait until the user asks or changes the AI, except when the service was busy.
- When a paper is added, sentences that still need a source are checked again, except those the user has cited or ignored. They keep their marks until then.

## What happens with an answer

A citation is inserted only when the answer arrives, the support is strong with a quote that was found, the paper is confirmed, the sentence is unchanged and has no citation yet, and the user has not ignored it. A citation the user removes therefore does not come back.

An added citation moves the words after it. So it waits in `ready` until the cursor has left the paragraph or the editor has lost focus. A card or the review list does not count as leaving: the citation would replace the button the user is pressing. Until then the sentence is listed as a possible source. If the citation changes the height of the text above the cursor, `citeQuietly` scrolls by the same amount.

Automatic citations are not in the undo history, so undo takes back only what the user did. Each one is followed through all edits in `addedCitations`, with the depth of the undo history at the time it was added. When an undo goes back past that point and the citation's sentence is gone, `undone` removes the citation as well. Otherwise it would end up in the sentence before. Redo brings the sentence back, and the citation follows. `undone` runs in the same step as the undo, so a second undo cannot come in between.

Everything else becomes a `ReviewItem`: unclear, citation needed, a named paper that is not in the project, one that is only in `references.bib`, possible source, a paper that may disagree, or cited for you. The warning about disagreement is also shown for sentences the user cited. They are shown in the editor and listed in `ReviewPanel`, which offers the same actions by keyboard.

An edited sentence loses its marks until it has been checked again.

## Citing once

A sentence needs no citation of its own when the AI says that it states nothing specific (`again` is false), and one of these is true:

- It names a work that an earlier sentence cites or asks a citation for.
- It goes on with the sentence before it in the same paragraph (`continues`), and that one has a source or asks for one. If it names a different work, this does not count.

`covered` works this out from the whole draft each time. The answers are kept by sentence and say nothing about what is cited now, so when the first citation is removed, the next sentence asks for one.

Results from before the AI was asked about this have no `again`. Those that ask for a citation are checked once more when the project is opened.

## Signs and cards

Each look has one meaning, which `Legend` explains. A sentence gets up to two signs at its end (`signOf`): `?` for what is about a citation, and `!` for a warning. The sentence itself has no line or background, because several of those in one place could not be told apart. It is colored only while its card is open. A wavy line is always spelling or grammar.

The signs have their own cards (`cardField`, `cards`). CodeMirror's `hoverTooltip` closes a card as soon as the pointer is over other text, and the way from a long sentence to its card often leads over the sentence before. A card now closes 400 ms after the pointer has left both the sign and the card. After a click it stays until `Escape`, a click elsewhere, or a change to the text. New answers from the AI leave an open card alone, unless they are about its sentence.

`hoverTooltip` is still used for citations the app added, because their card belongs to the one of the citation label.

The signs are CSS characters, so they are not part of the text that is copied. They stand before the cursor position at the end of the sentence, since text typed there comes after them, and `review-end` keeps them on the row of the last letter.

## Named papers

When the AI gives the title of a work that is neither among the papers nor in `references.bib`, `lookUp` asks [paper lookup](../backend/paper-lookup.md) for it, one title at a time. What it finds is kept in the review by title, so it is asked for only once. A title that was not found is tried again when the project is next opened.

`add` puts the work in `references.bib` and cites it, as a normal step that can be undone. Undoing takes away the citation and leaves the entry. **Ignore** hides the title for good, and the citation mark of that sentence.

## Analyze

`analyze` sends the headings and numbered sentences of the draft, or the selected sentences when there are two or more, in one request. `numbered` makes that text. It leaves out comments, and writes `[cited]` in place of citations.

The answer is kept in `review.json`. Each point is tied to the fingerprint of its sentence, so it can still be found after other edits. When the sentence itself has changed, the point says so.

## Changing the AI

`AiSwitch` in the panel shows which AI is in use and who gets the text. It offers only what the user has saved in the settings and can still use, plus the levels of the present model, which it asks for when it opens. New services are added in the settings, because those say who may keep the text.

It is in the panel and not in the top bar because the user needs it when checks have stopped, and the panel is where that is explained. While they are paused, the **Review** button says **Paused**. The choices are buttons, not radio buttons: there the arrow keys would change the company that gets the text.

## Speed

Each version of the text is split into sentences only once, and `splitSentences` keeps the result for paragraphs that did not change. In a draft of 30,000 words this takes 7 ms, not 68. Together with `useMemo` in `Workspace`, no key press blocks the window for more than 50 ms, with spelling and grammar on.

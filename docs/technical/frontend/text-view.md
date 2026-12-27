---
covers: [src/renderer/src/editor/layout.ts, src/renderer/src/editor/textView.ts, src/renderer/src/FormatBar.tsx, src/shared/latexText.ts, src/shared/lists.ts]
---

# Text view

The Text view shows the draft without LaTeX commands. It is a way of drawing the same document: the editor still holds the LaTeX, so nothing is converted when the user switches, and undo, marks and citations carry on. Images, tables, formulas and what else can be put in are described in [inserting](inserting.md).

## Reading the draft

`layoutOf` in `layout.ts` goes through the LaTeX once and returns a `Layout`. It does not depend on the editor.

- `pieces` are parts that are hidden or shown as something else, such as `\%` as "%".
- `pairs` are commands and environments with text inside. Their two ends are only deleted together.
- `blocks` are things shown between the lines: formulas, cards (tables, figures and environments it cannot show as text) and the reference list.
- `breaks` are the line ends on the screen. Other line ends in the file are shown as spaces or not at all.
- `fixed` are the parts every draft needs, such as `\begin{document}`. They cannot be deleted in this view.

The draft is read again after every edit. That takes about 3 ms for 30,000 words of normal text.

## Where the cursor is

Several positions in the LaTeX can look like one place on the screen. `rest` picks one of them, and `step` finds the next place that looks different. The arrow keys use both.

A browser reports text typed inside an empty style as typed just before it. The `guard` therefore trusts the cursor when both places look the same.

The editor (CodeMirror 6.44) can also report the hidden LaTeX below an empty line as typed text. `onlyTyped` cuts it down to what was typed.

## Keeping the LaTeX valid

Every edit by the user goes through `guard`:

- `escapeText` turns what is typed into LaTeX that prints the same, so `5% & more` becomes `5\% \& more`. A typed command is shown as plain text.
- `safeEdit` changes an edit so that no command loses one of its ends, and nothing lands on the line of a heading or list.
- `keepItems` keeps text after `\item` from becoming part of the command. An item that starts with `[` would otherwise turn into a label.
- The editor's own commands that work on whole lines of LaTeX are blocked.

Changes made by the app, such as automatic citations, are let through.

Copied text goes to other programs as plain text. Pasted back into the app, it gets its LaTeX back. Text from other programs keeps its format, see [pasting](pasting.md).

`tests/textView.test.ts` makes thousands of random edits and checks after each that the LaTeX is still whole. `ROUNDS=100-600` runs other rounds than the usual ones.

## Lists

`lists.ts` knows how LaTeX marks the items on each level, and reads the settings of the `enumitem` package: `label`, `start` and `resume`. The Word export uses it too. `toggleList` turns paragraphs into a list, changes its kind or ends it, and loads the package when a setting needs it. `startList` does the same for `- ` or `1. ` typed at the start of a line, as a step of its own, so that one undo brings back what was typed.

The term in a `description` list is a pair of its own, so it can be edited like other text.

## Alignment

`setPlace` puts paragraphs in a `center`, `flushleft`, `flushright` or `quote` environment, or takes them out. Justified text needs none.

## Not included

Environments the app does not know are shown as a card with **Edit in LaTeX**.

---
covers: [src/renderer/src/editor/paste.ts]
---

# Pasting

Programs such as Word put two versions on the clipboard: plain text, and HTML with the format. `paste.ts` reads the HTML. It was checked with HTML that Word and Excel wrote themselves, and with hand-made samples in the form that Google Docs, ChatGPT, Wikipedia and VS Code use.

- `tableIn` returns the table when nothing else was copied. It goes in like one from the **Insert** menu.
- `latexIn` returns LaTeX for everything else, or null when the plain text says the same. Code copied from an editor stays plain that way.

## What is kept

Bold, italic, underlined, code, superscript, subscript, links, headings, lists with their levels, footnotes from Word, tables with their captions, and formulas that a page also holds as LaTeX (as KaTeX, MathJax and Wikipedia do).

- The highest heading that was copied becomes a section. A number typed in front of it is removed, because LaTeX adds its own.
- Word marks list items only with its own style, `mso-list`, so lists are built from that.
- A formula from Word comes as plain text. Word does not put its LaTeX on the clipboard.
- Colors, fonts and pictures inside the text are left out. A picture that is copied alone can be pasted.

`takeFormatted` in `textView.ts` treats the result like text copied inside the app, so it goes through the same guard as every other edit.

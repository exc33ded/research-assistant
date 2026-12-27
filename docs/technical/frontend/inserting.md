---
covers: [src/renderer/src/editor/floats.ts, src/renderer/src/editor/math.ts, src/renderer/src/images.ts, src/renderer/src/Dialog.tsx, src/renderer/src/FigureDialog.tsx, src/renderer/src/TableDialog.tsx, src/renderer/src/FormulaDialog.tsx, src/renderer/src/LinkDialog.tsx, src/renderer/src/CodeDialog.tsx, src/renderer/src/ReferenceDialog.tsx]
---

# Inserting

What the **Insert** menu of the [Text view](text-view.md) can put in. Each window is a `Dialog`, and gives its result to a `put...` function in `textView.ts`, which returns one undo step.

`packagesFor` looks for commands in the new LaTeX that need a package, and `loadPackage` adds the `\usepackage` line when the draft does not have it yet.

## Figures and tables

`floats.ts` writes their LaTeX and reads it back. `readFigure` and `readTable` return null for anything they could not write again without losing something, such as merged cells or two images. Those cards only offer **Edit in LaTeX**. A change replaces only the parts that the window shows, so other options stay.

A caption is a line of text in the draft. The image or table is drawn beside it.

A new table takes the size of the cells that are pasted into it, and columns of numbers go to the right.

New tables use the lines of the `booktabs` package. `fitted` estimates how wide the cells print:

- Long text wraps, in columns with a width of their own.
- A table that is still too wide, or too long for a page, goes in an `adjustbox`, which only shrinks it when it does not fit.

This was checked by compiling the drafts with a LaTeX engine (Tectonic) and looking at the pages. No LaTeX is needed to run the app or its tests.

## Images

`forLatex` keeps PNG, JPEG and PDF as they are, and turns other kinds into a PNG. A phone notes in a photo which side is up, and LaTeX ignores that, so such a photo is saved upright. A file that cannot be read as an image is refused. `addImage` in [storage](../backend/storage.md) puts the file in `figures/`. `imageUrls` finds the images of a draft and draws the first page of a PDF.

## References

`targetsOf` lists the headings, figures, tables and formulas. `putReference` gives the chosen one a label if it has none, and writes `Figure~\ref{...}`.

## Formulas

`FormulaDialog` uses [MathLive](https://mathlive.io), loaded with the first formula because it is large. `putFormula` writes the result, as `$...$` or as an `equation`.

MathLive has commands that LaTeX does not know, such as `\differentialD` for a typed `dx`. `formulaField` switches those shortcuts off, and `latexOf` removes boxes that were left empty. `NEEDS` says which commands need `amsmath` or `amssymb`. The second is not loaded beside a font package that has the same symbols, because LaTeX would stop with an error.

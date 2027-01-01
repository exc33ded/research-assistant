# Future Work

Ideas deliberately left out of the first version.

## Full paper discovery

Recommend relevant papers the user has not thought of, beyond the ones their draft already refers to.

- **Not in v1 because:** it is a much larger feature than looking up a paper the draft already mentions.
- **v1 covers instead:** when the draft mentions something specific (e.g. BERT) whose paper is not in the project folder, the app flags it and may look up that one paper.

## A fixed format for importing a draft

Asked for on 2026-12-27, not built. Today, images chosen with a draft are not imported, only named in a message, of several `.tex` files only the first is used, and any `.tex` text can replace the draft.

- **Accept:** one complete `.tex` file (`\documentclass` to `\end{document}`), any `.bib` files, and the PNG, JPEG and PDF images that the draft shows.
- **A window before the import:** it explains the format, lists each chosen file with what will happen to it, and names images that are missing and text that the draft takes from other files (`\input`). Import only works with exactly one good `.tex` file.
- **Images:** save them with `addImage` and point `\includegraphics` at the new path.
- **Word documents:** say that they cannot be imported, and that text can be pasted from Word.

## Citing references without a PDF from the @ list

`@` and **Cite** offer only papers with a PDF. References without one are listed in the side bar, but cannot be picked there or with `@`.

## Zotero group libraries

Only the user's own library is searched, and folders are made only there.

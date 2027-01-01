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

## More reference styles

Word's own styles are old (APA 6, MLA 7), and there is no Vancouver and no style of a journal.

- **Newer editions, Vancouver and journals:** need a CSL processor and the styles of [citationstyles.org](https://citationstyles.org). Check the licenses first: `citeproc` is AGPL or CPAL, and the styles are CC BY-SA.
- **The chosen style in LaTeX:** only for drafts made in the app, never for an imported one. With an author-year style, `\cite` has to become `\citep`.

## Word citations that stay linked to Zotero

Zotero's plugin for Word keeps its citations in fields of its own (`ADDIN ZOTERO_ITEM CSL_CITATION`). The export could write those, so that the plugin can update them. Not tested, and it needs a CSL processor too, because the field also holds the finished text. Until then, Word gets its own citations, which work without Zotero.

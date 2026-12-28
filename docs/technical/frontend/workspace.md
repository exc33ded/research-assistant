---
covers: [src/renderer/src/App.tsx, src/renderer/src/address.ts, src/renderer/src/Workspace.tsx, src/renderer/src/Icon.tsx, src/renderer/src/References.tsx, src/renderer/src/FindOnline.tsx, src/renderer/src/PaperDialog.tsx, src/renderer/src/errors.ts, src/renderer/index.html]
---

# Workspace

`App` shows the project list, then a `Workspace` for the open project. `Workspace` owns the papers, the draft text and the save state. `PaperDialog` shows and edits one paper's details. The chosen view, Text or LaTeX, is kept in the browser's storage for all projects. Text is the default. Colors, text size, focus mode and the settings window are described in [look](look.md).

The outline on the left comes from `headingsOf`, and is updated when the draft is saved. A click calls `goToHeading` with the number of the heading, because its place may have changed since.

The side bar has a `PaperBox` for the PDFs and one for the works that were found online. Entries of `references.bib` from an imported file, or of unknown origin, get a third box, which starts closed when it has more than ten. `isFound` filters all of them by the words in the search field. `FindOnline` lists what `searchWorks` finds and adds the ones that the user picks with `addWork`. Papers and references both say how often the draft cites them, counted when the draft is saved.

The side bar can be made small, which is remembered for all projects. It then shows its buttons as icons with a word under each, since an icon alone can be hard to guess. It opens by itself during the tour and while PDFs are being added, as their progress is shown there.

## Address

The name of the open project's folder is in the address, after `#` (`address.ts`). So a refresh opens the same project, and Back and Forward work. It is after `#` so that it also works in the desktop version, where the page is a file.

`Start` reads the address when it is shown and when it changes. `Workspace` leaves when the address names something else, by the same `close` as its own button: it saves first. If that fails, the draft stays open and the address is put back.

## Saving

- An edit is saved after a short pause (`SAVE_DELAY`), and also before export, import, going back and closing the tab.
- `flush` runs one save at a time. The first save starts at once, because a closing tab gives no second chance. In the browser version it uses `keepalive`, so that it is finished after the page is gone. Browsers do not allow that for long drafts. There, the question whether to leave the page gives it time.
- `onDisk` lists the texts `paper.tex` may hold: the last confirmed one, plus any whose save failed without an answer. `saveTex` sends the list, and storage refuses to write if the file holds anything else.
- After a refusal, the user picks a version. `keepCopy` puts the other one in the backups first.

## Adding papers

`addPdf` extracts the text, looks the paper up and saves it. It is also used for "Look it up again". A PDF that cannot be read, or a lookup that fails, still gives a listed paper, with the status `unidentified`. One bad file never stops the others. Each PDF is read from the project only when its turn comes, so that a hundred of them are never in memory together.

`preparePapers` indexes papers for search by meaning when a project opens and when papers are added. It starts after the first paper is saved, since looking up the others is mostly waiting, and looks for new ones until none are left. The side bar shows which paper is being read or prepared, and the draft can be edited meanwhile.

## Deleting papers

`removePaper` deletes a PDF from the project, and `removeReference` a work without one. The names of deleted papers are kept in the browser's storage for each project, and given to the editor as `libraryDeleted`, so that a citation can say what is gone. Without a name, it shows the cite key.

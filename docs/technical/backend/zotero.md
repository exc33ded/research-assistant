---
covers: [src/main/zotero.ts, src/renderer/src/ZoteroPart.tsx, tests/fakeZotero.ts]
---

# Zotero

Adds the references of a project to a folder in the user's Zotero, and brings works from that folder into the project. Zotero calls a folder a collection. An item can be in many collections, so a work that is already in Zotero is put into one more, and not copied.

## Rules

- **Only adds to Zotero.** Nothing in Zotero is deleted, and the details of an item that was there are never changed.
- **The project comes first.** The draft, the cite keys, `references.bib` and the PDFs stay in the project, which works without Zotero.
- **When unsure, ask.** A wrong match or a copy in someone's library is hard to undo.

## The connection

The app uses the local API of Zotero at `127.0.0.1:23119`, with no web account. It needs version 10.0.5: older ones can only be read, or write unreliably. The user has to turn the API on in Zotero's settings, and to choose **Always Allow** when Zotero asks. The key from that is kept with [the other keys](ai.md#settings), together with the id of that Zotero.

Zotero turns away requests from web pages, so they come from the main process or the local server.

`RA_ZOTERO_URL` is another address, for tests.

## Is it the same work?

`findItem` compares with all items of the user's own library, in this order:

1. The same DOI or arXiv number. The DOI that arXiv gives to a preprint counts as its arXiv number.
2. The same title, first author and year, if not both have numbers.
3. Only the same title, or a part of it, or an item in the trash: the user is asked. A preprint and its published version end up here.

Of several that are the same, the one in the folder of the project is taken. Otherwise the user is asked.

The answer comes through `decideZotero` and is kept in `zotero.json`. A work that is left out has an empty item key there. An item in the trash cannot be chosen, since the app does not take things out of it.

## Adding

`syncZotero` runs when a project is opened, when its references change, and when the user comes back to the window. It does nothing without a folder, or while Zotero is closed, so what is missing is added later.

`.assistant/zotero.json` holds the id of the Zotero, the folder, and the item of each cite key. It is saved after each work. If the app stops between creating an item and saving, the next run finds the item by its details. The title is kept too: when the user corrects a paper, it is another work and is looked for again.

What the user takes out of the folder in Zotero is not put back. If the folder is deleted, nothing is added until the user chooses one again.

`toItem` turns a BibTeX entry into an item. Zotero refuses fields that a type does not have, so each type has its own list.

Changes to an item are made one at a time. Zotero refuses a change that is based on an old version, but when two arrive in the same few milliseconds, it accepts both, and one is lost.

## Bringing works into the project

`zoteroOthers` lists what the folder holds and the project does not. Nothing comes in by itself: the user ticks the works under **Settings**, **Zotero**.

`bringFromZotero` takes one work. Zotero writes its BibTeX, and `publicEntry` drops the fields that hold something private: notes, tags, the abstract and the path of the file. This matters because `references.bib` goes to Overleaf with the draft. The app makes its own cite key. If the project has the work already, it is only linked.

The PDF is copied into the project, and then read like any other PDF, but its details come from Zotero and are not looked up. A PDF that Zotero keeps only online is not downloaded: the work comes in without it, and the app says so.

## Limits

- Group libraries are not searched.
- All items are read each time something is waiting: about a second for 3,000. A project of 100 works took 13 seconds.
- If the app stops between creating an item and sending its PDF, the item stays without the PDF.

---
covers: [src/main/bibliography.ts, src/main/lookup.ts, src/shared/title.ts, src/renderer/src/LookupPart.tsx]
---

# Paper lookup

## A PDF that was added

`identify` takes the text of a PDF's first pages and the title stored in the file, and returns the matching record with its BibTeX.

1. It tries DOIs found in the text, then arXiv IDs, then a title search in arXiv and Crossref.
2. A match counts as sure only if the record fits what is printed on the first pages.
3. If nothing is sure, the closest match is returned with `confident: false` and the user is asked.
4. For an arXiv record that names a published version, the published one is preferred.

It returns null when nothing was found, and fails when nothing was found and a database could not be reached or was too busy. The user can then try again.

Requests to each database run one at a time with a pause between them. They contain DOIs, arXiv IDs or the title, and a generic app name. When the title stored in the PDF does not match the page, up to three lines from the top of the first page are sent as a guess. The draft is never sent.

## A paper the draft only names

`searchWorks` is the search of the user. It takes any words, a DOI, an arXiv number or a link with one, and returns up to ten works. It asks the next database only when it has fewer than five. Works that are cited often are moved up, because OpenAlex puts a famous paper below others that repeat its name more often.

`findWork` takes a full title, which the [AI checks](ai.md) give, and searches the databases that are turned on, in this order:

| Database | Without a key | With a free key |
|---|---|---|
| OpenAlex | about 100 searches a day, shared by everyone on the same network | about 1,000 a day |
| arXiv | free | |
| Crossref | free, one search a second, and an answer takes about 6 seconds | |
| PubMed, off at first | three requests a second | ten a second |
| Semantic Scholar, off at first | refuses many requests | more reliable |
| CORE, off at first | 100 searches a day by its documentation, but on 2026-12-28 it refused every one. The code follows the documentation and has not seen a real answer yet | 1,000 a day |

Databases that are not in `lookup.json` yet, because it was saved by an older version, stay off. `readLookupKeys` takes the keys from the window, for both versions of the app.

- Crossref always answers with something, so `searchWorks` keeps only works that have every word of the search (`hasAll`).
- PubMed needs two requests: one for the numbers of the articles, and one for their details as XML. It accepts its key only in the address.
- Neither PubMed nor arXiv says how often a work is cited.

- The title has to be the same, apart from capitals and punctuation.
- If no title is the same, the part after the colon is enough when it has four words or more (`isSubtitle`). The AI often gives "Global Vectors for Word Representation" without "GloVe:". Shorter parts, such as "A Survey", fit too many papers.
- Several works can have the same title: "Attention Is All You Need" is also a chapter from 2025. The one with a DOI or arXiv ID that is cited most is taken.
- It returns null when no database has the title, and fails when one of them did not answer.

Only the title is sent. `addWork` runs when the user presses **Add and cite**. It gets the BibTeX from Crossref or arXiv, or makes a simple entry when neither has one, and adds it to `references.bib` with `addEntry`. It returns the details for the label. When the user later adds the PDF, the paper takes over that entry and its key.

`saveLookup` asks a database whether a new key works before it keeps it. The choices are in `lookup.json`, and the keys are kept with [the AI key](ai.md#settings).

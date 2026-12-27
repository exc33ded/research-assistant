---
covers: [src/main/search.ts]
---

# Search

Finds the passages in the user's PDFs that may support a sentence. Everything runs on the user's computer.

- `createSearch` finds passages that share words with the sentence, using MiniSearch.
- `indexPaper` turns each passage of a paper into a vector with `bge-small-en-v1.5`, so that passages with the same meaning can be found. The first time, it downloads the model (34 MB). A paper is indexed once. `papersToIndex` lists the papers that still need it, so that the window can name them and show how far it is. The model runs in a worker thread: it blocks its thread for up to a second at a time, and the main thread of the desktop app also passes on every key and click.
- `createFinder` ranks passages both ways and merges the rankings. It searches confirmed papers only. Papers without vectors, or a model that cannot be loaded, leave the search by words.

Vectors are stored in `.assistant/vectors/`, one file per paper. The file name depends on the text and the model, so a change to either makes a new file.

There is no vector database. Comparing every passage takes about 8 ms for 100 papers and 86 ms for 1,000. If that becomes too slow, this file is the only one that has to change.

On 20 claims written about three papers, a supporting passage was among the first 12 for 16 claims with words only and for 20 with both.

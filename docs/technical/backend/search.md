---
covers: [src/main/search.ts]
---

# Search

Finds the passages in the user's PDFs that may support a sentence. Everything runs on the user's computer.

- `createSearch` finds passages that share words with the sentence, using MiniSearch.
- `indexPaper` turns each passage of a paper into a vector with `bge-small-en-v1.5`, so that passages with the same meaning can be found. The first time, it downloads the model (34 MB). A paper is indexed once. `papersToIndex` lists the papers that still need it, so that the window can name them and show how far it is. The model runs in a worker thread: it blocks its thread for up to a second at a time, and the main thread of the desktop app also passes on every key and click.
- The texts of one batch are padded to the longest, so `indexPaper` sorts the passages by length and sends four at a time. That took half the time of 16 in their own order.
- `finderOf` keeps the finder of the open project until its papers change. Making one for 100 papers takes about a second, which used to stop the desktop app at every check. The index of words is now also built in small steps.
- `createFinder` ranks passages both ways and merges the rankings. It searches confirmed papers only. Papers without vectors, or a model that cannot be loaded, leave the search by words.

Vectors are stored in `.assistant/vectors/`, one file per paper. The file name depends on the text and the model, so a change to either makes a new file.

There is no vector database. Comparing every passage takes about 8 ms for 100 papers and 86 ms for 1,000. If that becomes too slow, this file is the only one that has to change.

Measured on 2026-12-28 with 100 papers of about 125 passages: preparing them takes about 5 minutes, once, and the longest pause of the main thread during a check is 0.1 s (it was 1.1 s). `passages.json` is 6 MB and is written again for every paper, which takes about 0.15 s at that size. That would be the first thing to change for a library of many hundreds.

On 20 claims written about three papers, a supporting passage was among the first 12 for 16 claims with words only and for 20 with both.

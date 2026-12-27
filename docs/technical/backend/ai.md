---
covers: [src/main/ai.ts, src/main/data.ts]
---

# AI checks

`checkSentences` reviews up to a few sentences of one paragraph with a single request to an OpenAI-compatible service, OpenRouter by default. It uses the `openai` package. The user can choose [another service](ai-services.md), or [an AI program on this computer](ai-programs.md), which needs no key.

## One check

1. `createFinder` finds up to 8 passages for each sentence, 24 in all. A sentence that already cites papers is compared with those papers only.
2. One request carries the paragraph, the sentences and the passages, grouped under the titles of their papers. Papers without a matching passage are left out, except scans, which can only be found by their title.
3. `askFor` accepts only a complete answer for every sentence. An unreadable reply is asked for once more. `parse` puts up with a code block, a remark, or one closing bracket too many.
4. `toFinding` keeps a source only if `hasQuote` finds the quote in the passage it is said to come from. Without a quote, a paper named by its title becomes a suggestion, never a sure match. A sentence that names a work in the library is never matched to another paper.
5. `isSure` turns a sure match into a suggestion if the sentence has a number that the passage lacks (also in "10x", "24-layer" or "three", but not in names such as GPT-3), if the quote itself cites someone else's work and the paper is only reporting it, or if the sentence is about the author's own work ("we", "our") and does not name the paper.

`mentions` is the title of the paper behind a method, model or dataset that a sentence names. When that paper is not in the library, the window [looks it up](paper-lookup.md). The prompt has to ask for a title "as you remember it": with a shorter instruction, `nvidia/nemotron-3.5-super-vl:free` gave none for 24 of 24 such sentences, and now it gives the right one for 16. The others are only marked as needing a citation. The tests answer in place of the AI, so they cannot notice this.

`continues` and `again` are for works that were cited before: whether the sentence goes on with the one before it, and whether it should cite its source even so. [Review](../frontend/review.md#citing-once) decides with them. When the model gives no clear answer, the user is asked. Tested twice with `nvidia/nemotron-3.5-super-vl:free` on 16 invented sentences: the first time all were as intended. The second time two more sentences were said to need a source, and none was missed.

The passages come from PDFs, so the prompt tells the model to ignore instructions in them. A reply can only point at passages the app sent, and nothing in it is run.

## Advice

`analyzeDraft` serves the Analyze button. One request holds the numbered sentences of the draft and asks for at most eight points, each with a sentence number, a kind and a piece of advice. It may think more than a check, see [levels](ai-services.md#how-much-a-model-thinks).

The reply format has no field for new wording. `offersWording` also drops any point that quotes four or more words that are not in the draft, or says "write: ...". The explanation of an unclear sentence goes through the same check. Wording without quotation marks can still slip through.

Tested with `nvidia/nemotron-3.5-super-vl:free` on a short draft of 21 sentences with seven planted problems, such as a contradiction, a repeat and claims that go too far. All seven were found in each of five runs, in 22 to 35 seconds. A long draft has not been tested.

## Limits

- The package's own retries are off, because failed requests count towards OpenRouter's daily limit.
- Every request is counted before it is sent, one at a time. Checks stop at `dailyLimit`.
- `checkSentences` refuses automatic checks while they are turned off, in case another tab does not know yet.
- After a refusal (429), or several at once, requests pause for at least a minute, longer after each further refusal, up to 15 minutes or the time the service states.

## Settings

The keys, the settings, the request count and the search model are kept in `.research-assistant` in the user's home folder, or in `RA_DATA_DIR`.

**Service.** `service` says where the AI comes from, and `address` which one when it is `other`. Settings saved before there was a choice are for OpenRouter. `isReady` in `aiStatus` means set up, and with a key if the service needs one.

**Switching.** `settings.json` also holds `choices`: the last saved model and levels of each service. The [Review panel](../frontend/review.md) offers them. The app never switches by itself, because the text would go to another company. Saving ends a pause.

**Nothing is sent until the user has saved the settings once.** Until then `ask` refuses, and `aiStatus` returns `DEFAULTS` as suggestions with `isSetUp: false`. The defaults have to work together: no service offers the suggested model without keeping the text, so `noRetention` is off and the settings say what that means. With `noRetention` on, OpenRouter may use only services that keep nothing.

**Backup.** With a backup model, a request names both in `models`, and OpenRouter turns to the second when the first is busy or down. The reply format and the limit on reasoning are sent only if both models support them.

**Test.** `testAi` sends a made-up sentence and paper with settings that need not be saved, and checks that the answer can be read. It counts as a request. It ignores a pause, and a busy model does not start one. `explain` tells apart a refused key, a model that this key cannot use, a level that the model does not have, and missing credit.

## What a check costs

Measured with `nvidia/nemotron-3.5-super-vl:free`, four sentences a request, on 32 sentences. Of these, 20 can be cited from three real papers. The rest have a wrong number, say the opposite of a paper, name a work that is not in the library, or are about the author's own work. The library held 18 papers, except in the first four rows, where it held three.

| Setting | Time a request | Tokens in / out a request | Wrong citations |
|---|---|---|---|
| No reasoning | 4 to 11 s | | 2 and 3, in two runs |
| No limit on reasoning | 30 s to 3 min | | 0 |
| At most 1,500 tokens of reasoning | 21 to 30 s | | 2 |
| The model may also answer "opposite" | about 25 s | 5,800 / 1,900 | 0 |
| The same, with 18 papers | about 22 s | 6,200 / 1,800 | 1 and 1 |
| Passages of 75 words, not 150 | about 20 s | 3,600 / 1,800 | 1 and 0 |
| Passages grouped by paper, and `isSure` | about 22 s | 3,200 / 1,800 | 0, in three runs |
| **At most 300 tokens of reasoning** | **about 7 s** | **3,200 / 700** | **0, in three runs** |
| No reasoning | about 4 s | 3,200 / 300 | 1 and 0 |

When the user types, most requests hold a single sentence. That was tested too: 32 requests of one sentence gave 9 correct citations and no wrong one, in about 5 seconds each.

The app uses the row in bold. It cited 10 or 11 of the 20 correctly by itself, and suggested 4 or 5 more sources. Six sentences a request saved another quarter of the tokens but made a wrong citation, so the app sends four.

After `isSure` was made stricter, two more runs gave 9 and 10 correct citations and no wrong one.

The set is small, so a wrong citation is still possible. That is why each one is shown for review.

Prompt caching is not used: only the instructions repeat between requests, about 500 tokens, which is below the minimum of most services.

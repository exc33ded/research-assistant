---
covers: [src/shared/services.ts, src/main/services.ts, src/main/keys.ts]
---

# AI services with a key

Any service with the same interface as OpenAI's can do the [AI checks](ai.md). `API_SERVICES` holds the known ones: OpenRouter, DeepSeek, NVIDIA, Kimi, Z.AI, OpenAI and Ollama. `other` is any address the user gives.

## Keys

- **A key belongs to an address** and is only ever sent there. `Keys.services` keeps them by address, and OpenRouter's stays in `Keys.key`, where it was before there was a choice.
- `cleanAddress` accepts `https://`, and `http://` only for this computer. It takes off what is often copied along, such as `/chat/completions`.
- The window can send a key, but `listKeys` gives back only its last four characters.
- `needsKey` is false for Ollama, and for `other`, which may be LM Studio.

The browser version writes keys to `key.json`, as plain text like `.env`. The desktop version writes `keys.bin`, encrypted for the user's Windows account with Electron's `safeStorage`. Until it has saved one, it uses the keys of the browser version. If Windows cannot encrypt, it refuses to save a key. A `keys.bin` that cannot be read is renamed, not replaced. An OpenRouter key added in the app is used before `OPENROUTER_API_KEY` from the `.env` file.

**Checking a key.** `saveKey` keeps a key unless the service refuses it. OpenRouter has `GET /key` for this. The others get a request for a model that does not exist, which costs nothing: they refuse a wrong key before they look at the model. NVIDIA looks at the model first, so it gets the name of a real one (`probe`). Gemini answers a wrong key with error 400, not 401.

## Lists of models

`apiModels` asks the service each time, and keeps the answer for ten minutes. So a new model shows up without an update of the app.

Services other than OpenRouter only give names. The price, the levels of thinking and whether a model knows reply formats come from [models.dev](https://models.dev), a public list that OpenCode uses too. A model that it does not have yet is shown as new, and is offered Low, Medium and High. Without a key most services do not say what they offer, so the public list is shown until there is one. Models that do not answer with text are left out.

## How much a model thinks

`effort` is for checks and `adviceEffort` for Analyze, in the words of the service. Empty means that nothing is sent, and the service decides.

| Service | What is sent |
|---|---|
| OpenRouter, a model with levels | `reasoning: { effort }` |
| OpenRouter, a model without levels, or no level chosen | `reasoning: { max_tokens }`: 300 for checks and 1,500 for advice. Three times as many for Medium, seven times for High (`BUDGETS`). |
| Others | `reasoning_effort` |

For models with a level Low, `suggestEfforts` starts with Low for checks and the next one for advice. The tested free model keeps the token limits it was measured with. Above Low, and for advice, the app waits up to five minutes for an answer, not two.

## Reply format

Outside OpenRouter, the format is also described in the instructions (`inJson`), because some services only promise JSON of any shape. If a service refuses `response_format`, the request is sent once more without it, and `withoutFormat` remembers that until the app is closed. `parse` leaves out what a model thinks aloud between `<think>` tags.

## Ollama

It is always at `127.0.0.1:11434`. Another address can be used with `other`. It gets the reply format for every model, because it holds the model to the format itself, and five minutes for each answer, because the model may have to be loaded first.

**Context length.** [By default](https://github.com/ollama/ollama/blob/main/docs/faq.mdx) it is 4,096 tokens unless the computer has a lot of graphics memory, and a check needs about 3,900. The OpenAI interface cannot change it, so the settings ask the user to.

## Tested

On 2026-12-27, a made-up key was refused with a clear message by DeepSeek, NVIDIA, Kimi, Z.AI, OpenAI, OpenRouter, Mistral, Groq and Gemini. Real answers were only tested with OpenRouter, at the usual level and at Medium, and with Ollama: `qwen3-vl:2b-instruct` answered the test sentence in a readable form in 18 seconds on a GTX 1650. How good its checks are was not measured. **No paid answer from the other services has been tested.** The unit tests use a stand-in service.

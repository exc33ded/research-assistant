---
covers: [src/main/cli.ts]
---

# AI programs on this computer

Instead of an OpenRouter key, the AI checks can use Claude Code, Codex or OpenCode, if the user has installed one and signed in to it. `ask` in `ai.ts` passes the request to `askCli`. What is asked, how answers are checked, and the daily limit stay the same, see [AI checks](ai.md).

## Who may use what

Checked in December 2026.

- **Claude Code:** for the user's own use only. [Anthropic's rules](https://code.claude.com/docs/en/legal-and-compliance) do not permit developers to offer Claude plans in their apps to other people. **Take this option out before sharing the app.**
- **Codex:** OpenAI neither allows nor forbids it in so many words. For an app that is shared, its official way is [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source), which the app does not have yet.
- **OpenCode:** its list has the models of every service the user has added to it, and `provider` says which one runs each. `ModelPicker` shows them in a section for each service, with a tag and a filter. OpenCode's [documentation](https://opencode.ai/docs/zen.md) says that its own free models require OpenCode. They refuse a request without its read tool (“Free usage limit reached”), also when there is quota left, as the user found in another project. So for them, read is on, with every file denied. On 2026-12-27 `deepseek-v4.1-flash-free` answered that way, and could not read a planted file next to its folder. When the free limit really is used up, OpenCode tries again without end, so `run` stops it.

## Safety

The text sent holds passages from PDFs, which could contain instructions. So the programs get no tools where that is possible, and the text goes in through standard input, never as an argument. No shell is used: on Windows, `find` reads what npm's `.cmd` file would start, and starts that.

| Program | How it is kept to answering |
|---|---|
| Claude Code | `--safe-mode` leaves out the user's instructions, hooks and plugins. `--tools ""` and `--strict-mcp-config` leave out the tools. |
| Codex | No commands and no web, and it may only read. It cannot be started without `apply_patch`, `view_image` and two others, so an answer for which one was used is thrown away. |
| OpenCode | An agent with every permission denied (for its own free models, read is on but no file is allowed), without the user's settings and plugins. An answer for which a tool was used is thrown away. |

`ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are not passed on, because Claude Code would use them, and charge for them, instead of the plan. The app's own OpenRouter key is not passed on either.

None of the three keeps the conversation: `--no-session-persistence`, `--ephemeral`, and a database in memory for OpenCode. They run in the empty folder `cli` in the data folder. OpenCode puts about 50 MB of its own there.

## Limits

A program is stopped after two minutes, or five for advice and for levels above Low, with everything it started. When it reports a limit, checks pause for 15 minutes, because the programs do not state the time in a form that can be relied on.

## What is installed, and what it offers

`programStatus` says whether a program is ready, missing, or there but not usable, and why. A ready one comes with the models it offers now and their levels of thinking. None of the questions below reaches a model, so they cost nothing. Answers are kept for ten minutes, unless the user presses **Check again**.

| Program | Question | Good to know |
|---|---|---|
| Claude Code | `initialize`, as a control request on standard input | About 1 s. The answer also holds the user's email address, so only `models` is read. It lists models without a sign-in too, so `auth status` is asked first. **Never use `set_model`:** it sends requests to the user's account. |
| Codex | `model/list` to `codex app-server` | About 1 s. A version that cannot read today's list falls back on the one it was made with, and only says so in its log. The settings then ask the user to update it. Version 0.130 does this. |
| OpenCode | `models --verbose` | 3 to 5 s, and 6 to 14 s with `--refresh`. Without it, the last list is shown and never updated, so the app refreshes it in the background for the next time. |

Claude Code and Codex wait for more questions after they have answered, and Codex sometimes takes ten seconds to close. So `run` stops them as soon as the answer is there.

**Levels** are passed on with `--effort` (Claude Code), `model_reasoning_effort` (Codex) and `--variant` (OpenCode). OpenCode ignores a level that a model does not have. Without a level, OpenRouter's models in OpenCode are held to 1,000 tokens, see below.

## Measurements

Measured on 2026-12-27 with 28 sentences, four a request: 16 that name a paper without citing it, and 12 of which 6 can be cited. One run each, except where it says two.

| Program and model | Papers named | Cited | Wrong citations | Time a request |
|---|---|---|---|---|
| Claude Code, Sonnet | 16 of 16 | 6 of 6 | 0 | 7 s, 9 s at most |
| Claude Code, Haiku | 16 of 16 | 6 of 6 | 0 | 9 s, 16 s at most |
| OpenCode, `nvidia/nemotron-3.5-super-vl:free`, 300 tokens of reasoning | 6 of 16 | 6 of 6 | 0 | 15 s, 21 s at most |
| **The same, 1,000 tokens** (two runs) | **13 and 12 of 16** | **6 of 6** | **0** | **25 s, 99 s at most** |
| The same, 2,000 tokens | 15 of 16 | 6 of 6 | 0 | 41 s, 74 s at most |
| The same, no limit | 16 of 16 | 5 of 6 | 0 | 56 s, one stopped after 2 min |

The app uses the row in bold for OpenRouter's models in OpenCode. Other services in OpenCode have no such limit, and have not been measured.

A smaller comparison through OpenCode on the same day: 16 invented sentences, four a request, one run each. Of these, 8 name a paper, 3 can be cited from the library, 3 need nothing and 2 are vague.

| Model | Papers named | Cited | Weak sources that do not fit | Vague found | Time a request |
|---|---|---|---|---|---|
| `opencode/deepseek-v4.1-flash-free` | 8 of 8 | 3 of 3 | 0 | 2 of 2 | 20 to 50 s |
| `openrouter/nvidia/nemotron-3.5-super-vl:free` | 8 of 8 | 2 of 3 | 2 | 2 of 2 | 21 to 27 s |

DeepSeek also answered **Analyze** (30 s). Nemotron failed there once with “OpenCode reported a problem”, which was not looked into.

Codex 0.130 was run against a stand-in for the AI, which showed that it takes the instructions, the text and the reply format. **It has not been tested with a ChatGPT account.** OpenCode was tested with version 1.19. Version 2 has other settings and has not been tested.

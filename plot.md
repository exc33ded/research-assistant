# Plot of the website

A page that builds a paper while you scroll. Scrolling back takes it apart again.

## Status

- **Online as a trial since 2026-12-27:** https://exc33ded.github.io/research-assistant/ . GitHub publishes the folder `site/` by itself after each upload of the project (`.github/workflows/website.yml`).
- **GitHub has the project without its old history,** because each old commit holds a private email address. The branch `github` on this computer is what is there. Never push `main` itself. To upload the newest state: `git commit-tree main^{tree} -p github -m "..."` with the no-reply address of the account, move `github` to the result, and `git push origin github:main`.
- **The download button is empty.** For now it leads back to the start of this website. Probable target later: the GitHub release page, with a zip. The user still has to decide.
- **The app is for personal use.** The Claude Code option stays in it. Decide about it again before others can download the app, because Anthropic does not let apps offer Claude plans to other people.

## Try it

Open `site/index.html` in a browser. **All seven scenes are built.** All times are at the top of `site/scroll.js`, in screens of scrolling.

## The idea

You are the writer. AI is only a tool. The paper is about this app, with three real sources. The visitor watches one sheet of paper from beginning to end, and at the end it turns out to be the middle of the real app.

The AI never writes on the sheet. It only adds signs and sources, as in the app.

## Scenes

| # | What the words say | What happens on the sheet |
|---|---|---|
| 1 | You are the **writer**. (then **researcher**, **editor**, **boss**) | A blank sheet and a blinking cursor. The word changes with the scroll. |
| 2 | Every word is yours. | The title falls into place. Sentences are typed, letter by letter, at the speed of the scroll. |
| 3 | Your sources fall into place. | Three dots, OpenAlex, arXiv and Semantic Scholar, draw lines to the sheet. Papers fall in along them, and each becomes a citation in its sentence. |
| 4 | AI asks. You decide. | The AI comes in as one small piece and joins the edge of the sheet with a small knock and a faint echo of its own outline. They run by the clock, once, so they go away by themselves and do not come back when the visitor scrolls up. A `?` and a `!` drop in after two sentences, and a card opens. No sentence changes. |
| 5 | Bring your own AI. | Plugs slide in from the side: Ollama on your computer, your own API key, a program you already use. They are plugged in one after the other, and the signs light up. |
| 6 | It was the app all along. | The view moves back. The side bar, the toolbar and the Review panel fall in around the sheet and lock together, each with a small knock and a soft rose light that runs from its whole edge into the paper. All that lands before (title, headings, citations, signs) has a small echo too, in its own color. |
| 7 | Take your paper with you. | The files come up from behind the app: `.tex`, `.bib` and `.docx`. Then the download button. |

## How it looks

The Palatino sheet of the app, its orange `?` and violet `!`. The background is a wine red desk, chosen by the user on 2026-12-27 from five colors. The app in the picture is still green: it gets the same color in its redesign, and then a new picture.

Words are on the left and the sheet is on the right. On a phone or an upright tablet the words are above the sheet, and in scene 6 the view goes along the app, because all of it would be too small to read.

## How it is made

- A folder `site/` with plain HTML, CSS and JavaScript. No library and no build step, so GitHub Pages can show it as it is.
- The scroll position moves the animations, so every scene also works backwards.
- The parts in scene 6 are cut from one real screenshot of the app. After a redesign of the app, only that picture, `site/app.webp`, has to be replaced, and the cuts in `PIECES` if the parts have moved. The middle of the app is the sheet itself, not the picture.
- In the picture, the app had checked this very paper with the free model. The name of that model was replaced by “AI model” and “Your choice” afterwards, as the user asked; nothing else in the picture was changed. The first source was cited by hand, the other two were suggested by the app and accepted. It marked “This makes it better.” as unclear and the last sentence as needing a source. The answers of the model change from run to run: in another run it did not mark the last sentence, so this picture is one of several.
- Visitors who have turned animations off get the same scenes as still pictures, one below the other.

## The sources in the paper

- Bhat et al., [Reactive Writers](https://arxiv.org/abs/2603.10374), 2026
- Lou et al., [AnchoredAI](https://arxiv.org/abs/2509.16128), 2025
- Reimers and Gurevych, [Sentence-BERT](https://arxiv.org/abs/1908.10084), 2019

The formula is how `src/main/search.ts` merges its two rankings.

## Before it is shown to others

- Write the paper in your own words. The page says “Every word is yours”, but this text was drafted by an AI.
- Try Ollama on a real draft. So far it has only answered the test sentence.
- Decide the target of the download button.

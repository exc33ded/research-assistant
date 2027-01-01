# Research Assistant

A writing app for research papers. You write your paper, cite from your own PDFs as you go, and get a LaTeX file and a BibTeX file for Overleaf, or a Word document. You do not need to know LaTeX.

It is an assistant, not a writer: it never writes your paper for you. [See a paper being built](https://exc33ded.github.io/research-assistant/) while you scroll.

[![Watch the demo video: two and a half minutes, with voice and subtitles](docs/screenshots/demo.png)](https://exc33ded.github.io/research-assistant/demo.html)

**[Watch the demo](https://exc33ded.github.io/research-assistant/demo.html)** (2:29): what the app is, and then how to work with it, from an empty page to the export.

Made by [Mohammed Sarim](https://mohd-sarim.me/).

![Writing screen: your papers on the left, your draft in the middle, and on the right what the app cited for you and what to look at](docs/screenshots/writing.png)

- [What it does](#what-it-does)
- [How to run](#how-to-run)
- [Setting up the AI](#setting-up-the-ai)
- [What leaves your computer](#what-leaves-your-computer)
- [If something does not work](#if-something-does-not-work)
- [Working on the code](#working-on-the-code)
- [License](#license)

## What it does

### Write without LaTeX

Write in the **Text** view as in a normal document. The app writes the LaTeX. Press **LaTeX** at the top to edit the commands yourself.

Everything a paper needs has a button: headings, text styles, alignment, many kinds of lists, formulas, images, tables, links, footnotes, code, an abstract, a table of contents, and references such as "Figure 2" that keep the right number. Text from Word, Excel or a web page keeps its headings, bold text, lists and tables when you paste it.

![The Insert menu: images, tables, references, links, footnotes, code and more](docs/screenshots/insert.png)

![Writing a formula: type it the way you would say it, or press the buttons](docs/screenshots/formula.png)

![Making a table: type the cells, or paste them from Excel](docs/screenshots/table.png)

![The same draft in the LaTeX view](docs/screenshots/latex.png)

### Cite from your own PDFs

Add or drop PDFs, and the app looks up their titles, authors and BibTeX (using arXiv and Crossref). Type `@` to cite one. Hover over a citation to see the paper, or click it to open the PDF.

![Citing a paper: type @ and part of a title or author, then pick the paper](docs/screenshots/citing.png)

![Checking a source: hover over a citation to see the page and quote, or click it to open the PDF with the quote marked](docs/screenshots/reading.png)

### Keep your papers in order

The side bar has a box for the papers **on this computer**, which are your PDFs, and one for those **found online**, which have no PDF. The search field looks through both.

Press **Find online** to add a paper without its PDF. Type a title, an author or a topic, or paste a DOI or an arXiv link, and pick from the list. The app can search OpenAlex, arXiv, Crossref, PubMed, Semantic Scholar and CORE. You choose which under **Settings**, **Papers**.

![Finding a paper online: type a few words, and add the ones you want](docs/screenshots/find.png)

Do you use Zotero? Under **Settings**, **Zotero**, give the project a folder there. Papers you add go into it too, and a paper that you already have in Zotero is used again, not copied. You can also bring papers from that folder into the project. This needs Zotero 10.0.5 or newer on the same computer.

Every paper has a **Delete** button. It removes the paper from the project, and your own PDF stays where it is.

### Get checks and advice from an AI you choose

With an AI set up, the app cites from your PDFs while you write and shows the page and quote. A **?** after a sentence means that it needs a citation or that a source was found. A **!** means that it is unclear or that one of your papers may disagree. A paper is asked for where you first use it, and again only for a new claim or number. These are the AI's opinions, and you decide. Point at a sign to see why, or click it to keep its card open. Name a paper you have not added, and the app finds it online, shows what it is about, and cites it if you want.

![A paper you name but have not added: the app finds it, and you decide](docs/screenshots/lookup.png)

The **i** button explains every mark.

![What the marks mean: signs after a sentence, a wavy line for spelling, and lines under citations](docs/screenshots/marks.png)

Press **Analyze** for advice on the whole draft: what is unclear, missing, repeated or claimed too strongly. It tells you what to think about, and you do the rewriting.

![Asking for advice: what a reader takes from your draft, and what to work on](docs/screenshots/advice.png)

### Everything else

- Spelling and grammar mistakes get a red wavy line, with fixes to choose from. This runs on your computer and needs no AI.
- Light and dark mode, five colors, and a **Focus** mode that shows only your text.
- A short tour the first time you open a project. The settings can show it again.
- One folder per project, holding your draft, your PDFs and your references.
- Import an existing LaTeX draft. Export for Overleaf, or to Word with real Word citations in IEEE or APA style.

![Fixing a word: hover over a red wavy line and pick the right spelling](docs/screenshots/spelling.png)

![Focus mode: only your text, with the paragraph you are writing in full strength](docs/screenshots/focus.png)

![Dark mode](docs/screenshots/dark.png)

![The tour shows what each button does](docs/screenshots/tour.png)

Not built yet: a preview of the finished pages. Overleaf shows them after you upload the export.

## How to run

### Install it on Windows

1. Open the [download page](https://github.com/exc33ded/research-assistant/releases/latest) and download `Research-Assistant-Setup.exe`.
2. Open the file. Windows may show “Windows protected your PC”, because the app has no paid certificate. Press **More info**, then **Run anyway**.
3. Choose where to install it. Then open **Research Assistant** from the Start menu.

The app asks where to create each project and where to put each export. Projects from the browser version open with **Open a folder**. The first time you add papers, it downloads a small search model (34 MB). New versions are downloaded by themselves and installed when you close the app.

The other ways are for the browser version, which needs Node.js.

### In your browser

You need:

- [Node.js](https://nodejs.org) 22.12 or newer. This runs the app on your computer.
- An internet connection when you add PDFs, so the app can look them up, and for AI checks.

Steps:

1. Open a terminal in this folder.
2. Install the app's parts. You only do this once.

   ```
   npm install
   ```

3. Start the app. It takes a few seconds to build first.

   ```
   npm start
   ```

It worked if your browser opens <http://127.0.0.1:5180> and shows "Research Assistant".

To stop the app, press `Ctrl+C` in the terminal.

Your projects are saved in `Documents/Research Assistant`, and exports go to its `Exports` folder. To keep them somewhere else, set `RA_PROJECTS_DIR` to another folder before you start the app.

The first time you add papers, the app downloads a small search model (34 MB). It runs on your computer.

### Making the desktop app yourself

`npm run electron:pack` makes the installer in the folder `dist`. `node tests/desktop.mjs` then uses the finished app like a user would.

## Setting up the AI

Writing, citing by hand, spelling and exporting work without this.

Press **Settings**, then **AI**. There are two ways, and each has its own side of the window. Click a side, and the line slides over the other one.

![The two ways: a program on your computer, or a service with a key](docs/screenshots/settings.png)

### CLI: a program you already use

For people who have Claude Code, Codex or OpenCode on their computer. It uses your own plan, and you need no key.

1. Click **CLI**. The app looks for all three, and says which are installed and signed in. For the others, it says how to install them or sign in.
2. Choose a program, a model and how much it should think.
3. Press **Test**, then **Save**.

![The CLI side: which programs are installed, the models they offer now, and how much they think](docs/screenshots/settings-cli.png)

- **Claude Code** is for your own use only: Anthropic does not let apps offer Claude plans to other people.
- **Codex** has not been tested with a real account yet. An old version cannot read today's list of models, and the settings say so.
- **OpenCode** lists the models of the services you have added to it, such as OpenRouter or NVIDIA, each in its own section. Its own free models, such as DeepSeek V4.1 Flash, are there for a limited time, and some use your text for training.

### API key: any service

1. Click **API key** and choose a service.
2. Paste your key and press **Add key**. The app first asks the service whether it accepts the key.
3. Choose a model and how much it should think.
4. Press **Test**. It says whether your key works with that model, and how long the answer took. Then press **Save**.

![The API key side: service, key, model, how much it thinks, and a test](docs/screenshots/settings-api.png)

| Service | Where to make a key |
| --- | --- |
| OpenRouter, which has free models | [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys) |
| DeepSeek | [platform.deepseek.com/api_keys](https://platform.deepseek.com/api_keys) |
| NVIDIA | [build.nvidia.com/settings/api-keys](https://build.nvidia.com/settings/api-keys) |
| Kimi (Moonshot) | [platform.kimi.ai/console/api-keys](https://platform.kimi.ai/console/api-keys) |
| Z.AI (GLM) | [z.ai/manage-apikey/apikey-list](https://z.ai/manage-apikey/apikey-list) |
| OpenAI | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| **Ollama**, on your own computer | No key needed. Start Ollama and type the name of any model you have, also one you made yourself. In Ollama's settings, set the context length to 8k or more. |
| **Another service** | Any service that works like OpenAI's, such as Mistral, Groq or Gemini. Paste its address (its documentation calls it the base URL). LM Studio on your own computer works too, without a key. |

If you have none of these, start with OpenRouter. The suggested model is free. OpenRouter allows 50 free requests a day, or 1,000 if you have ever bought $10 of credit, and the app finds out which you have.

Only OpenRouter, Ollama and the three programs have been tested with real answers, Ollama only with one small model and the test sentence. For the other services, the addresses and the check of the key were tested, but not a paid answer.

### Models and thinking

- **The lists are always current.** They come from the service or the program itself, so a new model shows up without an update of this app.
- **Thinking** is how long a model reasons before it answers. The app offers the levels that each model has, such as Low, High or Max. There is one for the checks while you write, where Low is fast and usually enough, and one for **Analyze**.

### Switching while you write

The **Review** list shows which AI is in use. Click it to change to another one you have saved, or to change how much it thinks. The app never switches by itself, because your text would go to another company.

![Switching the AI in the Review list](docs/screenshots/switch.png)

## What leaves your computer

- **Nothing goes to an AI before you press Save in the AI settings.** The settings say who gets your text.
- A check sends the sentences you wrote, their paragraph, the titles of your papers and matching extracts from your PDFs. **Analyze** sends the headings and sentences of your draft. Your PDF files and the comments in your draft are never sent.
- To look up a paper, the app sends its title or number to arXiv, Crossref and the databases you choose under **Settings**, **Papers**. **Find online** sends them the words you type.
- If you connect Zotero, the app adds your references and their PDFs to the Zotero on your computer. If you sync Zotero, it sends them to your Zotero account.
- The Windows app asks GitHub for a newer version each time it starts.
- To show models with their price and levels, the app downloads a public list from [models.dev](https://models.dev).

Keys are kept in `.research-assistant` in your home folder, and each is sent only to its own service. The desktop app encrypts them for your Windows account. The browser version keeps them as plain text. An OpenRouter key can also be in a file named `.env` in this folder (copy `.env.example`). A key added in the app is used first.

## If something does not work

| What you see | What to do |
| --- | --- |
| "Not installed", but you have the program | Open a new terminal and start the app again, so that it sees programs you have just installed. Then press **Check again**. |
| "Installed, but not signed in" | Do what the message says in a terminal, then press **Check again**. |
| "… did not accept this key" | Copy the key again, or make a new one. |
| "… does not offer the model … with your key" | Choose another model. Some need a higher plan. |
| "Your AI account does not have enough credit" | Add credit at the service, or choose a free model. |
| **Paused** at the top | The service is busy or your limit is reached. The **Review** list says when checks go on. You can switch to another AI there. |
| Port 5180 is already in use | The app is already running, perhaps in another terminal. Open <http://127.0.0.1:5180>. |

## Working on the code

`npm run dev` starts the app so that it reloads when you change the code. It is slower than `npm start`.

| Command | What it checks |
| --- | --- |
| `npm run typecheck` | Types |
| `npm test` | Unit tests |
| `npm run test:app` | The real app, in Microsoft Edge |

Want to help? [CONTRIBUTING.md](CONTRIBUTING.md) says what to work on and how: create a branch, make your change, and open a pull request. It can be merged when all tests pass.

More about how it works: [docs/architecture.md](docs/architecture.md). How to use it: [docs/non-technical/using-the-app.md](docs/non-technical/using-the-app.md).

## License

Copyright (C) 2026 Mohammed Sarim. You can choose between two licenses:

- **[AGPL-3.0](LICENSE)**, which is free, also at work. If you share the app or a changed version of it, or let others use your changed version over a network, you must offer them its source code under the same license.
- **[A commercial license](COMMERCIAL-LICENSE.md)**, if the AGPL does not fit, for example for a closed-source product.

The papers you write with the app are yours. The packages it uses and the fonts of the website keep their own licenses.

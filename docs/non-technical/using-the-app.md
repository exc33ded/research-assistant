---
covers: [src/renderer/src/App.tsx, src/renderer/src/Workspace.tsx, src/renderer/src/ReviewPanel.tsx, src/renderer/src/Settings.tsx, src/renderer/src/AiPart.tsx, src/renderer/src/AiSwitch.tsx, src/renderer/src/LookupPart.tsx, src/renderer/src/ModelPicker.tsx, src/renderer/src/preferences.tsx, src/renderer/src/FormatBar.tsx, src/renderer/src/*Dialog.tsx, src/renderer/src/Tour.tsx, src/renderer/src/Legend.tsx, src/renderer/src/address.ts]
---

# Using the app

To see all of this in two and a half minutes, [watch the demo](https://exc33ded.github.io/research-assistant/demo.html).

The Windows app looks for a newer version each time it starts and downloads it. Press **Restart now** to use it at once, or **Later** to have it installed when you close the app. You can also look yourself: **Settings**, **Check for updates**. The license of the app is at the bottom of the same window.

The first time you open a project, a short tour shows what each part of the window does. To see it again, press **Settings**, **Writing**, **Show the tour again**.

## Projects

Each paper you write is a project. Create one by typing a name on the first screen. In the browser version, projects are folders inside `Documents/Research Assistant`.

Each project has its own address, such as `http://127.0.0.1:5180/#/My paper`. So it stays open when you refresh the page, and you can bookmark it. The browser's Back button saves your draft and shows all projects.

The button at the top of the side bar makes the bar small, to give your text more room. The small bar keeps an icon with a word for each button. **Open** or **Papers** brings the full bar back, with your papers and headings.

## Your papers

The side bar has two boxes:

- **On this computer:** papers whose PDF you added. Your text can be checked against these.
- **Found online:** papers without a PDF. Press **Find online** and type a title, an author or a topic, or paste a DOI or an arXiv link. Then press **Add** next to the paper you want. Papers that the app finds for you while you write are here too.

If you import a draft, the entries of its `.bib` file are in a third box. The search field above the boxes looks through all of them, by title, author, year or cite key.

## Adding papers

Press **Add PDFs** and choose one or more files, or drop them on the window. The app reads each one and looks it up online. The side bar shows how far it is, and you can keep writing. A paper then shows one of these:

- **Details:** the paper was identified and can be cited.
- **Check details:** the app found a likely match but is not sure. Press it, open the PDF if you need to, and confirm the match or paste the right BibTeX.
- **Add details:** nothing was found, the lookup failed, or the PDF could not be read. Look it up again, or paste its BibTeX.

"No readable text" means the PDF is a scan, damaged or password-protected. You can still cite it once it has details.

A preprint is often listed under its arXiv version. If you want the conference or journal version, open **Details** and paste that BibTeX.

## Keeping your papers in Zotero

If you use [Zotero](https://www.zotero.org), each project can have a folder there with its papers. You need Zotero 10.0.5 or newer, on the same computer.

1. Open Zotero. Under **Edit**, **Settings**, **Advanced**, tick **Allow other applications on this computer to communicate with Zotero**.
2. In the app, open your project and press **Settings**, **Zotero**, **Connect**. Zotero asks whether Research Assistant may make changes. Choose **Always Allow**.
3. Press **Make a new folder**. If Zotero has a folder with the name of your project, you can use that one.

From then on, the references you add to the project go into that folder too:

- **A paper that is not in Zotero** is added, with its PDF if the project has it. If you sync files with Zotero, they use your storage there.
- **A paper that you already have** is used again. It is now also in the folder of the project, and stays in its other folders.
- **If the app is not sure,** for example with a preprint and its published version, it adds nothing and asks you. The side bar says so. Choose **Use this one**, **No, add as new** or **Leave out of Zotero**. It asks only once.

The app never deletes anything in Zotero or changes the details of a paper. Your project keeps its own PDFs, so you can write while Zotero is closed. What is missing is added the next time both are open. Group libraries are not searched.

**To use papers that are in the folder in Zotero,** press **Settings**, **Zotero**. Papers that are not in your project are listed there. Untick those you do not want, then press **Bring papers into the project**. Their PDFs come too, if they are on this computer. Your notes and tags stay in Zotero.

**Stop using this folder** ends the connection for the project, and leaves everything in Zotero as it is.

## Writing

You do not need to know LaTeX. The **Text** view looks like a normal document: click the title, the authors or the text and type. The app writes the LaTeX for you.

The bar above the draft has everything you can add. Hold the mouse over a button to see its name and keys.

- **Styles:** bold, italic and underlined. The arrow next to them has superscript, subscript, small capitals, code, and **No styles**, which removes them all.
- **Alignment:** left, center, right, or justified. Papers are justified by themselves.
- **New lines:** `Enter` starts a paragraph, and `Shift+Enter` a new line in the same one.
- **Symbols:** press **Ω** for signs that are not on your keyboard, such as ≤ or é.
- **Pasting:** text from Word, Google Docs or a web page keeps its headings, bold and italic text, lists, links, footnotes and tables.
- **Find and replace:** press the magnifying glass, or `Ctrl+F`.

Headings, formulas, figures and tables are numbered on the screen the way LaTeX numbers them.

### Lists

Press the bullets or the numbers, or type `- ` or `1. ` at the start of a line. `(a) `, `a) ` and `i) ` work too. Press **Undo** if you did not want a list.

- `Enter` makes the next item. On an empty item it ends the list.
- `Tab` moves an item one level deeper, and `Shift+Tab` back.
- The arrow next to the buttons has other kinds: dashes, numbers in brackets, letters, capital letters, Roman numbers, and **Terms with a meaning**, for a list of definitions. In that one, `Enter` goes from the term to its meaning.
- **Continue the numbers above** goes on counting after a paragraph between two lists.

### Formulas

Press **Formula** and type it the way you would say it, such as `x^2`, `1/2` or `sqrt`. The buttons have signs, brackets, matrices, cases and formulas of several lines. Press **Abc** to write words inside a formula. Click a formula in the draft to change it.

### Images, tables and the rest

These are in the **Insert** menu.

- **Image:** choose or drop a file, and set its width. You can also paste or drop an image straight into the draft. The app copies it into the project, in the folder `figures`. PNG, JPEG and PDF stay as they are, and other kinds become a PNG. Your images stay on your computer. **For Overleaf** puts them in the export.
- **Table:** type the cells, or copy them in Excel, Word or a web page and paste them, here or straight into the draft. Long text wraps, and a table that is too wide for the page is made smaller. Choose for each column whether its text is on the left, in the center or on the right.
- **Captions:** write them in the draft, below the image or above the table.
- **Reference:** points to a section, figure, table or formula, such as "Figure 2". The number stays right when you move or add something.
- **Link**, **Footnote** and **Code**, which is printed exactly as you write it.
- **Abstract**, **Table of contents** and **Page break**.
- **Note to yourself:** stays in the draft and is never printed.

To change an image, table or piece of code, press the button below it. A table with merged cells, or a figure with several images, only has **Edit in LaTeX**.

The list on the left shows your headings once you have more than one. Click one to go there.

Press **LaTeX** at the top to see and edit the commands themselves, and **Text** to go back. Both show the same file, so nothing is lost when you switch. A command typed in the Text view, such as `\textbf`, is printed as you typed it. Use the LaTeX view for commands.

## Light, dark and focus

Press **Dark mode** or **Light mode** at the bottom left to switch. Until you do, the app looks the same as the rest of your computer. Under **Settings**, **Writing**, you can also change the color of the app and the size of the text.

Press **Focus** to see only your text, without marks and panels. The paragraph you are writing stays bright, the others fade, and your line stays in the middle. You can turn off either of these in the settings. The app keeps checking, and the marks are there when you leave. Press `Esc` to leave.

## Citing

Type `@` and part of a title or author, or press **Cite**, then choose the paper. Papers without a PDF are in the list too, marked **no PDF**. The citation appears as a label, such as [Devlin 2018].

- Hover over a label to see the paper.
- Click it to open the PDF beside your draft. If you have not added the PDF, its page opens online instead.
- In the LaTeX view, move the cursor into it to see and edit the LaTeX.

The **References** part at the end of your draft lists what you have cited, and says whether each is your PDF, came from Zotero or a file you imported, or was found online. The side bar lists all references without a PDF in the same groups, and says how often you cite each paper.

A red "missing" label means the key is in neither your papers nor `references.bib`.

## Letting the app cite and check

To turn this on, press **Set up the AI** above your draft, or **Settings** and then **AI**:

1. **Choose a side.** The window is split by a line. Click **CLI** if you already use Claude Code, Codex or OpenCode on this computer: it uses your own plan and needs no key. Click **API key** if you have a key for an AI service, or want to make a free one at OpenRouter. The line slides over the side you do not use, and you can go back at any time.
2. **On the CLI side,** the app says which programs are installed and signed in, and how to get the others ready. Choose one. Claude Code is for your own use only: Anthropic does not let apps offer Claude plans to other people.
   **On the API key side,** choose the service, paste your key and press **Add key**. The app asks the service whether the key works before it keeps it. You can replace or remove it here later. **Ollama** needs no key: start it, then type the name of a model you have on this computer. If your service is not in the list, choose **Another service** and paste its address.
3. **Model:** the list shows what the service or program offers now. With OpenRouter, the suggested model is free, but whoever runs it may keep your text. If that matters to you, tick **Only use services that do not keep my text** and choose another model. You can also choose a second model for when the first is busy.
4. **Thinking:** more thinking gives slower answers, and uses more of your plan or credit. Low is usually enough for the checks. **Analyze** has its own choice, because you ask for it less often. Models without levels say so.
5. Press **Test**. It sends a made-up sentence, and says whether your key works with this model.
6. Press **Save**. Nothing of yours is sent before this.

To change to another AI that you have saved, or to change how much it thinks, click the name of the AI at the top of the **Review** list. The app never changes it by itself.

If the AI is busy or your limit is reached, the **Review** button says **Paused**, and the list says when checks go on.

The settings also explain what is sent. Text that is already in your draft is checked too. If it has more than 40 unchecked sentences, the app waits until you press **Check whole draft** in the **Review** list.

When you pause for three seconds or start a new paragraph, the app checks the sentences you wrote or changed, one paragraph at a time. A check takes about 5 to 10 seconds, longer when the service is busy, and about 25 seconds with the free model in OpenCode. You can go on writing: the app then continues with the paragraphs you have left. It then puts a sign after a sentence that needs a look.

**?** is about a citation:

- **Possible source:** one of your papers may support the sentence. You decide.
- **Citation needed:** the sentence needs a source and none was found.
- **Not among your papers:** you name a paper that you have not added. See below.
- **In your references:** you name a paper that is in your references without a PDF. Press **Cite it** to cite it here too.

**!** is a warning:

- **Unclear:** a reader may not follow the sentence, and why.
- **Your paper may disagree:** one of your papers seems to say something else, such as another number.

These are the AI's opinions, and it can be wrong. You decide.

Once a paper is cited, a sentence that only names it, or goes on about the same point, gets no **?**. A sentence with a number, a result or a comparison still gets one, and so does a new topic. This follows common practice: cite a paper where you first use it, and again for each specific claim. Your journal or supervisor may want it differently.

Point at a sign to see its card. Click the sign to keep the card open while you do something else. `Escape`, or a click anywhere else, closes it. The sentence is colored while its card is open. The **Review** list has the same things.

A green line under a citation means **Cited for you**: your papers clearly support the sentence, so the app added the citation. Point at it to see the page and quote, then keep or remove it. The app adds it when your cursor leaves the paragraph, so your text never moves while you write.

The **i** button above the draft explains every mark. Click a citation to open the PDF at the page, with the quote marked.

The app checks that a quote really is in your PDF. It cannot promise that the quote supports your point, so read each one.

### Papers you name but have not added

When you write about, say, GloVe and its paper is not in your project, the app looks it up by its title. Point at the **?** after the sentence to see the title, the authors, the year and what the paper is about. The AI does not recognize every name. If it misses one, the sentence is only marked as needing a citation.

- **Add and cite** puts it in your references and cites it. The app has no PDF of it, so it cannot check your sentence against the paper. The label looks like any other, such as [Pennington 2014], and a click opens the paper's page online.
- **Ignore** hides that paper for good.
- Or leave it, and it stays in the **Review** list.

Only the title is sent. Under **Settings**, **Papers**, choose where the app looks:

| Database | Good for | Key |
| --- | --- | --- |
| OpenAlex | all fields | optional, for more searches a day |
| arXiv | the newest papers in physics, mathematics and computer science | none |
| Crossref | most published papers with a DOI | none |
| PubMed | medicine and biology | optional |
| Semantic Scholar | all fields, above all computer science and biology | optional, but without one it is often too busy |
| CORE | open-access papers from universities | free, and needed in practice: without one it mostly refuses |

All are free. The first three are on at first. If you saved these settings in an older version, turn on the new ones yourself. The app asks them one after the other, and stops when it has found enough.

Changing only punctuation, spaces or capitals never uses a request.

**Undo** takes back what you did, not what the app added. If you undo a sentence, its automatic citation goes with it.

## Spelling and grammar

A red wavy line under a word means it may be misspelt or wrong. Hover over it, or press `F8`, to see up to three fixes. `F8` and `Shift+F8` move between the marks. **Add to dictionary** and **Ignore** are remembered for all your projects.

This runs on your computer. It needs no AI key and uses no requests. It finds typing mistakes and common slips, but it is not a full proofreader.

Words from the titles and authors of your papers count as known. Choose your kind of English (American, British, Indian, Australian or Canadian), or turn the marks off, in the **Review** panel.

## Asking for advice

Press **Analyze** for advice on the whole draft, or select two or more sentences first for advice on those. It uses one request and takes about half a minute.

You first see what a reader takes from your text, then up to eight points: something out of order, a claim that goes too far, something missing, a step that does not follow, or something said twice. Click a point to go to its sentence, and press **Done** when you have dealt with it.

**Analyze** and **Check whole draft** are two different things, and neither needs the other:

| | Analyze | Check whole draft |
|---|---|---|
| Looks at | the draft as a whole | each sentence by itself |
| Tells you | what a reader understands, and what is missing, out of order or claimed too strongly | which sentence needs a source, which of your PDFs supports it, and what is unclear |
| Where | under “Advice on your draft” | as signs in the text, and in the list |
| When | only when you press it | also by itself while you write |

The advice tells you what to think about. It never offers a new sentence, because the writing is yours.

## Saving

Your draft saves by itself shortly after you stop typing. If the same draft was changed in another tab or program, the app stops saving and asks which version to keep. The other version is kept in the project's `.assistant/backups` folder.

## Importing a draft

Press **Import draft** at the bottom left and choose a `.tex` file, with its `.bib` files selected at the same time. Both must be saved as UTF-8. Your previous draft is backed up first. The draft's bibliography command is changed to use `references.bib`, because that is the file the app exports. PDF and Word files cannot be imported as a draft, and images are not imported yet.

Anything you need to know is shown after the import: a reference that was skipped because its key was already in use, a file you chose that was not imported, and images the draft shows that are not in the project folder. Copy those images there yourself.

## Exporting

Press **Export** and choose one of these. The desktop app asks where to put it. In the browser version, everything goes to the `Exports` folder inside your projects folder. Word files are A4, and so are papers you start in the app. An imported draft keeps its own size.

- **For Overleaf:** a new folder with `paper.tex`, `references.bib` and your images, ready to upload. The app names images it could not find. Other files your draft uses, such as a journal's template, are not included.
- **Word, IEEE style** or **Word, APA style:** a `.docx` file with real Word citations, equations, tables, images and a reference list. In Word, you can change the style under **References**. Images must be PNG, JPEG or GIF. For a figure that is a PDF, the app leaves a note in its place.

After a Word export, the app lists what to check, such as a command that Word has no match for. Those places are highlighted in the file.

Two things come from Word itself: its APA style is the 6th edition, not the 7th, and its IEEE style does not print DOIs.

## Deleting a paper

Press **Delete** under the paper in the side bar. The app asks first, and tells you if your draft cites the paper. The paper leaves this project and its `references.bib`.

The PDF that you added stays where it is on your computer. Only the project's own copy goes: to the recycle bin in the Windows app, and to the project's `.assistant/removed` folder in the browser version.

Citations of a deleted paper stay in your draft and are marked, such as "Vaswani 2017, deleted". Add the paper again, or delete the citation.

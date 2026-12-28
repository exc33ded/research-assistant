---
covers: [src/renderer/src/preferences.tsx, src/renderer/src/Settings.tsx, src/renderer/src/AiPart.tsx, src/renderer/src/Efforts.tsx, src/renderer/src/ModelPicker.tsx, src/renderer/src/Tour.tsx, src/renderer/src/editor/focus.ts, src/renderer/src/styles.css]
---

# Look and settings

## Preferences

`preferences.tsx` keeps the color mode, the text size and the focus options in the browser's storage, for all projects. `savePreferences` puts them on the `<html>` element: `data-theme` and `--draft-size`.

Every color is a variable in `styles.css`, written as `light-dark(light, dark)`. The browser picks one by `color-scheme`, which follows the computer unless `data-theme` is `light` or `dark`. All text colors have a contrast of at least 4.5 to 1 in both modes.

## Settings

`Settings` is one window with three parts, **Writing**, **AI** and **Papers**. The start screen, the workspace and the Review panel all open it. Writing options work at once. AI options are saved with a button, because they decide what is sent and who may keep it. A key is saved on its own, as soon as the service accepts it. Below all three parts are the version (Windows app only) and the license, with a link to the project on GitHub.

`AiPart` is one rectangle with a line in it: **CLI** on the left, **API key** on the right. Until the user has chosen, each has half. Then the line slides over the other half, which stays as a narrow edge to press. So it is always clear which of the two is in use. The line is a column of a CSS grid, and `prefers-reduced-motion` turns the movement off. What is behind it is `inert`, and keyboard focus moves to the heading of the half that opens. Each half keeps its own draft, and **Save** takes the open one.

- `CliSide` looks for the three programs only when it is open. It says what is installed, and offers the other half when nothing works.
- `ApiSide` has the service, its key and, for another service, its address. Ollama has no key, and its model is a text field that suggests the installed ones, so that any name can be used.
- `ModelPart` is the same in both: the model, the levels (`Efforts`), who gets the text (`termsOf`), and the test. The backup model and the promise not to keep the text are only there for OpenRouter.

`ModelPicker` lists the models of the service, free ones first. A name that is not in the list can still be used. A model that no service offers without keeping the text cannot be saved together with "Only use services that do not keep my text".

`withAi` in `Workspace` opens the settings when the user asks for something that needs the AI before it is set up, and does it after they are saved.

## Focus mode

`Workspace` hides everything but the draft, and CSS hides the marks. Checks go on, so the marks are there afterwards. `focusMode` adds two options:

- **Fading:** the paragraph with the cursor keeps its full strength. With a selection nothing is faded, because the user is rearranging.
- **Centering:** after a key press the line with the cursor is scrolled to the middle. Not after a click, which would move the text away from the mouse.

`Escape` leaves focus mode, unless it has just closed something else, such as the list of papers to cite.

## Tour

`Tour` goes through `STEPS`, one part of the window at a time. A part is found by its `data-tour` attribute. A step with a `menu` opens that menu while it is shown. The card is placed beside the part with CSS anchor positioning.

`Workspace` shows it until the preference `toured` is set, which happens when it is closed in any way. **Show the tour again** in the settings opens it later. It has no button in the window, because most people need it once. The browser tests set it first (`withoutTour`).

## Reasons

| Choice | Based on |
|---|---|
| Light and dark, following the computer at first | [Nielsen Norman Group](https://www.nngroup.com/articles/dark-mode/): light is better for proofreading in most studies, but readers should be able to choose |
| About 66 characters in a line, not 75 | [Dyson's review](https://gwern.net/doc/design/typography/2004-dyson.pdf): 55 were understood better than 100, although 100 were read faster |
| Marks wait for a pause, and focus mode hides them | [A study of inline AI suggestions](https://arxiv.org/html/2603.10374v1): quick ones interrupt the forming of ideas |
| Advice is tied to a sentence | [A study with 22 students](https://arxiv.org/html/2509.16128v1): it led to more precise changes and more ownership, but also more work |
| Fading and centering, both optional | A habit of writing apps ([iA Writer](https://ia.net/writer/support/editor/focus-mode/focus-mode-windows), [Typora](https://support.typora.io/Focus-and-Typewriter-Mode/)), not a finding |

The studies are small, and none tested an app like this one.

# Contributing

Thank you for helping. You can report a problem, suggest an idea, or change the code or the docs.

## What to work on

- **A problem you found:** [open an issue](https://github.com/exc33ded/research-assistant/issues). Say what you did, what you expected and what happened. Do not include keys, or parts of a draft that you want to keep private.
- **Ideas that are waiting:** [docs/FUTURE_WORK.md](docs/FUTURE_WORK.md).
- **Small things:** a clearer sentence in the docs, or a test for something that broke.

For anything large, open an issue first, so that nobody works for nothing.

One rule comes before all others: **the AI never writes text for the user.** It asks, points at problems and finds sources. The user writes.

## Set up

You need Windows with Microsoft Edge, Git, and [Node.js](https://nodejs.org) 22.12 or newer. Press **Fork** on [the project's page](https://github.com/exc33ded/research-assistant), and then:

```bash
git clone https://github.com/YOUR-NAME/research-assistant.git
cd research-assistant
npm install
npm run dev
```

The app opens in your browser and reloads when you change the code. How it works is in [docs/architecture.md](docs/architecture.md).

## Make a change

1. Create a branch. Nobody changes `main` directly.

   ```bash
   git switch -c my-change
   ```

2. Make one change at a time, as small as it can be. Add a test that would fail without it, and correct the docs if they no longer fit.
3. Run the tests. All of them have to pass.

   ```bash
   npm run typecheck
   npm test
   npm run test:app
   ```

   The tests need no AI key. They never use your own projects. The first time, they download the search model (34 MB).

4. Push your branch, and open a pull request on GitHub.

   ```bash
   git add .
   git commit -m "What it does"
   git push -u origin my-change
   ```

5. Tick the box for the [Contributor License Agreement](CLA.md) in the pull request.

## Your work and the license

The app has two licenses: the [AGPL](LICENSE) and a [commercial license](COMMERCIAL-LICENSE.md). The [agreement](CLA.md) lets the maintainer offer your change under both. You keep the copyright. A pull request without the ticked box is not merged.

## What happens then

GitHub runs the same tests, builds the Windows app and uses it like a person would. Your change can be merged only when **Ready to merge** is green. If a check is red, open it to see which test failed, and push a fix to the same branch: the checks start again.

The page of the checks also has the installer that was built from your change, so that it can be tried before it is merged.

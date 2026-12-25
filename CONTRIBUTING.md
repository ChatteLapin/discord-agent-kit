# Contributing

discord-agent-kit grows from real bots and from problems any discord.js bot is likely to run into. Nobody can know in advance whether a helper will be used, so the test is not "is a bot using this today?" but "would we be glad to keep this even if nobody used it for a while?". Issues and pull requests are welcome.

## What belongs here

- **Generic only.** No product names, game or business rules, server or channel IDs, or fixed user-facing wording in a particular language. Text a user sees is passed in as an argument (with an English default where one is needed).
- **Useful to bots in general.** A problem that discord.js bots commonly run into is enough; it does not have to come from an existing bot (sending long text safely, handling a component press robustly, downloading an attachment with limits…).
- **Small surface.** Every export is kept across minor versions, so prefer one clear function with few options over a configurable framework. If a helper only makes sense with one bot's rules, it stays in that bot.
- **Safe by default.** Nothing pings anyone unless the caller opts in. A function documented as "never throws" really never throws. Values are clipped or checked against Discord's limits. Downloads are restricted (https, host allowlist, size cap while streaming, timeout). Tokens never reach logs.
- **ESM and CommonJS.** Code must compile both ways: no top-level `await` or `import.meta` outside the `cli.ts` files.
- **No runtime dependencies.** `src/bot` imports discord.js for types only (`import type`) and otherwise only Node built-ins; `src/reader`, `src/rest` and `src/shot` import nothing but Node built-ins (and, for the last two, the plain-data parts of `src/bot`). Tests check this.

## Proposing an API

Open an issue with:

1. What your bot does today (in general terms) and why it is awkward without the kit.
2. The API you would like: a signature and a short example.
3. Behaviour that must be kept (edge cases, what happens on failure).

If you already worked around it in your bot, say so and link nothing private: describe the pattern, not your code.

## Pull requests

- One topic per pull request. Add tests (`node:test`, no network: use fakes like the ones in `test/`).
- For anything that takes discord.js objects, add a line to `test/types-usage.ts` showing a real object being passed without casts.
- Run `npm run type-check`, `npm test`, `npm run build` and `npm run test:cjs` (CommonJS consumers), and commit `dist/` (installs from a tag use it as is; CI checks it matches).
- Update `CHANGELOG.md` under "Unreleased".
- Doc comments on every exported function; README's table if you add a new area.

## Versions

[Semantic versioning](https://semver.org/). A tag `vX.Y.Z` is a release. Install a release from its tarball so lock files do not need git or SSH:

```bash
npm install https://codeload.github.com/ChatteLapin/discord-agent-kit/tar.gz/refs/tags/v0.8.0
```

Breaking changes raise the major version (the minor version while below 1.0) and come with migration notes in `CHANGELOG.md`.

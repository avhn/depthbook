# Contributing

You need [Bun](https://bun.com) 1.5.0, Node.js 22 or newer and Google Chrome. An exchange account is not needed.

```sh
bun install --frozen-lockfile
bun run verify
```

`verify` runs what CI runs: types, lint, format, tests, the build, two package checks, bundle sizes, the built package in Node.js and the demo in Chrome. It takes about ten seconds. To run only some of it, name the checks, as in `bun run verify typecheck test`.

## While you work

- `bun run site:dev` serves the demo, and `bun examples/index.html` serves the small React example.
- `bun run site:build` builds the whole website, with a page for each document. It fails if a link in a document leads nowhere.
- `bun scripts/images.ts` draws the pictures in the README and the link preview again. Run `bun run site:build` first.
- `bun test tests/sync.test.ts` runs one file. Tests do not use the network. They run on a simulated clock and play messages by hand, with the helpers in `tests/helper.ts`. Three of them take real time: `tests/cli.test.ts` starts the command line as a process of its own, `tests/server.test.ts` answers requests, and `tests/node.mjs` connects the built package to a server on your computer, in Node.js.
- `bun run format` formats everything. `bun run docs` writes the API reference from the doc comments.
- `bun run smoke` opens a busy, a quiet and an unknown market on each exchange and takes about a minute. Run it when you change an adapter or the engine. If an exchange blocks your region, that is not a bug in the library.
- `bun run bench` records half a minute of real trading and measures [what a book costs](docs/benchmarks.md).

## What a change needs

- A test that fails without it.
- A doc comment with an example on every new export. A test compiles those examples.
- No new runtime dependency. The package has none.
- For a rule of an exchange, a link to where the exchange describes it.

[AGENTS.md](AGENTS.md) lists what must stay true, for people as much as for coding agents. The [architecture](docs/architecture.md) explains why. What counts as a breaking change is in the [usage policy](docs/usage-policy.md#versions).

Name commits `type(scope): lowercase summary`. In a pull request, say what was wrong, what is different now and how you checked it.

## Recorded messages

`bun scripts/record-fixture.ts` replaces the ten recordings in `tests/fixtures` with new ones of BTC and ETH from every exchange. The first snapshots of OKX and Coinbase are cut to 20 levels per side, Binance's is requested with 20, and Kraken's with 10. Kraken's messages are stored as text, because its checksum counts zeros that a JSON object would lose. `tests/adapters.test.ts` expects the prices at the end of each recording. After recording, work out the new ones from the messages and update the test in the same commit. Never record private traffic.

## Releases

1. Set `version` in `package.json` and add a `## X.Y.Z` section to `CHANGELOG.md`. Run `bun run verify` and `bun run smoke`, and commit both files together.
2. Tag that commit `vX.Y.Z` and push the tag. The release workflow runs CI, publishes to npm with provenance and creates the GitHub release from the changelog section. Running it again is safe, because it skips what already exists.

npm accepts the workflow as a [trusted publisher](https://docs.npmjs.com/trusted-publishers/), which is set up in the settings of the package on npmjs.com: repository `avhn/depthbook`, workflow `release.yml`, environment `npm`. If publishing fails with `ENEEDAUTH`, that entry is missing or has expired. Add it again and rerun the failed job.

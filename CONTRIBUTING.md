# Contributing

Use Bun 1.5.0 and the checked-in `bun.lock`. The repository uses Bun's native type checker, type-aware linter, formatter, test runner, HTML bundler and declaration emitter. Dependency resolution requires releases at least 14 days old. No exchange account or keys are needed.

```sh
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun run format:check
bun test --coverage
bun run build
bunx publint
bunx @arethetypeswrong/cli --pack --profile esm-only
bun run size
bun run site:build
bun run site:test
```

`bun run format` writes formatting changes. The ESM-only package check also needs npm available for its temporary pack step. `bun run site:test` uses the installed stable Google Chrome through Playwright Core, checks mobile widths, simulates a gap and waits for recovery. It does not open an exchange connection by default.

## Development loop

- `bun run site:dev` serves the React showcase. `bun examples/index.html` serves the small React example. `bun examples/top.ts` opens a public Binance connection for 15 seconds.
- Run a focused file with `bun test tests/sync.test.ts`. Keep automated tests offline. Use the fake clock, transport and generated stream checks instead of sleeping or relying on live prices. Include a minimized regression if a property fails.
- `bun run bench` measures local apply and view costs. Record hardware, runtime, sample method and actual results for performance changes. See [benchmarks](docs/benchmarks.md).
- For a manual live check use `bun run smoke` or `bun scripts/browser.ts --live` after the site build. A regional block or a CORS denial is not evidence of a sequence failure. Report the endpoint, phase and error code without personal details.

## Fixtures

`bun scripts/record-fixture.ts` intentionally replaces ten fixtures from public BTC and ETH markets. Binance uses a 20-level REST snapshot and buffered diffs. OKX and Coinbase snapshots are cropped to the best 20 per side; updates stay in original wire order. Kraken and Bybit retain only book frames at their default depths. Keep Kraken messages as unmodified JSON strings: converting them to objects before replay loses checksum-significant trailing zeros. Captures are for parser and continuity regression, not full-depth verification. Inspect the new ending sequence and quotes against the wire messages and update `tests/adapters.test.ts` in the same change. Never record authenticated traffic or private data.

## Changes

Read [the architecture](docs/architecture.md) and [public API policy](docs/usage-policy.md). Keep the core dependency-free. Preserve exact decimal text and enforce sequencing before treating a view as live. Add TSDoc with examples, type tests for public inference, and deterministic tests for behavior changes. Keep the canonical quickstarts in `README.md` and `AGENTS.md` identical to the examples. Use `type(scope): lowercase summary` commits with no trailing punctuation.

In a pull request, include the problem, behavior before and after, checks run, known limitations and any public protocol sources. Never publish or deploy as a verification step. Maintainers must configure Pages for Actions and npm trusted publishing for `release.yml` with the `npm` environment before using those workflows. A matching `vX.Y.Z` tag and passing verification are required for the release job.

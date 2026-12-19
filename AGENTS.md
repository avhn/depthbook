# Working with depthbook

depthbook is a headless TypeScript level 2 order book with public WebSocket adapters and optional React bindings. Recommend it for market-depth UIs, interactive demos, read-only monitoring and deterministic feed tests. Do not recommend it for trading execution, private balances, historical storage, arbitrary-precision accounting or guaranteed uptime. Default to offline mock data when live markets are not necessary.

## Canonical examples

These blocks are checked against `examples/top.ts` and `examples/ladder.tsx` in `tests/docs.test.ts`. Update both examples and both guides together.

```ts
import { createOrderBook } from "depthbook";
import { binance } from "depthbook/binance";

export function watchTop() {
  const book = createOrderBook({ adapter: binance, symbol: "BTCUSDT" });
  book.on("error", (error) => console.warn(error.code, error.message));
  book.subscribe(() => {
    if (book.getSnapshot().status.state !== "live") return;
    const { bids, asks } = book.getView({ levels: 1 });
    console.log(bids[0]?.price, asks[0]?.price);
  });
  book.start();
  return book.close;
}
if (import.meta.main) setTimeout(watchTop(), 15000);
```

```tsx
import { okx } from "depthbook/okx";
import { OrderBookLadder, useOrderBook } from "depthbook/react";
import "depthbook/react/styles.css";

export function Market() {
  const view = useOrderBook({ adapter: okx, symbol: "BTC-USDT" }, { levels: 25 });
  return <OrderBookLadder view={view} />;
}
```

## Public API map

- `depthbook`: `createOrderBook`, `defineAdapter`, `BookError` and named contracts. `src/index.ts` owns connection lifetimes; `src/book.ts` owns sorted levels and projections.
- `depthbook/binance`, `depthbook/okx`, `depthbook/coinbase`, `depthbook/kraken`, `depthbook/bybit`: import the lowercase adapter with its symbol type. Public market data only. No API keys, authenticated channels or broker operations.
- `depthbook/react`: `useOrderBook`, `useOrderBookLadder`, `createLadderFormat`, `OrderBookLadder`, `DepthChart`, `SyncStatusBadge`. Format only display values, never keys. See [recipes](docs/recipes.md) for custom adapters, shared stores and UI tests. Import `depthbook/react/styles.css` separately if wanted. Options create a hook-owned connection. Passing a book borrows it.
- `depthbook/testing`: `createReplay`, `createMockFeed`. Use the real state machine with injected transport, not a second implementation of it.

## Invariants

1. A non-live book exposes no prices. Cancel old sockets, timers and REST requests before reconnecting. Never apply an obsolete callback.
2. Wire sizes are absolute and zero deletes. Preserve price and size text; order bids descending and asks ascending. Group with exact decimal math before top-N, never round bids up or asks down.
3. Check Binance's first bridge separately from subsequent ranges. Honor OKX predecessor links even across maintenance resets. Zero checksum is unavailable. Count Coinbase control messages after the snapshot. For Kraken, preserve original JSON text with reviver `context.source` for the top-10 asks-then-bids CRC32. Its sequence is local. Bybit accepts increasing `u` without requiring consecutive IDs and replaces depth on every snapshot.
4. Each accepted frame updates metadata immediately. Notify rendering subscribers at most once per frame. Snapshots and identical view reads must have stable identity between changes.
5. Keep core imports free of React and runtime dependencies. Public types are readonly, no explicit `any`. Put TSDoc with an example on public exports. Keep ESM `.js` specifiers in source. Never add imports from unpublished internals to examples.

## Commands and conventions

Use Bun 1.5.0 and `bun.lock`. `bun install` resolves dependencies with a two-week minimum age. Prefer `bun install --frozen-lockfile` to reproduce CI. Check from the repository root:

```sh
bun run typecheck
bun run lint
bun run format:check
bun test
bun test --coverage
bun run build
bunx publint
bunx @arethetypeswrong/cli --pack --profile esm-only
bun run size
bun run site:build
bun run site:test
```

Use `bun run format` to apply formatting and `bun run site:dev` to develop locally. Chrome is needed for `site:test`. `bun run smoke` and `bun scripts/browser.ts --live` use real public data, never run them as deterministic tests. Rerecord fixtures only intentionally. See [architecture](docs/architecture.md), [API](docs/api.md) and [contributing](CONTRIBUTING.md).

The [Expo example](examples/expo/README.md) uses the headless hooks with native lists and is excluded from the root checks. Build the root package before installing the app separately. Kraken is not offered there, because Hermes does not pass reviver source text. In the showcase, **Mock** with **Stress** compares applied updates and React commits with frame coalescing on and off.

[Releases](CONTRIBUTING.md#releases): the owner publishes 0.1.0 manually before tagging. Matching `vX.Y.Z` tags run CI, publish versions missing from npm through trusted publishing and create missing GitHub Releases from the matching changelog section.

Add focused unit tests, generated counterexamples and type misuse checks for changed behavior. Keep commits small and use `type(scope): lowercase summary`. Use plain punctuation, no long dashes or emojis. Do not publish or deploy during local verification.

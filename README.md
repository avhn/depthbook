# depthbook

depthbook is a TypeScript library for building realtime order books (market depth) in the browser and React from exchange WebSocket feeds.

[![CI on main](https://github.com/avhn/depthbook/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/avhn/depthbook/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/depthbook)](https://www.npmjs.com/package/depthbook)
[![Minified and gzipped bundle size](https://img.shields.io/bundlejs/size/depthbook)](https://bundlejs.com/?q=depthbook)
[![TypeScript types included](https://img.shields.io/badge/types-included-3178c6)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-087259)](LICENSE)

[Interactive demo](https://avhn.github.io/depthbook/) | [API](docs/api.md) | [Architecture](docs/architecture.md) | [Benchmarks](docs/benchmarks.md) | [Release notes](https://github.com/avhn/depthbook/blob/main/CHANGELOG.md) | [Usage policy](docs/usage-policy.md)

[![Simulated BTC/USDT order book with a cumulative depth chart above ten levels of bids and asks](https://raw.githubusercontent.com/avhn/depthbook/main/.github/assets/market-depth.png)](https://avhn.github.io/depthbook/)

Start with the demo's offline **Mock** feed. Click **Inject gap** to see the book discard untrusted prices, reconnect and rebuild. Switch to **Live** for public BTC or ETH markets. No accounts or API keys.

## Install

Choose one command when the package is published. For this unreleased checkout see [Local development](#local-development).

```sh
bun add depthbook
npm install depthbook
pnpm add depthbook
```

React 18 or newer is an optional peer for `depthbook/react`. The core has no runtime dependencies. The package is ESM only.

## 30-second quickstart

### TypeScript: print the best bid and ask

Save as `top.ts` and run `bun top.ts`. The example logs for 15 seconds. In an application, retain the function returned by `watchTop()` and call it when the screen closes.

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

### React: render a ladder

Mount `Market` as a client component. Passing options lets the hook own the connection. For several consumers, create one book, start it in the owner, pass it to each hook and close it on cleanup. Omit the CSS import for an unstyled table.

```tsx
import { okx } from "depthbook/okx";
import { OrderBookLadder, useOrderBook } from "depthbook/react";
import "depthbook/react/styles.css";

export function Market() {
  const view = useOrderBook({ adapter: okx, symbol: "BTC-USDT" }, { levels: 25 });
  return <OrderBookLadder view={view} />;
}
```

## Features

- Apply each absolute size immediately. Zero removes a price. Raw rows retain the feed's decimal strings.
- Project best-first ladders, grouped ticks, cumulative totals, max depth, spread, midpoint and imbalance. Repeated reads reuse the same view until data changes.
- Observe connection phases, stale data, sequence gaps and retries through typed events. Inject a clock, socket factory and REST loader for offline tests.
- Use `useOrderBookLadder` for custom markup or opt into virtualized tables, a high-DPI canvas depth chart and a status badge.
- Test your UI with `createMockFeed()` or replay recorded JSON using `createReplay()` from `depthbook/testing`.

## Supported exchanges

| Import               | Public feed                              | Example pair | Continuity                                                            |
| -------------------- | ---------------------------------------- | ------------ | --------------------------------------------------------------------- |
| `depthbook/binance`  | Spot diff depth and REST snapshot        | `BTCUSDT`    | Inclusive first range, strict next `U`                                |
| `depthbook/okx`      | `books`, 400 levels per side             | `BTC-USDT`   | `prevSeqId` chain, signed CRC32 for legacy nonzero checksums          |
| `depthbook/coinbase` | Advanced Trade `level2` and `heartbeats` | `BTC-USD`    | Connection-wide `sequence_num`, including control messages            |
| `depthbook/kraken`   | Spot v2 `book`                           | `BTC/USD`    | Live unsigned top-10 CRC32; sequence is a local counter               |
| `depthbook/bybit`    | Spot v5 `orderbook`                      | `BTCUSDT`    | Increasing delta `u`, full replacement on every snapshot, no checksum |

The library does not place orders, authenticate users or provide durable history. Feeds may be unavailable depending on region, rate limits or browser policy. See [precision and feed limits](docs/architecture.md) before relying on a number.

## Why depthbook

| Concern        | Rolling your own                                                          | depthbook                                                                        |
| -------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Resync         | Buffer the right frame interval, reject gaps and cancel obsolete requests | Per-connection sequencing, retry jitter and generation checks                    |
| Checksums      | Preserve exact decimal text and handle exchange changes                   | Live Kraken top-10 CRC32 and legacy OKX CRC32 with an explicit unavailable state |
| Rendering      | Separate ingestion from React updates                                     | Immediate writes, frame-coalesced subscriptions and selectors                    |
| Virtualization | Manage scroll offsets, row keys and changing totals                       | Two fixed-height windows with price keys and overscan                            |
| Accessibility  | Implement table structure, keyboard scrolling and text alternatives       | Labeled tables, focusable scroll regions, motion-aware CSS and chart summary     |
| Types          | Connect each wire schema to UI code                                       | Inferred adapter options, typed events and readonly views                        |

## Alternatives

Choose an exchange SDK for account operations or broader venue-specific endpoints. Choose a charting library when you already have synchronized data and need a larger set of visualizations. A hand-rolled book can be simpler for a single static snapshot or a specialized protocol if you can own sequencing, reconnection and tests. For execution, use an independently audited data pipeline, not this display library.

## Compatibility

| Target       | Scope                                                                                                                                                           |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bun          | 1.5.0 is the development and test runtime.                                                                                                                      |
| Node.js      | Target 24+ with native fetch and WebSocket, or inject a compatible transport.                                                                                   |
| Browsers     | Modern ES2022 browsers with BigInt, WebSocket and fetch. Browser smoke tests use Chrome.                                                                        |
| React 18/19  | Optional peer for hooks and web components. Tests run on the pinned React 19 release.                                                                           |
| Modules      | ESM only, with declarations. CommonJS callers need dynamic import.                                                                                              |
| React Native | [Expo example](https://github.com/avhn/depthbook/blob/main/examples/expo/README.md) with headless hooks and native lists. Bundling verified, not device-tested. |

See [recipes](docs/recipes.md) for shared stores, custom feeds, Next.js, offline testing and server-side usage. The [usage policy](docs/usage-policy.md) describes runtime assumptions and versioning.

## FAQ

### How do I build a live order book in React?

Use the `Market` example above. For your own layout, `useOrderBookLadder(book, { levels: 20 })` returns bids, asks, stable row keys and a `getRowProps` function. The headless hook does not need a DOM; the supplied visual components do.

### How do I keep a Binance order book in sync with the depth snapshot?

Subscribe first, then request the snapshot. Discard buffered ranges ending at or before `lastUpdateId`. The first applicable range must include `lastUpdateId + 1`. Each later range must start at the prior end plus one. A failed check clears the view and starts a new connection. See the [state machine](docs/architecture.md).

### How do I validate the OKX order book checksum?

Do not compare the current fixed `0` to a computed CRC. [OKX deprecated that signal on 2026-06-23](https://www.okx.com/docs-v5/log_en/#2026-06-23-deprecation-of-checksum-field-in-order-book-channels). Validate `prevSeqId` instead. For older captures `okxChecksum(bids, asks)` interleaves the best 25 raw levels, preserving trailing zeros, and returns a signed 32-bit CRC. The adapter checks nonzero legacy values before publication.

### How do I verify the Kraken order book checksum?

The `kraken` adapter checks each snapshot and update automatically. Read `book.getSnapshot().checksum` for `verified`. To verify a capture yourself, call `krakenChecksum(bids, asks)` with the original best-first decimal pairs before grouping. It concatenates the best ten asks, then ten bids, strips decimal points and leading zeros, preserves trailing zeros and computes the [unsigned CRC32](https://docs.kraken.com/api/docs/guides/spot-ws-book-v2/). A mismatch clears the book and triggers a resync. The local sequence counter does not detect lost messages, and the checksum does not cover deeper levels.

Kraken needs `JSON.parse` reviver `context.source`: Chrome/Edge 114+, Firefox 135+, Safari 18.4+, Bun 1.1.43+ or Node.js 21+. Without it, parsing fails with code `invalid` instead of validating rounded quantities. See [runtime requirements](docs/usage-policy.md#kraken-runtime-requirement).

### How do I group order book price levels by tick size?

Call `book.getView({ grouping: "0.05", levels: 20 })`. Bids round down and asks round up. Integer-scaled decimal math determines the buckets and sums quantities before the top 20 groups are selected. Spread and midpoint still use the raw quotes.

### How do I avoid rerendering on every WebSocket message?

Subscribe instead of triggering a render in each message handler. `useOrderBook(book, {}, view => view.mid)` selects only the midpoint. The store notifies at most once per frame and React compares selections with `Object.is`. Return a primitive or stable reference, not a new object on each notification.

Try **Mock > Stress** in the [demo](https://avhn.github.io/depthbook/) and toggle **Coalesce to frames**. One headless Chrome run targeted 2,000 updates/s with 50 levels, native grouping and a 1440 x 850 viewport at DPR 2:

| Coalescing | Applied updates/s | React commits/s | Chart and ladder render p95 |
| ---------- | ----------------: | --------------: | --------------------------: |
| On         |             2,018 |              60 |                      0.5 ms |
| Off        |             1,158 |           1,158 |                      0.2 ms |

These are short samples, not throughput guarantees. React Profiler measures render time per commit, not total CPU time or paint. Run `bun run site:build` and `bun run site:test` to compare on your machine.

## Local development

Use Bun 1.5.0. No network is needed for tests after dependency installation.

```sh
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun run format:check
bun test --coverage
bun run build
bun run site:dev
```

Run `bun examples/top.ts` for public Binance quotes or `bun examples/index.html` for the React example. `bun run bench` measures local operations, not wire throughput. [Contributing](CONTRIBUTING.md) lists packaging, Chrome and live checks. [MIT license](LICENSE).

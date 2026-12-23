# Changelog

## 0.2.0

Quiet markets stay live, a wrong symbol stops the book instead of being retried forever, and every `error` event names its market. Most apps can upgrade without a change.

### New

- **Quiet markets.** On every exchange except Coinbase, a market in which nothing changed for 30 seconds used to count as broken, and the book reconnected again and again. Now any answer from the exchange keeps it live. If no level changes for `staleMs`, the book checks itself against a second connection in the background. When that one takes over, the status stays `live`. The longer a market stays quiet, the rarer the checks get. After three failed ones in a row, the book reconnects. A quiet Binance pair also opens at once. It used to wait for its first change, which can take minutes.
- **The error code `rejected`.** An unknown symbol, a depth the exchange does not offer or a runtime without `WebSocket` used to be retried forever. The book now stops with this code, and `start()` tries again. If nothing listens to `error`, the refusal is printed with `console.error`. In a browser, Binance hides its answer to an unknown symbol. The book keeps trying there, and the message says that the symbol may be wrong.
- **Errors you can act on.** Messages start with the exchange and the market. They include the exchange's own answer, the value that was wrong or the message that could not be read, as in `Binance BTCUSDT: Update 14 does not follow 10`.
- **Every spot pair.** The types of Binance and Bybit symbols no longer list quote assets, so a new quote asset works without a new release. Binance pairs with Chinese names work too.
- **`limit: 7500` on Binance**, its new maximum for a snapshot.
- **Lists of markets.** `OrderBookOptions[]` holds markets of different exchanges, for a component that [switches between them](https://github.com/avhn/depthbook/blob/main/docs/recipes.md#switch-between-exchanges).
- **Better documentation.** Every property has a doc comment, which your editor shows, and the [API reference](https://github.com/avhn/depthbook/blob/main/docs/api.md) is generated from them. [`llms.txt`](https://github.com/avhn/depthbook/blob/main/llms.txt), the one-page guide for coding agents, has been rewritten.

### Changed

- Kraken follows 100 levels per side by default, no longer 10. Set `adapterOptions: { depth: 10 }` to go back.
- `ErrorCode` has one more member. A `switch` that covers every code needs a case for `rejected`.
- When an exchange answers over the socket that it is busy or that you ask too often, the code is now `transport` and no longer `invalid`.
- `OrderBookOptions`, `Adapter` and `BookInput` without type arguments stand for any exchange. They used to stand for an exchange without options. If your books share settings typed as `Partial<OrderBookOptions>`, name the ones you share: `Pick<OrderBookOptions, "staleMs" | "transport">`.
- In an adapter of your own:
  - An empty array from `parse` now means that the exchange still answers.
  - Throw a `BookError` with the code `rejected` if the exchange refuses the symbol for good. A `BookError` keeps its code. Any other error that `parse` throws now has the code `invalid`, no longer `transport`.
  - If the feed has a REST snapshot, the book sends `ping` as soon as it has one that no update has joined yet. If `parse` then returns an empty array, the book is live. When the built-in fetch gets HTTP 400 or 404, the book stops with `rejected`. It used to retry.
  - The regular pings start when the book is live, no longer when the socket opens. A ping that is followed by silence is not repeated.
- In a transport of your own, `socket` can be called while an earlier socket is still open. `onclose` accepts a close event, and its code and reason end up in the error message. When the exchange answers with an error, let `fetch` return its JSON instead of throwing. Only then can the book recognize that Binance refuses a symbol.
- In a scheduler of your own, `frame` no longer has to return a cancel function. It can also run its callback at once, which gives you an `update` after every single change.
- When an `update` listener closes or restarts the book, the listeners after it no longer get the old state. They get the new one with the next frame.
- `off` no longer returns a function.
- The core grew from 3.5 to 4.5 kB (minified, gzip).

### Fixed

- The ladder no longer collapses inside a flex container.
- When Binance announces that a server will shut down, the book no longer takes that for an unreadable message.
- `staleMs` can be longer than 24 days. The timer used to overflow and run out at once.
- `--db-font-size` changes the column titles too, not only the rows.
- The function that `on` and `subscribe` return does nothing when you call it again, as documented. It used to remove the listener even if you had added it again in between.

## 0.1.0

- Headless TypeScript order book with per-feed continuity checks, automatic recovery, readonly projections and coalesced notifications.
- Public adapters for Binance spot, OKX books, Coinbase Advanced Trade, Kraken v2 and Bybit v5 spot. Kraken verifies live top-10 CRC32 values. OKX live checksum zero is unavailable; signed CRC32 remains supported for older nonzero captures.
- React hooks, virtualized ladder tables, depth canvas, status badge and optional CSS.
- Mock and replay transports, captured public fixtures, generated convergence checks, runnable examples and an interactive showcase.
- A standalone [Expo example](https://github.com/avhn/depthbook/tree/main/examples/expo) with an offline mock, native depth lists and public Binance, OKX, Coinbase and Bybit feeds.
- A **Stress** mode in the demo's mock feed: up to 2,000 updates/s with frame coalescing on or off, comparing applied updates, React commits, render p95 and estimated dropped frames.
- `createMockFeed` delivers high-rate updates individually in bounded bursts.
- Release automation that publishes new versions with npm provenance and creates GitHub Releases from this changelog.

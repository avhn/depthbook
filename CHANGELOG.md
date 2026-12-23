# Changelog

## 0.3.0

React components can share one connection without any wiring, and the demo page is new. Most apps can upgrade without a change. The exceptions are listed under Changed.

### New

- **`useOrderBookConnection(options)`** opens a connection for as long as the component is mounted and returns the book. Pass that book to every component that shows part of the market. It replaces the `useMemo` and the effect with `start` and `close` that sharing a connection used to take. [The recipe](https://github.com/avhn/depthbook/blob/main/docs/recipes.md#share-one-connection-between-components) shows it.
- **`useOrderBookStatus(book)`** gives you the status without a render for every price change.
- **`SyncStatusBadge` takes children**, so it can speak your app's language instead of showing the name of the state.
- **Slow connections in the simulated market.** With `feed.setLatency(500)` a connection takes half a second to open, so you can see your app wait.
- **A new [demo page](https://avhn.github.io/depthbook/).** Pick an exchange and any of its symbols, lose an update on purpose and watch the book recover. Only Bybit cannot do that, because its numbers do not show a loss. Next to it is the code for the book you see.
- Optional settings accept `undefined`, also with `exactOptionalPropertyTypes`. You can write `{ levels: 20, grouping: chosen }` when nothing has been chosen yet. The same goes for the optional properties of an adapter and its frames.
- CI now runs the React tests on the packed library with React 18, next to those with React 19.

### Changed

- With `intervalMs`, a new status no longer waits for the interval. Prices used to stay on screen for up to `intervalMs` after a book had lost its connection. Now they are gone with the next frame.
- `createLadderFormat` leaves out the zeros that Binance and Kraken append to every number: `97000.01` and no longer `97000.01000000`. Name the decimals yourself to get a fixed number: `createLadderFormat(view, { price: 2, size: 8 })`.
- A server renders an empty book, even if you pass a hook one that is already live. A page starts out with what the server has rendered, and the two used to differ. To print prices on a server, pass `book.getView()` to the components.
- After a component is unmounted, its connection closes one microtask later. In React's StrictMode, that saves the second connection that every hook used to open in development.
- A symbol or an option that cannot work is refused right after `start()` has returned, no longer while it runs. Listeners that you add next now hear about it, also in an effect of the component that opened the connection. A test that reads the error right after `start()` has to wait for one microtask.
- A custom `adapter`, a `scheduler` or a simulated market that is created inside a component makes React stop with "Too many re-renders". It used to open another connection with every render. Create it outside of the component.
- With `exactOptionalPropertyTypes`, the types of the options no longer fit into a type of your own that allows a setting to be missing, but not `undefined`. Add `| undefined` to yours. If you wrote `Required<LadderFormat>` for the result of `createLadderFormat`, leave that out.
- Sizes in the simulated market grow with the distance from the midpoint, with a few large orders in between. If a test of yours contains its numbers, they are different now.

### Fixed

- The hooks no longer change a ref while rendering, which React does not allow.
- Lists and objects inside the `adapterOptions` of a custom adapter count by their values. Written inline, they used to open another connection with every render.
- A hook takes the socket and the snapshot of one connection from the same `transport`. If the component rendered again while the socket was opening, the snapshot used to come from the newer one.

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

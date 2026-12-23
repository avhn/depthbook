# Usage policy

## Versions

depthbook follows semantic versioning. Before 1.0 a minor release can break something, and a patch release cannot. The [changelog](https://github.com/avhn/depthbook/blob/main/CHANGELOG.md) says what changed and what to do about it.

The public API is what the [API reference](api.md) lists: the names, their types and behavior, the events and the CSS variables. The options, the exit codes and the JSON of the command line belong to it too, but not its text. Everything else can change in any release, for example the files inside `dist`, the HTML and class names of the components, the prices of the simulated market and the wording of error messages. A correction can also make the library refuse data that it used to accept.

A name that is going away is marked `@deprecated` first and stays for at least one more minor release. Security problems and changes at an exchange can make that impossible.

## Runtimes

- ES2022 with BigInt, `WebSocket`, `fetch` and `AbortController`. There is no CommonJS build, but `require` works in Node.js 22.12 and newer.
- Current browsers. The browser tests run in Chrome only. The stylesheet needs `color-mix()`, which Chrome and Edge have since version 111, Firefox since 113 and Safari since 16.2.
- Node.js 22 or newer. Older versions have no `WebSocket`, so pass one with the `transport` option.
- TypeScript 5.4 or newer, with `moduleResolution` set to `bundler`, `node16` or `nodenext`.
- React 18 or newer for `depthbook/react`. The components need a DOM, the hooks do not.

### Kraken

Kraken's checksum counts trailing zeros, so the adapter has to see the digits as they were sent. It gets them from [the third argument of a `JSON.parse` reviver](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/parse#browser_compatibility), which Chrome and Edge have since version 114, Firefox since 135, Safari since 18.4, Node.js since 21 and Bun since 1.1.43.

Anywhere else the book stops with the code `rejected` and says that the runtime is the reason. It does not guess the zeros.

## Exchanges

Only public market data is used. Nothing in this library takes a key, places an order or reads an account.

An exchange can change or close a feed, limit connections, or block a region, and its own terms apply to the data: [Binance](https://developers.binance.com/docs/binance-spot-api-docs/web-socket-streams), [OKX](https://www.okx.com/docs-v5/en/), [Coinbase](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/websocket/websocket-channels), [Kraken](https://docs.kraken.com/api/docs/guides/spot-ws-book-v2/) and [Bybit](https://bybit-exchange.github.io/docs/v5/websocket/public/orderbook). The MIT license covers this code, not the data or the names of the exchanges.

Every book has its own connection, and opens a second one for a moment to check a quiet market or to leave a connection that is about to end. On Binance, each of these connections also requests a snapshot, and so does a book when half of the levels of its last one are used up. Share a book when several parts of an app show the same market, and close it when nobody is looking.

The exchanges count everything that comes from your address, and one book does not know about another. So open many books one after another, a few per second. OKX accepts three new connections per second. Binance allows requests with a total weight of 6,000 per minute, and a snapshot with 1,000 levels weighs 50 ([other sizes](api.md#binanceoptions)), so at most 120 books can start in one minute.

After a failure the book waits longer each time, and at least as long as the exchange asks.

Do not trade on what you see here. Prices can be late, rounded or wrong while the status is `live`, and the [license](https://github.com/avhn/depthbook/blob/main/LICENSE) gives no warranty.

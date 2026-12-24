# Usage policy

## Versions

depthbook follows [semantic versioning](https://semver.org). The [changelog](https://github.com/avhn/depthbook/blob/main/CHANGELOG.md) says what changed and what to do about it. Only the latest version gets fixes.

Apart from the exceptions below, only a major release changes or removes:

- what the [API reference](api.md) lists: names, types, behavior, events and the defaults of options
- the CSS variables, the classes `db-ladder`, `db-chart` and `db-status`, the attributes `data-side`, `data-layout` and `data-state`, and the ARIA roles of the components
- the arguments, their defaults, the exit codes and the JSON of the command line
- the lowest supported version of React, and the rule that the package has no runtime dependencies

A minor release can add to all of this. Four additions can reach code that you have already written:

- `ErrorCode` can get another member, and `TestFailure` with it, so give a `switch` over one a `default`. A book has six states, and no minor release adds one.
- Objects that you receive can get more properties, and so can the JSON of the command line. In a type that a component takes back, such as `OrderBookView`, a new property is optional. `OrderBook` and `ManualBook` are different: only depthbook makes them, so they can get more methods.
- Interfaces that you implement, such as `Adapter` or `Transport`, can get more optional members.
- `parse` of a built-in adapter can return another word next to `"closing"` and `"confirmed"`. If you call it yourself, pass on what you do not know.

A minor release can also change the English words and the look of the components, correct an ARIA role that is wrong for screen readers, and stop supporting a Node.js version that gets no more security updates, or browsers and TypeScript versions that are more than two years old.

Everything else can change in any release: the files inside `dist`, all other classes and the HTML of the components, the wording of errors after the name of the market, the prices of the simulated market, and every duration that is not the default of an option. That goes for those in the API reference too, such as the 15 seconds between two pings. A correction can make the library refuse data that it used to accept.

A name that is going away is marked `@deprecated` and stays until the next major release. Two things can force an earlier change: a security problem, and an exchange that changes or closes its feed. If Binance no longer offers 7,500 levels, `limit: 7500` cannot stay.

## Runtimes

- ES2022 with BigInt, `WebSocket`, `fetch` and `AbortController`. There is no CommonJS build, but `require` works in Node.js 22.12 and newer.
- The browsers of the last two years. CI runs the demo in Chrome, Firefox and WebKit, the engine of Safari. Older ones work if they have `color-mix()` for the stylesheet: Chrome and Edge since version 111, Firefox since 113 and Safari since 16.2.
- Node.js 22 or newer. Older versions have no `WebSocket`. They may work if you pass one as `transport`, but nobody tests that.
- Bun 1.5, which runs the tests. Deno and edge workers are not tested.
- TypeScript 5.4 or newer. CI compiles the examples with 5.4 and with a current version. `moduleResolution` has to be `bundler`, `node16` or `nodenext`. For `require`, it takes 5.8 and `nodenext`.
- React 18 or newer for `depthbook/react`. The components need a DOM. The hooks do not, so they should work in React Native, but nobody has tried them on a device yet.

### Kraken

Kraken's checksum counts trailing zeros, so the adapter has to see the digits as they were sent. It gets them from [the third argument of a `JSON.parse` reviver](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/parse#browser_compatibility), which Chrome and Edge have since version 114, Firefox since 135, Safari since 18.4, Node.js since 21 and Bun since 1.1.43.

Anywhere else the book stops with the code `rejected` and says that the runtime is the reason. It does not guess the zeros.

## Exchanges

Only public market data is used. Nothing in this library takes a key, places an order or reads an account.

An exchange can change or close a feed, limit connections, or block a region, and its own terms apply to the data: [Binance](https://developers.binance.com/docs/binance-spot-api-docs/web-socket-streams), [OKX](https://www.okx.com/docs-v5/en/), [Coinbase](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/websocket/websocket-channels), [Kraken](https://docs.kraken.com/api/docs/guides/spot-ws-book-v2/) and [Bybit](https://bybit-exchange.github.io/docs/v5/websocket/public/orderbook). The MIT license covers this code, not the data or the names of the exchanges.

Every book from `createOrderBook` has its own connection, and opens a second one for a moment to check a quiet market or to leave a connection that is about to end. On Binance, each of these connections also requests a snapshot, and so does a book when half of the levels of its last one are used up. Share a book when several parts of an app show the same market, and close it when nobody is looking.

The exchanges count everything that comes from your address, and one book does not know about another. So open many books one after another. OKX accepts three new connections per second. Binance accepts [300 in five minutes](https://github.com/binance/binance-spot-api-docs/blob/master/web-socket-streams.md), so one per second. It also allows requests with a total weight of 6,000 per minute, and a snapshot with 1,000 levels weighs 50 ([other sizes](api.md#binanceoptions)).

After a failure the book waits longer each time, and at least as long as the exchange asks.

Do not trade on what you see here. Prices can be late, rounded or wrong while the status is `live`, and the [license](https://github.com/avhn/depthbook/blob/main/LICENSE) gives no warranty.

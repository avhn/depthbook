# Usage and compatibility policy

## Versioning

The package uses semantic versioning. While pre-1.0, breaking changes may land in a minor release, not a patch. Pin a compatible minor or exact version. From 1.0 onward, breaking changes require a major release. Additive features use minor releases; compatible correctness and documentation fixes use patches.

The public API is the documented package exports, named types, method behavior, event payloads and CSS variables listed in the [API reference](api.md). Internal files, generated output names, DOM nesting, class names, mock distribution, example code, benchmark results, exact error wording and undocumented exchange fields are not stable API. Correctness fixes can reject invalid data that previously appeared to work.

Mark deprecated names with `@deprecated`, record a migration and replacement in the changelog, and retain them for at least one minor release before the next permitted breaking release. Security issues or upstream shutdowns may require immediate mitigation. Document exceptions explicitly. A public exchange can independently change endpoints, authentication rules, supported instruments or payloads at any time.

## Runtime targets

- ESM consumers with ES2022, BigInt, `AbortController`, timers and standard WebSocket/fetch APIs. Bun 1.5.0 is the development runtime. Target Node.js 24+ for built-in WebSocket and fetch, or inject transport. No CommonJS build. TypeScript 5.4+ with bundler, Node16 or NodeNext resolution is recommended for the `NoInfer` contracts.
- Target current and previous stable Chrome, Edge, Firefox and Safari with the above features. Local browser smoke uses installed Chrome; this is not a full cross-browser test matrix. The optional UI uses CSS Grid, a 2D canvas and `ResizeObserver` with a window resize fallback.
- React 18 and 19 are the intended hook targets. The optional peer is `>=18`; newer majors are not automatically certified. CI uses the pinned development React version. Hooks can render on the server without opening a connection. The provided visual components and stylesheet target the web. Non-DOM renderers need their own presentation and compatible platform APIs. No claim of tested React Native support.

### Kraken runtime requirement

Only the Kraken adapter additionally requires `JSON.parse` reviver `context.source`. According to [MDN browser compatibility data](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/parse#browser_compatibility), support starts at Chrome 114, Edge 114, Firefox 135, Safari and iOS Safari 18.4, Bun 1.1.43 and Node.js 21.0.0. These are feature minimums, not a full runtime test matrix or a change to the Node.js 24+ target above.

Without source text, decoding a price or quantity fails with `BookError` code `invalid` and message `Kraken requires JSON.parse reviver source support`. The engine clears depth and schedules a retry. Call `close()` on a permanently unsupported runtime or choose another feed. The demo detects this before connecting. Never fall back to re-serializing parsed floats: that destroys significant trailing zeros.

## Public data only

Use only the public feeds. No account, order, portfolio or authenticated channel is part of this library. Never embed credentials in client code. Read the current terms and [Binance](https://developers.binance.com/docs/binance-spot-api-docs/web-socket-streams), [OKX](https://www.okx.com/docs-v5/en/) [Coinbase](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/websocket/websocket-channels), [Kraken](https://docs.kraken.com/api/docs/guides/spot-ws-book-v2/) and [Bybit](https://bybit-exchange.github.io/docs/v5/websocket/public/orderbook) documentation. Access and redistribution rights may vary by region and application. The MIT license covers this software, not exchange data or trademarks.

Respect connection, subscription and REST weight limits. Share one connection per market when practical. Backoff is not a rate-limit guarantee. Close unused books, stop retries for blocked endpoints and use the offline mock when live data is inappropriate. Browser CORS permissions can change independently of this package.

This is display and educational software, not financial infrastructure, advice, a matching engine or an execution service. Data can be stale, partial, rounded, unavailable or incorrect. Never infer safety from a `live` badge. The [MIT license](../LICENSE) provides no warranty.

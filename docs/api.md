# API reference

All entry points are ESM. Import from `depthbook` or a documented subpath, not `dist`. The [examples](../examples) are type checked, and both README quickstarts are compared to their sources during tests.

## `depthbook`

### `createOrderBook(options): OrderBook`

Construction is synchronous, idle and safe during server rendering. `OrderBookOptions<S, O>` infers `S` and `O` from `adapter`; `symbol` and `adapterOptions` must match that adapter. For a reusable object use `satisfies OrderBookOptions<BinanceSymbol, BinanceOptions>` with the types exported by `depthbook/binance`.

| Option           | Type             | Behavior                                                                           |
| ---------------- | ---------------- | ---------------------------------------------------------------------------------- |
| `adapter`        | `Adapter<S, O>`  | Required. The protocol and sequence policy.                                        |
| `symbol`         | `S`              | Required. One product per connection.                                              |
| `adapterOptions` | `O`              | Optional protocol settings passed to `connect`.                                    |
| `depthLimit`     | positive integer | Limit raw rows per side available to views. Default: all known. Not a storage cap. |
| `intervalMs`     | positive integer | Replace frame scheduling with a fixed notification delay.                          |
| `staleMs`        | positive integer | Connection, initial sync and inactivity deadline. Default 30000 ms.                |
| `transport`      | `Transport`      | Optionally replace `socket`, `fetch` or both.                                      |
| `scheduler`      | `Scheduler`      | Cancellable `after(ms, fn)`, `frame(fn)`, and `random()` for jitter.               |

Bad numeric options throw `RangeError` synchronously. Start/close are idempotent and a closed book may restart. The owner controls its lifetime; removing the last listener does not stop a connection.

| Method              | Result                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| `start()`           | Connect, subscribe and synchronize.                                                                         |
| `close()`           | Invalidate the connection, clear depth and cancel work. A final coalesced update can still report `closed`. |
| `getSnapshot()`     | `BookSnapshot`, reference-stable until a change.                                                            |
| `getView(options?)` | Memoized `OrderBookView` with no rows outside `live`.                                                       |
| `subscribe(fn)`     | Subscribe to coalesced changes. Returns an idempotent `Cancel` function.                                    |
| `on(name, fn)`      | Subscribe to a typed `BookEvents` payload. Returns `Cancel`.                                                |
| `off(name, fn)`     | Immediately remove the same function and return an idempotent remover.                                      |

### `BookSnapshot`, `SyncStatus`, `BookEvents`

`version` advances on status transitions and accepted frames. `updates` counts accepted frames for the lifetime of the book, including snapshots and sequenced Coinbase control messages. `seq` and `ts` (Unix milliseconds) are nullable. REST snapshot time is receipt time. `checksum` is `verified` for a checked frame and `unavailable` otherwise. Only consume prices in `live`.

| Event    | Payload                              | Delivery                                                                                     |
| -------- | ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `update` | Latest `BookSnapshot`                | At most once per animation frame or configured interval. Intermediate states may be skipped. |
| `status` | `SyncStatus`                         | Immediate. A nested transition supersedes the earlier payload.                               |
| `error`  | `BookError`                          | Error code, message, optional cause.                                                         |
| `resync` | `SyncStatus` narrowed to `resyncing` | Failed attempt, `error` and jittered `delay` in milliseconds.                                |

States: `idle`, `connecting`, `buffering`, `snapshot`, `replaying`, `live`, `stale`, `error`, `resyncing`, `closed`. `stale` and `error` include an `error`. `resyncing` adds a one-based `attempt` and `delay`. See [transitions](architecture.md).

`BookError` extends `Error`. `ErrorCode` is `gap`, `checksum`, `transport`, `stale`, `invalid` or `listener`. A synchronous listener exception produces a `listener` error without invalidating the feed. Exceptions thrown by error observers are contained. Handle any rejected promises within asynchronous listeners yourself.

### `getView({ levels, grouping })`

`ViewOptions.levels` defaults to 20 per side. `grouping` is an optional positive plain decimal string, for example `"0.25"`. Invalid levels throw `RangeError`; invalid ticks throw `BookError` with code `invalid`. No symbol-specific tick sizes are assumed.

`OrderBookView.bids` and `.asks` are readonly `PriceLevel[]`. Best price comes first. `price` and `size` are strings; `total` is cumulative base size including this row. `maxTotal` is the larger displayed side total or zero. `spread = bestAsk - bestBid` and `mid = (bestAsk + bestBid) / 2` use ungrouped quotes and are `null` if either side is absent. `imbalance = (bidTotal - askTotal) / (bidTotal + askTotal)` uses displayed totals, or zero if both sides are empty. Treat all returned data as immutable. See [precision](architecture.md#precision-and-depth).

### `defineAdapter(adapter)`

Use a typed `connect(symbol, options?)` to infer the `Adapter` generics or specify `defineAdapter<S, O>`. Keep per-connection state inside `connect`. It returns a `Feed` with a WebSocket `url`, optional `subscribe` array of text commands, optional `ping`, a synchronous `parse(text)` and optionally `snapshot: { url, parse(json) }` for a REST bridge. `parse(text)` returns zero or more normalized `Frame` objects. Reject malformed data before mutation. `Level` is `[price, size]` with two decimal strings.

Each frame has `kind: "snapshot" | "delta"`, nonnegative safe integer `seq`, `ts`, `bids`, `asks` and optionally `prevSeq`, `firstSeq` and `checksum`. `sequence(previous, delta, first)` returns `"apply"`, `"drop"` or `"gap"`. `first` stays true until a delta is applied. `feedDepth` is a protocol cap, not a presentation setting. If a checksum is present, `checksum(bids, asks)` must return the same number given up to 25 best raw levels on each side. See `src/binance.ts`, `src/okx.ts` and `tests/types.test.ts` for complete definitions.

`Transport.socket(url)` returns a `Socket` with assignable `onopen`, `onmessage({ data })`, `onclose`, `onerror` handlers and `send(text)` and `close()` methods. Open asynchronously after handlers are installed. `Transport.fetch(url, signal)` resolves to decoded JSON and should honor cancellation. The scheduler must defer callbacks, return cancel functions and supply a random value in `[0, 1)`.

## Exchange subpaths

- `depthbook/binance`: `binance`, `BinanceSymbol`, `BinanceOptions`. Uppercase concatenated pair with a common quote asset. `limit`: 5, 10, 20, 50, 100, 500, 1000 (default) or 5000. `speed`: 100 (default) or 1000 ms. A larger snapshot may have a higher request weight.
- `depthbook/okx`: `okx`, `OkxSymbol`, `okxChecksum(bids, asks)`. Hyphenated identifiers such as `BTC-USDT`. The helper computes a legacy signed CRC32, not a current exchange guarantee.
- `depthbook/coinbase`: `coinbase`, `CoinbaseSymbol`. Hyphenated IDs such as `ETH-USD`. Subscribes to `level2` and `heartbeats` without a JWT. The server replies on `l2_data`.
- `depthbook/kraken`: `kraken`, `KrakenSymbol`, `KrakenOptions`, `krakenChecksum`. Use `BTC/USD` and retain raw JSON text. Live spot v2 checksums require [reviver source support](usage-policy.md#kraken-runtime-requirement).
- `depthbook/bybit`: `bybit`, `BybitSymbol`, `BybitOptions`. Use `BTCUSDT`. Spot v5 snapshots replace both sides, including after a service restart.

Template literal types catch common format mistakes, not listing status, all invalid characters or regional availability. The exchange is authoritative.

## `depthbook/react`

`BookInput<S, O>` is an `OrderBook` or `OrderBookOptions<S, O>`. An existing book is borrowed. Passing options creates and starts a book after mount and closes it on cleanup. Inline primitive settings and shallow-equal option literals are supported. Keep the adapter, scheduler and nested option identities stable. Inline socket and fetch callbacks are read at the next connection or request, rather than reconnecting for each render. Use one shared book if multiple components need the same feed.

| Export                                     | Contract                                                                                                                                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `useOrderBook(input, options?, selector?)` | Returns a view, or the result of `BookSelector<T>(view, snapshot)`. `Object.is` compares results. Use stable selectors for derived objects.                                                |
| `useOrderBookLadder(input, options?)`      | Returns a `LadderModel`: `view`, `bids`, `asks` and `getRowProps(row): RowProps`. `LadderRow` extends `PriceLevel` with `key`, `side` and `fraction`. Pass `key` separately.               |
| `OrderBookLadder`                          | `LadderProps`: `view`, optional `height` (320) and `rowHeight` (28) in CSS pixels. Two independently scrollable labeled tables. Tab into a side and use arrows, Page Up/Down, Home or End. |
| `DepthChart`                               | `DepthChartProps`: `view`, optional `height` (180). Cumulative base size against price. Responsive canvas with a text alternative.                                                         |
| `SyncStatusBadge`                          | `SyncStatusBadgeProps`: `status`. Polite status region.                                                                                                                                    |

`depthbook/react/styles.css` is optional. Override `--db-bid`, `--db-ask`, `--db-bar-opacity`, `--db-focus`, `--db-font-size`, `--db-muted` and `--db-line` on an ancestor. The flash animation only runs with no reduced-motion preference. During SSR use options or the same initially idle state on the server and client. Start borrowed books after hydration.

## `depthbook/testing`

`createMockFeed(random?)` returns a `MockFeed`. Call `createOrderBook(feed.options)`, then `start()`. Change positive integer updates per second with `setRate`, random walk ticks with `setVolatility`, and skip a sequence with `injectGap()`. This is not a model of trading activity.

`createReplay(rest?)` returns a `Replay` with `transport`, `open()`, `send(textOrObject)` and `disconnect()`. Pass its transport when constructing the book, call `start()` then `open()`, and send wire objects in order. For REST adapters await a microtask to complete the snapshot. Use one replay per book. See [fixture tests](../tests/adapters.test.ts).

## Core export reference

The examples below are excerpts of [one checked TypeScript module](../examples/reference.tsx). Its names are shared between examples. For types, parameters describe the type arguments or required fields and returns describes the represented value. See [recipes](recipes.md) for complete examples.

### `createOrderBook`

**Signature:** `createOrderBook<S, O>(options: OrderBookOptions<S, O>): OrderBook`

**Parameters:** Adapter, symbol and optional synchronization settings from the table above.

**Returns:** An idle store. Call start after registering listeners.

**Example:** `const raw = createOrderBook(options);`

### `OrderBookOptions`

**Signature:**

```ts
interface OrderBookOptions<S extends string = string, O extends object = Record<string, never>> {
  readonly adapter: Adapter<S, O>;
  readonly symbol: NoInfer<S>;
  readonly adapterOptions?: NoInfer<O>;
  readonly depthLimit?: number;
  readonly staleMs?: number;
  readonly intervalMs?: number;
  readonly transport?: Transport;
  readonly scheduler?: Scheduler;
}
```

**Parameters:** S is the symbol constraint. O describes optional adapter settings. These infer from the adapter, not the symbol literal.

**Returns:** A readonly constructor configuration, not a connected book.

**Example:** `const options: OrderBookOptions<BinanceSymbol, BinanceOptions> = { adapter: binance, symbol: pair, adapterOptions: limits, };`

### `OrderBook`

**Signature:**

```ts
interface OrderBook {
  readonly start: () => void;
  readonly close: () => void;
  readonly getView: (options?: ViewOptions) => OrderBookView;
  readonly getSnapshot: () => BookSnapshot;
  readonly subscribe: (listener: () => void) => Cancel;
  readonly on: <K extends keyof BookEvents>(
    event: K,
    listener: (value: BookEvents[K]) => void,
  ) => Cancel;
  readonly off: <K extends keyof BookEvents>(
    event: K,
    listener: (value: BookEvents[K]) => void,
  ) => Cancel;
}
```

**Parameters:** No type parameters. See the method table above for lifecycle, read and subscription arguments.

**Returns:** The public reader and lifecycle controller; no direct write method.

**Example:** `const book: OrderBook = raw;`

### `BookSnapshot`

**Signature:**

```ts
interface BookSnapshot {
  readonly version: number;
  readonly status: SyncStatus;
  readonly seq: number | null;
  readonly ts: number | null;
  readonly updates: number;
  readonly checksum: "verified" | "unavailable";
}
```

**Parameters:** No input. Read with getSnapshot().

**Returns:** Version, status, nullable sequence and timestamp, accepted update count and checksum health. Repeated reads retain identity until a change.

**Example:** `const snapshot: BookSnapshot = book.getSnapshot();`

### `SyncStatus`

**Signature:**

```ts
type SyncStatus =
  | { readonly state: "idle" }
  | { readonly state: "connecting" }
  | { readonly state: "buffering" }
  | { readonly state: "snapshot" }
  | { readonly state: "replaying" }
  | { readonly state: "live" }
  | { readonly state: "closed" }
  | { readonly state: "stale"; readonly error: BookError }
  | { readonly state: "error"; readonly error: BookError }
  | {
      readonly state: "resyncing";
      readonly error: BookError;
      readonly attempt: number;
      readonly delay: number;
    };
```

**Parameters:** Discriminate by state before reading error, attempt or delay.

**Returns:** One of the ten lifecycle variants in the transition guide.

**Example:** `const status: SyncStatus = snapshot.status;`

### `BookEvents`

**Signature:**

```ts
interface BookEvents {
  readonly status: SyncStatus;
  readonly error: BookError;
  readonly update: BookSnapshot;
  readonly resync: Extract<SyncStatus, { state: "resyncing" }>;
}
```

**Parameters:** Index by update, status, error or resync.

**Returns:** The matching payload type for on and off handlers.

**Example:** `const topic = "resync" as const satisfies keyof BookEvents;`

### `Cancel`

**Signature:** `type Cancel = () => void`

**Parameters:** No arguments. Call the handle returned by a subscription or timer.

**Returns:** Nothing. Repeated cancellation is safe.

**Example:** `const stop: Cancel = book.on(topic, (event) => console.log(event.delay));`

### `BookError`

**Signature:** `new BookError(code: ErrorCode, message: string, options?: ErrorOptions)`

**Parameters:** Machine code, human-readable message and optional cause.

**Returns:** An Error instance with readonly code. Do not match message text.

**Example:** `const fault = new BookError(code, "Missing update");`

### `ErrorCode`

**Signature:** `type ErrorCode = "gap" | "checksum" | "transport" | "stale" | "invalid" | "listener"`

**Parameters:** Choose the failure category rather than a message.

**Returns:** A string literal suitable for logging or UI branching.

**Example:** `const code: ErrorCode = "gap";`

### `ViewOptions`

**Signature:**

```ts
interface ViewOptions {
  readonly levels?: number;
  readonly grouping?: string;
}
```

**Parameters:** Positive row count per side and optional decimal tick string.

**Returns:** A reusable projection request. This does not change feed depth.

**Example:** `const projection: ViewOptions = { levels: 10, grouping: "0.05" };`

### `OrderBookView`

**Signature:**

```ts
interface OrderBookView {
  readonly bids: readonly PriceLevel[];
  readonly asks: readonly PriceLevel[];
  readonly maxTotal: number;
  readonly mid: number | null;
  readonly spread: number | null;
  readonly imbalance: number;
}
```

**Parameters:** No parameters. Produced by getView or the React hook.

**Returns:** Best-first sides, maxTotal, imbalance and nullable spread and mid. Empty sides until live.

**Example:** `const view: OrderBookView = book.getView(projection);`

### `PriceLevel`

**Signature:**

```ts
interface PriceLevel {
  readonly price: string;
  readonly size: string;
  readonly total: number;
}
```

**Parameters:** One grouped or ungrouped row on a single side.

**Returns:** Readonly price, absolute size and cumulative size from best through that row.

**Example:** `const best: PriceLevel | undefined = view.bids[0];`

### `Level`

**Signature:** `type Level = readonly [price: string, size: string]`

**Parameters:** Decimal text in feed order, price first.

**Returns:** A raw pair. Zero quantity removes the level.

**Example:** `const bid: Level = ["10.00", "1.25"];`

### `Frame`

**Signature:**

```ts
interface Frame {
  readonly kind: "snapshot" | "delta";
  readonly seq: number;
  readonly prevSeq?: number;
  readonly firstSeq?: number;
  readonly ts: number;
  readonly bids: readonly Level[];
  readonly asks: readonly Level[];
  readonly checksum?: number;
}
```

**Parameters:** Kind, sequence, timestamp, bid and ask arrays; optional firstSeq, prevSeq and checksum.

**Returns:** One normalized snapshot or batch of absolute replacements.

**Example:** `const frame: Frame = { kind: "snapshot", seq: 1, ts: 0, bids: [bid], asks: [] };`

### `defineAdapter`

**Signature:** `defineAdapter<S, O>(adapter: Adapter<S, O>): Adapter<S, O>`

**Parameters:** Name, connect, sequence and optional checksum and feedDepth. Annotate connect parameters to infer generics.

**Returns:** The same protocol with inferred types. No socket is opened.

**Example:** `const named = defineAdapter({ ...okx, name: "Public books" });`

### `Adapter`

**Signature:**

```ts
interface Adapter<S extends string = string, O extends object = Record<string, never>> {
  readonly name: string;
  readonly connect: (symbol: S, options?: O) => Feed;
  readonly sequence: Sequence;
  readonly checksum?: (bids: readonly Level[], asks: readonly Level[]) => number;
  readonly feedDepth?: number;
}
```

**Parameters:** Symbol and options types. The default options type disallows named settings.

**Returns:** A reusable protocol shared by independent books. Store mutable session state in connect.

**Example:** `const protocol: Adapter<OkxSymbol> = okx;`

### `Feed`

**Signature:**

```ts
interface Feed {
  readonly url: string;
  readonly subscribe?: readonly string[];
  readonly ping?: string;
  readonly parse: (text: string) => readonly Frame[];
  readonly snapshot?: { readonly url: string; readonly parse: (json: unknown) => Frame };
}
```

**Parameters:** One connection URL, parser, optional subscription commands, ping and REST descriptor.

**Returns:** A connection description. parse(text) produces a readonly frame array; snapshot.parse(json) produces one snapshot.

**Example:** `const feed: Feed = protocol.connect(instrument);`

### `Sequence`

**Signature:** `type Sequence = (previous: number, delta: Frame, first: boolean) => "apply" | "drop" | "gap"`

**Parameters:** Last accepted sequence, proposed delta and whether this is the first applicable delta.

**Returns:** Apply the delta, ignore it or trigger a new synchronization attempt.

**Example:** `const sequence: Sequence = (prev, d) => (d.seq === prev + 1 ? "apply" : "gap");`

### `Transport`

**Signature:**

```ts
interface Transport {
  readonly socket?: (url: string) => Socket;
  readonly fetch?: (url: string, signal: AbortSignal) => Promise<unknown>;
}
```

**Parameters:** Optional socket factory and decoded JSON loader accepting a URL and AbortSignal.

**Returns:** An injection object. Omitted operations use the runtime defaults.

**Example:** `const transport: Transport = tape.transport;`

### `Socket`

**Signature:**

```ts
interface Socket {
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  send(text: string): void;
  close(): void;
}
```

**Parameters:** Install open, close, error and message callbacks on the returned socket. send takes a string, close takes no arguments.

**Returns:** A text channel for one attempt. send and close return void.

**Example:** `const socket: Socket = transport.socket!("mock:");`

### `Scheduler`

**Signature:**

```ts
interface Scheduler {
  readonly after: (milliseconds: number, run: () => void) => Cancel;
  readonly frame: (run: () => void) => Cancel;
  readonly random: () => number;
}
```

**Parameters:** after takes milliseconds and a callback, frame takes a callback, random takes no arguments.

**Returns:** Both scheduling methods return Cancel. random returns a value in [0, 1) for jitter.

**Example:** `const timer: ReturnType<Scheduler["after"]> = scheduler.after(1000, stop);`

## Exports from `depthbook/binance`

### `binance`

**Signature:** `const binance: Adapter<BinanceSymbol, BinanceOptions>`

**Parameters:** connect takes a spot pair and optional depth and speed settings.

**Returns:** A feed with a public REST snapshot descriptor and WebSocket diff parser.

**Example:** `const spot = binance.connect(pair, limits);`

### `BinanceSymbol`

**Signature:**

```ts
type BinanceSymbol =
  `${Uppercase<string>}${"USDT" | "USDC" | "BTC" | "ETH" | "BNB" | "EUR" | "FDUSD" | "TRY"}`;
```

**Parameters:** Concatenate the uppercase base and one of USDT, USDC, BTC, ETH, BNB, EUR, FDUSD or TRY. Do not insert punctuation.

**Returns:** A typed spot pair. Runtime checks also reject separators.

**Example:** `const pair: BinanceSymbol = "BTCUSDT";`

### `BinanceOptions`

**Signature:**

```ts
interface BinanceOptions {
  readonly limit?: 5 | 10 | 20 | 50 | 100 | 500 | 1000 | 5000;
  readonly speed?: 100 | 1000;
}
```

**Parameters:** Snapshot levels per side and stream interval in milliseconds.

**Returns:** Options for adapterOptions or connect. Defaults are 1000 and 100 respectively.

**Example:** `const limits: BinanceOptions = { limit: 500, speed: 100 };`

## Exports from `depthbook/okx`

### `okx`

**Signature:** `const okx: Adapter<OkxSymbol>`

**Parameters:** connect takes the OKX instrument ID. No adapter-specific settings.

**Returns:** A books feed with a subscription, ping and sequence-linked updates. Uses the exchange limit of 400 rows per side.

**Example:** `const books = okx.connect(instrument);`

### `OkxSymbol`

**Signature:**

```ts
type OkxSymbol = `${Uppercase<string>}-${Uppercase<string>}`;
```

**Parameters:** Hyphenated OKX identifier, not a Binance-style concatenation.

**Returns:** An instrument string. This type does not verify market availability.

**Example:** `const instrument: OkxSymbol = "BTC-USDT";`

### `okxChecksum`

**Signature:** `okxChecksum(bids: readonly Level[], asks: readonly Level[]): number`

**Parameters:** Best-first ungrouped pairs, preserving the original decimal text. At most 25 levels per side are used.

**Returns:** Signed 32-bit legacy CRC32. Never compare a current fixed-zero field to this result.

**Example:** `const crc = okxChecksum([bid], [["11", "2"]]);`

## Exports from `depthbook/coinbase`

### `coinbase`

**Signature:** `const coinbase: Adapter<CoinbaseSymbol>`

**Parameters:** connect takes one Advanced Trade product ID.

**Returns:** A public level2 and heartbeats feed. After the initial snapshot, control messages also advance sequence.

**Example:** `const market = coinbase.connect(product);`

### `CoinbaseSymbol`

**Signature:**

```ts
type CoinbaseSymbol = `${Uppercase<string>}-${Uppercase<string>}`;
```

**Parameters:** A hyphenated product ID accepted by the public market endpoint.

**Returns:** A product string, not proof that the instrument is listed.

**Example:** `const product: CoinbaseSymbol = "ETH-USD";`

## Exports from `depthbook/kraken`

### `kraken`

**Signature:** `const kraken: Adapter<KrakenSymbol, KrakenOptions>`

**Parameters:** `connect(symbol, options?)` accepts a v2 spot pair and the number of levels to subscribe to. Replay JSON text, not parsed objects. `JSON.parse` reviver `context.source` is [required](usage-policy.md#kraken-runtime-requirement); the first price or quantity fails with code `invalid` if source text is unavailable.

**Returns:** An inline `book` feed. Each connection assigns a local counter starting at 1 to book messages only. The engine checks the unsigned top-10 CRC before exposing the new state. The counter cannot distinguish a network gap from a quiet market.

**Example:** `const krakenFeed = kraken.connect(krakenPair, krakenDepth);`

### `KrakenSymbol`

**Signature:**

```ts
type KrakenSymbol = `${Uppercase<string>}/${Uppercase<string>}`;
```

**Parameters:** A slash-separated v2 base and quote. Use BTC rather than XBT.

**Returns:** A typed Kraken pair, not a guarantee that the instrument is listed.

**Example:** `const krakenPair: KrakenSymbol = "BTC/USD";`

### `KrakenOptions`

**Signature:**

```ts
interface KrakenOptions {
  readonly depth?: 10 | 25 | 100 | 500 | 1000;
}
```

**Parameters:** `depth` defaults to 10 per side. This sets the wire subscription, not the number of grouped rows displayed.

**Returns:** The options accepted by `adapterOptions` or `kraken.connect`. Higher depths still verify only ten levels per side.

**Example:** `const krakenDepth: KrakenOptions = { depth: 25 };`

### `krakenChecksum`

**Signature:** `krakenChecksum(bids: readonly Level[], asks: readonly Level[]): number`

**Parameters:** Raw decimal pairs sorted best first on each side after all updates and depth trimming. Pass bids first to the function. Internally it hashes the best ten asks first, then the best ten bids, retaining trailing zeros. Never supply grouped rows or reserialized numeric tokens.

**Returns:** Unsigned IEEE CRC32 from 0 through 4294967295. Unlike OKX's placeholder, zero is a possible Kraken checksum.

**Example:** `const unsigned = krakenChecksum([bid], [["11.0", "2.00"]]);`

## Exports from `depthbook/bybit`

### `bybit`

**Signature:** `const bybit: Adapter<BybitSymbol, BybitOptions>`

**Parameters:** `connect(symbol, options?)` accepts one uppercase spot pair and optional depth.

**Returns:** A public v5 spot `orderbook` feed. The normalized sequence is update ID `u`, not the cross-depth `seq`. Larger delta IDs apply, duplicates drop and regressions resync. Every snapshot replaces both sides, even at the same ID or `u = 1`. No checksum is available and a forward jump does not establish a missing frame.

**Example:** `const bybitFeed = bybit.connect(bybitPair, bybitDepth);`

### `BybitSymbol`

**Signature:**

```ts
type BybitSymbol = `${Uppercase<string>}${"USDT" | "USDC" | "BTC" | "ETH" | "EUR" | "BRL" | "TRY"}`;
```

**Parameters:** Concatenate uppercase base and quote without punctuation.

**Returns:** A typed spot symbol. `connect` rejects separators at runtime.

**Example:** `const bybitPair: BybitSymbol = "ETHUSDT";`

### `BybitOptions`

**Signature:**

```ts
interface BybitOptions {
  readonly depth?: 1 | 50 | 200 | 1000;
}
```

**Parameters:** Number of levels per side, default 50. Depth 1 is snapshot-only; the other depths support deltas.

**Returns:** Settings accepted by `adapterOptions` or `bybit.connect`.

**Example:** `const bybitDepth: BybitOptions = { depth: 200 };`

## Exports from `depthbook/react`

### `BookInput`

**Signature:**

```ts
type BookInput<S extends string = string, O extends object = Record<string, never>> =
  OrderBook | OrderBookOptions<S, O>;
```

**Parameters:** A borrowed store or constructor options parameterized by symbol and adapter settings.

**Returns:** The accepted first argument of either hook.

**Example:** `const input: BookInput = book;`

### `BookSelector`

**Signature:** `type BookSelector<T> = (view: OrderBookView, snapshot: BookSnapshot) => T`

**Parameters:** The current projection and version metadata.

**Returns:** The selected T. Prefer a primitive or stable object to minimize renders.

**Example:** `const midpoint: BookSelector<number | null> = (v) => v.mid;`

### `useOrderBook`

**Signature:** `useOrderBook(input: BookInput, options?: ViewOptions): OrderBookView` or `useOrderBook<T>(input: BookInput, options: ViewOptions | undefined, selector: BookSelector<T>): T`

**Parameters:** A book or options, an optional ViewOptions projection, and optionally a selector as the third argument.

**Returns:** The whole view without a selector, otherwise the inferred selection. Subscribe inside a React component or hook.

**Example:** `const mid = useOrderBook(input, {}, midpoint);`

### `useOrderBookLadder`

**Signature:** `useOrderBookLadder(input: BookInput, options?: ViewOptions & LadderFormat): LadderModel`

**Parameters:** Supply the same book or options plus optional grouping, levels and display callbacks.

**Returns:** A view, display rows for both sides and a stable row props getter. Formatting never affects grouping or ordering.

**Example:** `const rows = useOrderBookLadder(book, format);`

### `LadderModel`

**Signature:**

```ts
interface LadderModel {
  readonly bids: readonly LadderRow[];
  readonly asks: readonly LadderRow[];
  readonly getRowProps: (row: LadderRow) => RowProps;
  readonly view: OrderBookView;
}
```

**Parameters:** No type parameters. Read the result of useOrderBookLadder.

**Returns:** A headless model. getRowProps(row) returns RowProps, excluding the React key.

**Example:** `const model: LadderModel = rows;`

### `LadderRow`

**Signature:**

```ts
interface LadderRow extends PriceLevel {
  readonly side: "bid" | "ask";
  readonly key: string;
  readonly fraction: number;
  readonly displayPrice: string;
  readonly displaySize: string;
  readonly displayTotal: string;
}
```

**Parameters:** Raw price, size and total plus side, price-based key, depth fraction and display fields.

**Returns:** Use displayPrice, displaySize and displayTotal as text. Use key, not formatted price, for identity.

**Example:** `const row: LadderRow | undefined = model.bids[0];`

### `RowProps`

**Signature:**

```ts
interface RowProps {
  readonly role: "row";
  readonly "data-side": LadderRow["side"];
  readonly "data-price": string;
}
```

**Parameters:** Produced by getRowProps for a LadderRow.

**Returns:** Attributes role, data-side and data-price to spread onto the row. Pass key independently.

**Example:** `const props: RowProps | undefined = row && model.getRowProps(row);`

### `LadderDecimals`

**Signature:**

```ts
interface LadderDecimals {
  readonly price?: number;
  readonly size?: number;
}
```

**Parameters:** Optional integer decimal counts from 0 to 100 inclusive. They are display scales, not tick sizes.

**Returns:** An independent override for each column. Size precision is also used for totals.

**Example:** `const decimals: LadderDecimals = { price: 2, size: 4 };`

### `LadderFormat`

**Signature:**

```ts
interface LadderFormat {
  readonly formatPrice?: (price: string) => string;
  readonly formatSize?: (quantity: string | number) => string;
}
```

**Parameters:** The price callback gets raw price text. The size callback gets raw quantity text or the numeric cumulative total.

**Returns:** Display strings. Omit either function to keep the corresponding default rendering.

**Example:** `const labels: LadderFormat = { formatPrice: (p) => "USD " + p };`

### `createLadderFormat`

**Signature:** `createLadderFormat(view: OrderBookView, decimals?: LadderDecimals): Required<LadderFormat>`

**Parameters:** A current view and optional fixed scales. Without overrides, infer the maximum decimal count for each field across both sides. An empty side contributes no digits.

**Returns:** Two callbacks for the component or hook. Positive string decimals round half up without conversion to Number; totals use numeric toFixed. Pass explicit scales to prevent changes as visible levels change.

**Example:** `const format = createLadderFormat(view, decimals);`

### `LadderProps`

**Signature:**

```ts
interface LadderProps extends LadderFormat {
  readonly view: OrderBookView;
  readonly height?: number;
  readonly rowHeight?: number;
}
```

**Parameters:** A view, optional positive height and rowHeight in CSS pixels, and optional display callbacks.

**Returns:** Props for OrderBookLadder. Defaults are 320 and 28 pixels.

**Example:** `const table: LadderProps = { view, height: 240, ...format };`

### `OrderBookLadder`

**Signature:** `OrderBookLadder(props: LadderProps): ReactElement`

**Parameters:** A view with optional layout and formatting props.

**Returns:** Two virtualized tables, keyed by raw price, with independent keyboard scrolling.

**Example:** `<OrderBookLadder {...table} />`

### `DepthChartProps`

**Signature:**

```ts
interface DepthChartProps {
  readonly view: OrderBookView;
  readonly height?: number;
}
```

**Parameters:** A view and optional canvas height in CSS pixels.

**Returns:** Props for DepthChart. Default height is 180 pixels.

**Example:** `const chart: DepthChartProps = { view, height: 180 };`

### `DepthChart`

**Signature:** `DepthChart(props: DepthChartProps): ReactElement`

**Parameters:** Current depth view and optional height.

**Returns:** A responsive canvas plus text summary. The backing resolution tracks pixel density.

**Example:** `<DepthChart {...chart} />`

### `SyncStatusBadgeProps`

**Signature:**

```ts
interface SyncStatusBadgeProps {
  readonly status: SyncStatus;
}
```

**Parameters:** The current status object, not the whole snapshot.

**Returns:** Props for SyncStatusBadge.

**Example:** `const badge: SyncStatusBadgeProps = { status };`

### `SyncStatusBadge`

**Signature:** `SyncStatusBadge(props: SyncStatusBadgeProps): ReactElement`

**Parameters:** The status to announce.

**Returns:** A status region with a data-state attribute, not a network health guarantee.

**Example:** `<SyncStatusBadge {...badge} />`

### `depthbook/react/styles.css`

**Signature:** `import "depthbook/react/styles.css"`

**Parameters:** No parameters. Use a CSS-capable bundler; customize the variables listed above.

**Returns:** A stylesheet side effect with no JavaScript value. It respects reduced motion.

**Example:** `import "depthbook/react/styles.css";`

## Exports from `depthbook/testing`

### `createReplay`

**Signature:** `createReplay(rest?: unknown): Replay`

**Parameters:** Optional decoded REST snapshot returned by the fake loader.

**Returns:** A manual transport controller for one book. No network I/O.

**Example:** `const replay = createReplay();`

### `Replay`

**Signature:**

```ts
interface Replay {
  readonly transport: Transport;
  readonly open: () => void;
  readonly send: (message: unknown) => void;
  readonly disconnect: () => void;
}
```

**Parameters:** After book.start(), call open(), send a raw object or text, or disconnect() to simulate closure.

**Returns:** The transport and manual controls. Control methods return void.

**Example:** `const tape: Replay = replay;`

### `createMockFeed`

**Signature:** `createMockFeed(random?: () => number): MockFeed`

**Parameters:** Optional random source returning values in [0, 1). Defaults to Math.random.

**Returns:** Offline options plus controls. The initial rate is 12 updates per second with two ticks of volatility.

**Example:** `const simulated = createMockFeed(() => 0.5);`

### `MockFeed`

**Signature:**

```ts
interface MockFeed {
  readonly options: OrderBookOptions<"MOCK">;
  readonly setRate: (rate: number) => void;
  readonly setVolatility: (ticks: number) => void;
  readonly injectGap: () => void;
}
```

**Parameters:** Pass options to createOrderBook. Rates and volatility are positive integers; injectGap takes no arguments.

**Returns:** Control methods return void. injectGap skips a sequence on the next delta to exercise real recovery.

**Example:** `const mock: MockFeed = simulated;`

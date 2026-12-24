# API reference

Everything you can import. This page is generated from the comments your editor shows, and every example is compiled. The [recipes](recipes.md) show how the parts work together.

- `depthbook`: [`createOrderBook`](#createorderbook), [`defineAdapter`](#defineadapter), [`createManualBook`](#createmanualbook), [`ManualLevel`](#manuallevel), [`ManualPrices`](#manualprices), [`ManualBook`](#manualbook), [`readOrderBook`](#readorderbook), [`streamOrderBook`](#streamorderbook), [`groupingSteps`](#groupingsteps), [`ReadOptions`](#readoptions), [`StreamOptions`](#streamoptions), [`OrderBookReading`](#orderbookreading), [`StreamedOrderBook`](#streamedorderbook), [`OrderBookOptions`](#orderbookoptions), [`OrderBook`](#orderbook), [`ViewOptions`](#viewoptions), [`OrderBookView`](#orderbookview), [`PriceLevel`](#pricelevel), [`BookSnapshot`](#booksnapshot), [`SyncStatus`](#syncstatus), [`BookEvents`](#bookevents), [`BookError`](#bookerror), [`ErrorCode`](#errorcode), [`Cancel`](#cancel), [`Adapter`](#adapter), [`Feed`](#feed), [`SnapshotRequest`](#snapshotrequest), [`Frame`](#frame), [`Level`](#level), [`Sequence`](#sequence), [`Transport`](#transport), [`Socket`](#socket), [`Scheduler`](#scheduler)
- `depthbook/binance`: [`binance`](#binance), [`BinanceSymbol`](#binancesymbol), [`BinanceOptions`](#binanceoptions)
- `depthbook/okx`: [`okx`](#okx), [`OkxSymbol`](#okxsymbol)
- `depthbook/coinbase`: [`coinbase`](#coinbase), [`CoinbaseSymbol`](#coinbasesymbol)
- `depthbook/kraken`: [`kraken`](#kraken), [`krakenChecksum`](#krakenchecksum), [`KrakenSymbol`](#krakensymbol), [`KrakenOptions`](#krakenoptions)
- `depthbook/bybit`: [`bybit`](#bybit), [`BybitSymbol`](#bybitsymbol), [`BybitOptions`](#bybitoptions)
- `depthbook/react`: [`useOrderBookConnection`](#useorderbookconnection), [`useOrderBookStatus`](#useorderbookstatus), [`useOrderBook`](#useorderbook), [`BookInput`](#bookinput), [`BookSelector`](#bookselector), [`useOrderBookLadder`](#useorderbookladder), [`LadderModel`](#laddermodel), [`SyncStatusBadge`](#syncstatusbadge), [`SyncStatusBadgeProps`](#syncstatusbadgeprops), [`OrderBookLadder`](#orderbookladder), [`LadderLevel`](#ladderlevel), [`LadderRow`](#ladderrow), [`RowProps`](#rowprops), [`LadderLabels`](#ladderlabels), [`BookStyle`](#bookstyle), [`OrderBookLadderProps`](#orderbookladderprops), [`DepthChart`](#depthchart), [`DepthChartLabels`](#depthchartlabels), [`DepthChartProps`](#depthchartprops), [`createLadderFormat`](#createladderformat), [`LadderFormat`](#ladderformat), [`LadderDecimals`](#ladderdecimals)
- `depthbook/testing`: [`createTestMarket`](#createtestmarket), [`TestPrices`](#testprices), [`TestFailure`](#testfailure), [`TestMarket`](#testmarket), [`createReplay`](#createreplay), [`Replay`](#replay), [`ReplayOptions`](#replayoptions), [`createDemoMarket`](#createdemomarket), [`DemoMarket`](#demomarket), [`DemoMarketOptions`](#demomarketoptions)

## `depthbook`

### `createOrderBook`

Create the order book of one market. It stays idle until you call `start`, so it is safe to create while a server renders. Throws a `RangeError` if a number in the options is not a positive integer.

```ts
function createOrderBook<S extends string, O extends object = Record<string, never>>(
  options: OrderBookOptions<S, O>,
): OrderBook;
```

Example:

```ts
const book = createOrderBook({ adapter: okx, symbol: "BTC-USDT" });
book.on("error", (error) => console.warn(error.code, error.message));
book.subscribe(() => console.log(book.getView({ levels: 1 })));
book.start();
```

### `defineAdapter`

Describe a feed of your own. Annotate the parameters of `connect`, and the allowed symbols and options follow from them. The options can be left out, so give them a default.

```ts
function defineAdapter<S extends string, O extends object = Record<string, never>>(
  adapter: Adapter<S, O> & { readonly connect: (symbol: S, options?: O) => Feed },
): Adapter<S, O>;
```

Example:

```ts
const custom = defineAdapter({
  name: "Custom",
  connect: (symbol: "BTC-USD" | "ETH-USD") => ({
    url: `wss://feed.example.com/${symbol}`,
    parse: (text) => [JSON.parse(text) as Frame],
  }),
  sequence: (previous, { seq }) => (seq === previous + 1 ? "apply" : "gap"),
});
```

### `createManualBook`

Create a book for prices that your app already receives. It opens no connection. Hand it the whole book whenever that changes, and it sorts, groups and adds up like `createOrderBook`.

It cannot notice what you do not tell it. Call `clear` when your connection breaks, and drop messages that arrive late. If your feed sends single changes, describe it with `defineAdapter` instead, and the book finds out when one is missing.

```ts
function createManualBook(): ManualBook;
```

Example:

```ts
const book = createManualBook();
book.subscribe(() => console.log(book.getView({ levels: 5, grouping: "0.5" })));
book.replace({ bids: [["99", "2"]], asks: [["101", "1"]] });
// When the connection breaks:
book.clear();
```

### `ManualLevel`

One price and the size at it. Text keeps its digits. A number is written out in plain ones, so `1e-7` becomes `0.0000001`, but digits that it has already lost do not come back.

```ts
type ManualLevel = readonly [price: string | number, size: string | number];
```

Example:

```ts
const levels: ManualLevel[] = [
  ["10.50", "2"],
  [10.4, 0.5],
];
```

### `ManualPrices`

Every level that there is, on both sides and in any order. If a price comes twice, the last one counts, and a size of zero means that there is nothing.

```ts
interface ManualPrices {
  /** All bids. An empty list if nobody wants to buy. */
  readonly bids: readonly ManualLevel[];
  /** All asks. An empty list if nobody wants to sell. */
  readonly asks: readonly ManualLevel[];
}
```

Example:

```ts
const prices: ManualPrices = { bids: [["99", "2"]], asks: [["101", "1"]] };
```

### `ManualBook`

An order book that you fill yourself. The methods do not use `this`, so you can pass them around.

```ts
interface ManualBook {
  /** Show these prices instead of the ones before. If one of them cannot be read, the book is
   * cleared and this throws a `BookError` with the code `invalid`. */
  readonly replace: (prices: ManualPrices) => void;
  /** Take the prices away, because the connection is lost or another market is next. */
  readonly clear: () => void;
  /** Read prices. Null before the first `replace` and after `clear`. A market without orders is
   * not null, but a view with two empty sides. The same object until the book changes. Throws if
   * `levels` is not a positive integer or `grouping` is not positive decimal text. */
  readonly getView: (options?: ViewOptions) => OrderBookView | null;
  /** Be told about changes, before `replace` or `clear` returns. If a listener changes the book
   * itself, the ones after it hear only of the newest state. What a listener throws is logged. */
  readonly subscribe: (listener: () => void) => Cancel;
}
```

Example:

```ts
const view = useSyncExternalStore(
  manual.subscribe,
  () => manual.getView({ levels: 10 }),
  () => null,
);
```

### `readOrderBook`

Read the order book of a market once. It connects, waits until the book is live and disconnects. An attempt that fails is repeated until the time is up. Then the promise rejects with a `BookError` that has the code `timeout` and the last failure, if there was one, as its `cause`. If the exchange does not know the symbol, it rejects at once, with the code `rejected`. A market without orders is live too, and then both sides are empty.

A Node.js script ends when the exchange has confirmed the end of the connection. Binance can take ten seconds for that, so call `process.exit()` if you cannot wait.

Every call opens a connection of its own. To read the same market again and again, keep a book from `createOrderBook`, or loop over `streamOrderBook`.

```ts
function readOrderBook<S extends string, O extends object = Record<string, never>>(
  options: OrderBookOptions<S, O>,
  reading?: ReadOptions,
): Promise<OrderBookReading>;
```

Example:

```ts
const market = { adapter: binance, symbol: "BTCUSDT" } as const;
const { bids, asks } = await readOrderBook(market, { levels: 1 });
console.log(bids[0]?.price, asks[0]?.price);
```

### `streamOrderBook`

Follow the order book of a market in a `for await` loop. It connects when the loop begins and disconnects when the loop ends, for whatever reason.

Every turn gets the newest state. What changes while the loop is busy is combined into the next turn, so nothing piles up. A loop that waits is woken for new prices every 16 ms at most, or every `intervalMs`, and for a failure at once. That turn has no prices, and its `error` says why. The loop goes on with the next frame after the book is back, or after `intervalMs` in a hidden tab, which draws no frames. Of all failures, only `rejected` is thrown. To hear about every failure, even one that is over before the loop asks again, use the `error` event of `createOrderBook`.

```ts
function streamOrderBook<S extends string, O extends object = Record<string, never>>(
  options: OrderBookOptions<S, O>,
  reading?: StreamOptions,
): AsyncIterable<StreamedOrderBook>;
```

Example:

```ts
const market = { adapter: kraken, symbol: "BTC/USD", intervalMs: 1000 } as const;
for await (const { error, bids, asks } of streamOrderBook(market, { levels: 1 })) {
  if (error) console.warn(error.message);
  else console.log(bids[0]?.price, asks[0]?.price);
}
```

### `groupingSteps`

Steps for `grouping` that suit a market: 1 and 5 times powers of ten, coarser than the last decimal of its prices, and with room for six groups per side. There are at most five, the finest first.

Pass a view with a few hundred levels and without grouping, because the default of 20 is often too few for any step. The steps change when the market moves, and there are none without prices. For a menu, keep the first ones that are not empty, or a choice can vanish while somebody makes it.

```ts
function groupingSteps(props: OrderBookView): readonly string[];
```

Example:

```ts
const steps = groupingSteps(book.getView({ levels: 500 })); // ["0.5", "1", "5"]
const view = book.getView({ grouping: steps[0] });
```

### `ReadOptions`

What to read, and how long to try.

```ts
interface ReadOptions extends ViewOptions {
  /** Give up after this many milliseconds, 10000 by default. Binance can take a few seconds. */
  readonly timeoutMs?: number;
  /** Give up when this is aborted. The promise then rejects with its reason, like `fetch`. */
  readonly signal?: AbortSignal;
}
```

Example:

```ts
const options: ReadOptions = { levels: 5, timeoutMs: 3000 };
```

### `StreamOptions`

What to follow, and for how long.

```ts
interface StreamOptions extends ViewOptions {
  /** End the loop when this is aborted. The loop then throws the signal's reason. */
  readonly signal?: AbortSignal;
}
```

Example:

```ts
const options: StreamOptions = { levels: 1, signal: AbortSignal.timeout(60_000) };
```

### `OrderBookReading`

The prices of a live book, and the time they belong to.

```ts
interface OrderBookReading extends OrderBookView {
  /** Exchange time of the last message in Unix milliseconds. Binance sends none with a snapshot,
   * so the first reading can have the time of arrival instead. */
  readonly ts: number;
}
```

Example:

```ts
const { mid, ts } = await readOrderBook({ adapter: okx, symbol: "BTC-USDT" });
console.log(new Date(ts).toISOString(), mid);
```

### `StreamedOrderBook`

One turn of a loop over `streamOrderBook`: prices, or the reason why there are none.

```ts
type StreamedOrderBook =
  | (OrderBookReading & { readonly error: null })
  | (OrderBookView & { readonly ts: null; readonly error: BookError });
```

Example:

```ts
function print({ error, bids }: StreamedOrderBook) {
  console.log(error ? error.message : bids[0]?.price);
}
```

### `OrderBookOptions`

What to connect to, and how. The adapter decides which symbols and options are allowed.

Without type arguments it describes a market on any exchange, for props and lists. A wrong symbol is then found when the book connects, not when the code compiles.

```ts
interface OrderBookOptions<S extends string = string, O extends object = object> {
  /** Exchange, imported from its own subpath. */
  readonly adapter: Adapter<S, O>;
  /** Market in the exchange's own spelling: `BTCUSDT`, `BTC-USDT` or `BTC/USD`. */
  readonly symbol: NoInfer<S>;
  /** Settings of this exchange, such as snapshot depth. */
  readonly adapterOptions?: NoInfer<O>;
  /** Longest silence in milliseconds before the book reconnects, 30000 by default. If the
   * exchange still answers but no level has changed for at least this long, the book stays live
   * and checks itself against a second connection. */
  readonly staleMs?: number;
  /** Shortest time between two notifications in milliseconds. Without it, there is one per display
   * frame. A new status does not wait for it. */
  readonly intervalMs?: number;
  /** Replacement for the network, for tests and proxies. */
  readonly transport?: Transport;
  /** Replacement for timers and randomness, for tests. */
  readonly scheduler?: Scheduler;
}
```

Example:

```ts
const markets: OrderBookOptions[] = [
  { adapter: binance, symbol: "BTCUSDT", adapterOptions: { limit: 5000 } },
  { adapter: okx, symbol: "BTC-USDT" },
];
```

### `OrderBook`

One market's order book. You own the connection: `start` opens it and `close` ends it, whether or not anything listens. The methods do not use `this`, so you can pass them around.

```ts
interface OrderBook {
  /** Connect, and stay in sync until `close`. Does nothing while the book is running. If the
   * connection fails, the error arrives after this has returned, so listeners that you add next
   * still hear it. Only a transport of your own can be faster, such as that of a test market. */
  readonly start: () => void;
  /** Disconnect and clear the book. `start` opens it again. */
  readonly close: () => void;
  /** Read prices. The same object until the book changes. Throws if `levels` is not a positive
   * integer or `grouping` is not positive decimal text. */
  readonly getView: (options?: ViewOptions) => OrderBookView;
  /** Read status, sequence and time. The same object until something changes. */
  readonly getSnapshot: () => BookSnapshot;
  /** Be told about changes, at most once per display frame or `intervalMs`. */
  readonly subscribe: (listener: () => void) => Cancel;
  /** Listen to one event. */
  readonly on: <K extends keyof BookEvents>(
    event: K,
    listener: (value: BookEvents[K]) => void,
  ) => Cancel;
  /** Remove a listener added with `on`. */
  readonly off: <K extends keyof BookEvents>(
    event: K,
    listener: (value: BookEvents[K]) => void,
  ) => void;
}
```

Example:

```ts
const stop = book.subscribe(() => console.log(book.getView({ levels: 1 })));
book.start();
// Later:
stop();
book.close();
```

### `ViewOptions`

What `getView` should return: how many rows, and how coarse.

```ts
interface ViewOptions {
  /** Rows per side, counted after grouping. A positive integer, 20 by default. */
  readonly levels?: number;
  /** Price step as decimal text, such as `"0.5"`. Bids round down and asks round up, so a
   * grouped price is never better than the real one. If an exchange sends only part of its
   * levels, a group that reaches beyond the last one is left out, so a very large step can leave
   * no rows. Ungrouped by default. */
  readonly grouping?: string;
  /** Also give every row its worth in the quote asset, such as the dollars in BTC-USD, as
   * `quoteSize` and `quoteTotal`. Off by default. */
  readonly quote?: boolean;
}
```

Example:

```ts
const view = book.getView({ levels: 20, grouping: "0.05" });
```

### `OrderBookView`

Both sides of the book, best price first. With a book from `createOrderBook`, they are empty unless it is live. Totals, spread and midpoint are numbers for display, without the noise of floating point: a spread of 0.1 is not 0.09999999999854481. The midpoint can have one decimal more than the prices.

```ts
interface OrderBookView {
  /** Buy orders, highest price first. */
  readonly bids: readonly PriceLevel[];
  /** Sell orders, lowest price first. */
  readonly asks: readonly PriceLevel[];
  /** The larger final `total` of the two sides. Divide by it to size depth bars. */
  readonly maxTotal: number;
  /** Midpoint of the best quotes before grouping, or null when a side is empty. */
  readonly mid: number | null;
  /** Best ask minus best bid before grouping, or null when a side is empty. */
  readonly spread: number | null;
  /** Bids minus asks as a share of both, over the rows in this view: 1 is only bids, -1 only
   * asks. */
  readonly imbalance: number;
}
```

Example:

```ts
const { bids, asks, spread } = book.getView();
console.log(bids[0]?.price, asks[0]?.price, spread);
```

### `PriceLevel`

One row of a view.

```ts
interface PriceLevel {
  /** Price text from the exchange, or the edge of the group when the view is grouped. */
  readonly price: string;
  /** Size at this price in the base asset. Grouped sizes are summed exactly. */
  readonly size: string;
  /** Sizes added up from the best price to this row. A number, for display only. */
  readonly total: number;
  /** Price times size in the quote asset, as exact decimal text. A group adds up its levels at
   * their own prices, not at its edge. Only there if the view was read with `quote`. */
  readonly quoteSize?: string;
  /** The `quoteSize` of all rows from the best price to this one. A number, for display only.
   * Divided by `total`, it is the average price down to this row. Only there if the view was read
   * with `quote`. */
  readonly quoteTotal?: number;
}
```

Example:

```ts
const width = `${(100 * row.total) / view.maxTotal}%`;
```

### `BookSnapshot`

Everything about the book except its prices. The same object until something changes. It is not the snapshot that an exchange sends.

```ts
interface BookSnapshot {
  /** Goes up by one on every change, including status changes. */
  readonly version: number;
  /** Where the book is. Check for `live` before you read prices. */
  readonly status: SyncStatus;
  /** Sequence of the last message, or null unless the book is live. It can fall while the book
   * stays live, for example on Coinbase and Kraken, which count per connection. */
  readonly seq: number | null;
  /** Exchange time of the last message in Unix milliseconds, or null unless the book is live.
   * Binance sends no time with a snapshot, so right after one this is when it arrived. When the
   * book changes to another connection, this can fall, because the last message of the old one may
   * have been a heartbeat. */
  readonly ts: number | null;
  /** Snapshots and updates that have gone into the book since it was created, across all
   * connections. */
  readonly updates: number;
  /** `verified` when the last message carried a checksum and the book matched it. */
  readonly checksum: "verified" | "unavailable";
}
```

Example:

```ts
const { status, updates } = book.getSnapshot();
console.log(status.state, `${updates} updates so far`);
```

### `SyncStatus`

Where the book is in its life. Only a `live` book has prices.

- `idle`: created, not started.
- `connecting`: started, and not complete yet.
- `live`: in sync.
- `resyncing`: something went wrong, and the book is on its way back. It stays in this state, with the last error, until it is live again.
- `error`: stopped, because the exchange or the adapter has refused. `start` tries again.
- `closed`: ended by `close`.

```ts
type SyncStatus =
  | { readonly state: "idle" }
  | { readonly state: "connecting" }
  | { readonly state: "live" }
  | {
      readonly state: "resyncing";
      /** What went wrong last. */
      readonly error: BookError;
      /** Failures since the book was last live, so the first one is 1. */
      readonly attempt: number;
      /** Milliseconds between this failure and the next attempt. It does not count down. */
      readonly delayMs: number;
    }
  | { readonly state: "error"; readonly error: BookError }
  | { readonly state: "closed" };
```

Example:

```ts
function describe(status: SyncStatus) {
  switch (status.state) {
    case "live":
      return "In sync";
    case "resyncing":
      return `Reconnecting: ${status.error.message}`;
    case "error":
      return `Stopped: ${status.error.message}`;
    default:
      return "No prices yet";
  }
}
```

### `BookEvents`

Events and what their listeners receive. `update` arrives at most once per display frame or `intervalMs`, the others at once.

```ts
interface BookEvents {
  /** Every change of the status. */
  readonly status: SyncStatus;
  /** Everything that interrupts the book, including what will be retried, and what a listener of
   * another event has thrown. If nobody listens, that and a refusal are logged. */
  readonly error: BookError;
  /** The latest snapshot after one or more changes, at most once per display frame or
   * `intervalMs`. */
  readonly update: BookSnapshot;
}
```

Example:

```ts
book.on("status", (status) => {
  if (status.state === "resyncing") console.log(`Next attempt in ${status.delayMs} ms`);
});
```

### `BookError`

The error given to `error` listeners and carried by the status after a failure. The message starts with the exchange and the market. Adapters throw it too, with the code `rejected` when a retry cannot help. In JSON it has its code and message.

```ts
class BookError extends Error {
  /** Machine-readable reason. Branch on this, not on the message. */
  readonly code: ErrorCode;
  /** How long the exchange has asked to wait, in milliseconds. 0 if it has not. The book plans no
   * request before that is over, and a retry adds its usual delay. To skip the wait, call `close`
   * and then `start`. */
  readonly retryAfterMs: number;
  constructor(
    code: ErrorCode,
    message: string,
    options: ErrorOptions & { readonly retryAfterMs?: number | undefined } = {},
  );
  /** What `JSON.stringify` writes. Without this, the message of an error would be missing. */
  toJSON(): Pick<BookError, "name" | "code" | "message" | "retryAfterMs">;
}
```

Example:

```ts
book.on("error", (error) => {
  if (error.code === "rejected") alert(error.message);
});
```

### `ErrorCode`

Why a connection or an update failed. A later version can add a code, so give a `switch` a `default`.

- `gap`: an update is missing, repeated or out of order, or the price has moved past the last level that the book knows.
- `checksum`: the book does not match the checksum the exchange sent.
- `transport`: the socket, the snapshot request or the exchange itself failed.
- `stale`: nothing usable arrived within `staleMs`.
- `invalid`: a message or a price cannot be read safely.
- `rejected`: the exchange refuses this symbol, the adapter refuses these options or has a mistake, or this runtime lacks something the book needs. The book stops until you call `start()` again. Every other failed connection is retried.
- `listener`: one of your listeners threw. The book keeps running.
- `timeout`: `readOrderBook` got no prices in time. A book never has this code.

```ts
type ErrorCode =
  "gap" | "checksum" | "transport" | "stale" | "invalid" | "rejected" | "listener" | "timeout";
```

Example:

```ts
const expected: ErrorCode[] = ["gap", "stale", "transport"];
```

### `Cancel`

Stops a timer or removes a listener. Calling it again does nothing.

```ts
type Cancel = () => void;
```

Example:

```ts
const stop: Cancel = book.on("status", ({ state }) => console.log(state));
stop();
```

### `Adapter`

A public feed: how to connect, how to read it and how to notice that something is missing. Create one with `defineAdapter`.

```ts
interface Adapter<S extends string = string, O extends object = object> {
  /** Exchange name, used in error messages. */
  readonly name: string;
  /** Start the protocol for one symbol. Keep connection state in here, not on the adapter. */
  connect(symbol: S, options?: O): Feed;
  /** Decides whether an update may follow the last one. */
  readonly sequence: Sequence;
  /** Checksum of the raw book, given up to 25 levels per side with the best price first. It is
   * compared with the `checksum` of a frame. Nobody sees prices before they have passed. */
  readonly checksum?: (bids: readonly Level[], asks: readonly Level[]) => number;
}
```

Example:

```ts
const exchanges: Adapter[] = [binance, okx, coinbase, kraken, bybit];
```

### `Feed`

The protocol of one connection. `connect` returns a new one every time, so it can hold state.

```ts
interface Feed {
  /** WebSocket address. */
  readonly url: string;
  /** Text messages to send once the socket is open. */
  readonly subscribe?: readonly string[];
  /** Text to send every 15 seconds while the book is live, or every half `staleMs` if that is
   * shorter. The wait begins with the first message after the last ping, so a ping that is
   * followed by silence is not repeated. It is also sent once after a REST snapshot that no
   * update has joined yet. If `parse` returns `"confirmed"` for the answer, a quiet market does
   * not have to wait for a change. */
  readonly ping?: string;
  /** Turn one message into frames. The book shows all of them at once or, if one does not fit,
   * none. Return an empty array for heartbeats, pongs and acknowledgements: they show that the
   * exchange still answers. Throw a `BookError` with the code `rejected` when the exchange
   * refuses the symbol for good.
   *
   * Two answers have a name. `"closing"` announces that the exchange will close this connection.
   * The book opens the next one within 25 seconds and stays live. `"confirmed"` is the answer to
   * a `ping` that proves the subscription. If it arrives after a REST snapshot and before any
   * update, the snapshot is complete. */
  readonly parse: (text: string) => readonly Frame[] | "closing" | "confirmed";
  /** REST snapshot, requested once the socket is open. Updates wait for it. The book is live
   * when an update joins the snapshot, or when `parse` returns `"confirmed"`. HTTP 400 and 404
   * count as `rejected` when the built-in fetch gets them. */
  readonly snapshot?: SnapshotRequest;
  /** Levels per side that the exchange keeps up to date, if it does not send all of them. */
  readonly depth?: number;
  /** What it means when an update leaves more than `depth` levels on a side. `"drop"` is the
   * default: the exchange does not say which levels fall out, so the book removes the deepest.
   * `"gap"`: the exchange always says so, and one level too many proves that an update is
   * missing. */
  readonly surplus?: "drop" | "gap";
  /** Milliseconds after which the exchange closes every connection. After 80 to
   * 90 percent of this time, the book opens the next one and changes over once that has caught up.
   * It looks at the clock every five seconds, so this should be a minute or more. */
  readonly lifetimeMs?: number;
}
```

Example:

```ts
const feed: Feed = binance.connect("BTCUSDT", { limit: 5000 });
console.log(feed.url);
```

### `SnapshotRequest`

A snapshot that has to be requested, because the socket sends only changes.

```ts
interface SnapshotRequest {
  /** Address of the snapshot. */
  readonly url: string;
  /** Levels per side that the address asks for. A side that comes back with that many was cut
   * off, and what lies beyond is unknown. The book then ends at its last price and requests
   * another snapshot when half of the levels are used up, but on one connection not sooner than
   * 5 ms per level after the last answer. Leave this out if the snapshot is always complete. */
  readonly limit?: number;
  /** Turn the decoded JSON into a frame of the kind `snapshot`. */
  readonly parse: (json: unknown) => Frame;
}
```

Example:

```ts
const request: SnapshotRequest = {
  url: "https://feed.example.com/book?levels=1000",
  limit: 1000,
  parse: (json) => ({ ...(json as Frame), kind: "snapshot" }),
};
```

### `Frame`

One exchange message in the engine's terms. Sizes are absolute, not differences.

```ts
interface Frame {
  /** A `snapshot` starts the book or replaces all of it, a `delta` changes it. */
  readonly kind: "snapshot" | "delta";
  /** Sequence after this frame, a nonnegative safe integer. */
  readonly seq: number;
  /** Sequence this frame follows, for exchanges that link updates. */
  readonly prevSeq?: number;
  /** First sequence of a range, a nonnegative safe integer, for exchanges that batch updates. */
  readonly firstSeq?: number;
  /** Exchange time in Unix milliseconds, or `Date.now()` if the exchange sends none. */
  readonly ts: number;
  /** Changed bids, in wire order. */
  readonly bids: readonly Level[];
  /** Changed asks, in wire order. */
  readonly asks: readonly Level[];
  /** Checksum of the book after this frame. Leave it out when the exchange sends none. */
  readonly checksum?: number;
}
```

Example:

```ts
const frame: Frame = {
  kind: "delta",
  seq: 1042,
  ts: Date.now(),
  bids: [["1.10", "0"]],
  asks: [],
};
```

### `Level`

One price level as the exchange wrote it: price and absolute size in decimal text. A size of zero removes the level.

```ts
type Level = readonly [price: string, size: string];
```

Example:

```ts
const bid: Level = ["1.10", "2"];
```

### `Sequence`

Decide about the next delta: apply it, drop it because the book already contains it, or report a gap to start over. `previous` is the `seq` of the last frame.

A snapshot over HTTP overlaps with the updates that arrive in the meantime. Drop those that it contains. The one after them may begin inside the snapshot, and `first` is true until it has been applied. From then on, every update has to follow the last one exactly.

```ts
type Sequence = (previous: number, delta: Frame, first: boolean) => "apply" | "drop" | "gap";
```

Example:

```ts
// For a snapshot over HTTP and updates that each cover a range of numbers.
const sequence: Sequence = (previous, { firstSeq, seq }, first) => {
  if (first && seq <= previous) return "drop";
  const next = previous + 1;
  return firstSeq === next || (first && firstSeq! < next) ? "apply" : "gap";
};
```

### `Transport`

Replaces the network, one half or both. By default the native WebSocket and fetch are used.

```ts
interface Transport {
  /** Open a socket for a feed URL. Return it before calling any of its handlers. A book can ask
   * for a second one while the first is still in use. */
  readonly socket?: (url: string) => Socket;
  /** Load a REST snapshot and return its decoded JSON. If the exchange answers with an error,
   * return that as well: the Binance adapter knows which ones are final. If it asks you to
   * wait, throw a `BookError` with `retryAfterMs` instead. */
  readonly fetch?: (url: string, signal: AbortSignal) => Promise<unknown>;
}
```

Example:

```ts
const transport: Transport = {
  fetch: async (url, signal) => {
    const response = await fetch(`/proxy?url=${encodeURIComponent(url)}`, { signal });
    const seconds = Number(response.headers.get("Retry-After"));
    if (seconds) throw new BookError("transport", "Busy", { retryAfterMs: seconds * 1000 });
    return response.json();
  },
};
```

### `Socket`

The part of a WebSocket that the engine uses. The engine assigns the handlers.

```ts
interface Socket {
  /** Call it when the connection opens. Subscriptions are sent from here. */
  onopen: (() => void) | null;
  /** Call it when the connection ends. A code and reason end up in the error message. */
  onclose: ((event?: { readonly code?: number; readonly reason?: string }) => void) | null;
  /** Call it when the connection fails. */
  onerror: (() => void) | null;
  /** Call it for every message. Only text is accepted. */
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  /** Send one text message. */
  send(text: string): void;
  /** End the connection. */
  close(): void;
}
```

Example:

```ts
socket.onmessage?.({ data: "pong" });
```

### `Scheduler`

Clock and randomness, replaceable in tests.

```ts
interface Scheduler {
  /** The time of day in milliseconds, like `Date.now()`. A simulated clock has to agree with
   * `after`: when `after(250, run)` calls `run`, `now()` is 250 higher than before. */
  readonly now: () => number;
  /** Run once after a delay in milliseconds, never inside the call. The returned function has to
   * stop the timer. */
  readonly after: (milliseconds: number, run: () => void) => Cancel;
  /** Run once before the next paint, or after about 16 ms without a display. Run it at once to
   * get an `update` after every single change. A book with `intervalMs` uses it only for a new
   * status. */
  readonly frame: (run: () => void) => void;
  /** A number from 0 up to but not including 1. It spreads out retries. */
  readonly random: () => number;
}
```

Example:

```ts
const cancel = scheduler.after(250, () => console.log("later"));
```

## `depthbook/binance`

### `binance`

Binance spot, as a REST snapshot plus a stream of changes. The first change has to reach the snapshot, and every later one has to start exactly one after the previous one ended.

```ts
const binance: Adapter<BinanceSymbol, BinanceOptions>;
```

Example:

```ts
const book = createOrderBook({ adapter: binance, symbol: "BTCUSDT" });
```

### `BinanceSymbol`

Uppercase spot pair with no separator. A pair that does not exist fails as `rejected`, but not in a browser: Binance does not let web pages read that answer, so there it fails as `transport` and is retried.

```ts
type BinanceSymbol = Uppercase<string> | `${Uppercase<string>}USDT`;
```

Example:

```ts
const symbol: BinanceSymbol = "ETHUSDT";
const typed = "ethusdt".toUpperCase() as BinanceSymbol;
```

### `BinanceOptions`

Depth of every snapshot and pace of the updates.

```ts
interface BinanceOptions {
  /** Levels per side in the snapshot, 1000 by default. The book ends where the snapshot does,
   * and gets another one when half of the levels are used up. A larger limit reaches further and
   * costs more: Binance documents a weight of 50 for 1000 levels, 250 for 5000 and 500 for 7500,
   * and allows an address 6000 per minute. */
  readonly limit?: 1000 | 5000 | 7500;
  /** Milliseconds between updates, 100 by default. */
  readonly updateMs?: 100 | 1000;
}
```

Example:

```ts
const options: BinanceOptions = { limit: 5000, updateMs: 1000 };
```

## `depthbook/okx`

### `okx`

OKX `books` channel, 400 levels per side. Every update names the one before it, even when OKX restarts its numbering.

```ts
const okx: Adapter<OkxSymbol>;
```

Example:

```ts
const book = createOrderBook({ adapter: okx, symbol: "ETH-USDT" });
```

### `OkxSymbol`

Uppercase spot pair with a hyphen. One that does not exist fails as `rejected`. Swaps and other derivatives may connect, but they are not supported, and their sizes are in contracts.

```ts
type OkxSymbol = `${Uppercase<string>}-${Uppercase<string>}`;
```

Example:

```ts
const symbol: OkxSymbol = "BTC-USDT";
```

## `depthbook/coinbase`

### `coinbase`

Coinbase Advanced Trade `level2` channel, with every level of the book. One sequence counts all messages of the connection, including heartbeats and subscription notices.

```ts
const coinbase: Adapter<CoinbaseSymbol>;
```

Example:

```ts
const book = createOrderBook({ adapter: coinbase, symbol: "BTC-USD" });
```

### `CoinbaseSymbol`

Uppercase product with a hyphen. One that does not exist fails as `rejected`.

```ts
type CoinbaseSymbol = `${Uppercase<string>}-${Uppercase<string>}`;
```

Example:

```ts
const symbol: CoinbaseSymbol = "BTC-USD";
```

## `depthbook/kraken`

### `kraken`

Kraken spot v2 `book` channel. Every message carries a checksum over the ten best levels, and the book has to match it. Kraken sends no sequence, so `seq` counts the book messages of the connection. A replay needs the original JSON text, because the zeros in it count.

```ts
const kraken: Adapter<KrakenSymbol, KrakenOptions>;
```

Example:

```ts
const book = createOrderBook({
  adapter: kraken,
  symbol: "ETH/USD",
  adapterOptions: { depth: 25 },
});
```

### `krakenChecksum`

Kraken's checksum: an unsigned CRC32 over the best 10 asks and then the best 10 bids. Pass prices and sizes exactly as Kraken wrote them, because trailing zeros count.

```ts
function krakenChecksum(bids: readonly Level[], asks: readonly Level[]): number;
```

Example:

```ts
const checksum = krakenChecksum([["45283.5", "0.10000000"]], [["45285.2", "0.00100000"]]);
```

### `KrakenSymbol`

Uppercase spot pair with a slash. Bitcoin is BTC here, not XBT. A pair that does not exist fails as `rejected`.

```ts
type KrakenSymbol = `${Uppercase<string>}/${Uppercase<string>}`;
```

Example:

```ts
const symbol: KrakenSymbol = "BTC/USD";
```

### `KrakenOptions`

How much of the book to follow.

```ts
interface KrakenOptions {
  /** Levels per side, 100 by default. */
  readonly depth?: 10 | 25 | 100 | 500 | 1000;
}
```

Example:

```ts
const options: KrakenOptions = { depth: 500 };
```

## `depthbook/bybit`

### `bybit`

Bybit spot v5 `orderbook` channel. Update numbers have to grow, but Bybit does not promise that they grow by one. A lost message shows when it leaves a level too many. If it only changed sizes, it goes unnoticed until those change again. A new snapshot replaces the book, for example after Bybit restarts.

```ts
const bybit: Adapter<BybitSymbol, BybitOptions>;
```

Example:

```ts
const book = createOrderBook({
  adapter: bybit,
  symbol: "BTCUSDT",
  adapterOptions: { depth: 200 },
});
```

### `BybitSymbol`

Uppercase spot pair with no separator. A pair that does not exist fails as `rejected`.

```ts
type BybitSymbol = Uppercase<string> | `${Uppercase<string>}USDT`;
```

Example:

```ts
const symbol: BybitSymbol = "ETHUSDT";
```

### `BybitOptions`

How much of the book to follow.

```ts
interface BybitOptions {
  /** Levels per side, 50 by default. Bybit updates deeper books less often. */
  readonly depth?: 1 | 50 | 200 | 1000;
}
```

Example:

```ts
const options: BybitOptions = { depth: 200 };
```

## `depthbook/react`

The components work without a stylesheet. `import "depthbook/react/styles.css"` adds columns, depth bars and colors, which follow the `color-scheme` of the page. Set these variables on any element around the components, or in the `style` of a ladder or a chart:

- `--db-bid` and `--db-ask`: the color of each side
- `--db-bar-opacity`: strength of the depth bars
- `--db-font-size`: text size of the ladder and the chart
- `--db-muted` and `--db-line`: titles and the axis of the chart, and the lines next to them
- `--db-focus`: outline of what has keyboard focus

Green and red look alike to many color-blind people. Blue and orange do not. `light-dark()` needs Chrome 123, Firefox 120 or Safari 17.5:

```css
:root {
  --db-bid: light-dark(#1d4fd8, #7aa7ff);
  --db-ask: light-dark(#b45309, #e0932f);
}
```

### `useOrderBookConnection`

Open a connection and share it. The hook returns the book without reading it, so the component does not render when prices change. Pass the book to the hooks and components that need it.

It connects after mounting and disconnects after unmounting, and also while an `<Activity>` hides the component. Another market or setting is another book, and that one is empty from the first render on.

You can write the options inline, because equal text, numbers, lists and plain objects change nothing. Create everything else outside of the component: a custom `adapter` or `scheduler`, a simulated market, or a function in `adapterOptions`. A new one in every render makes React stop with "Too many re-renders". New `transport` functions are used from the next connection on.

```ts
function useOrderBookConnection<S extends string, O extends object>(
  options: OrderBookOptions<S, O>,
): OrderBook;
```

Example:

```tsx
function Market() {
  const book = useOrderBookConnection({ adapter: okx, symbol: "BTC-USDT" });
  useEffect(() => book.on("error", console.warn), [book]);
  return <Ladder book={book} />;
}
function Ladder({ book }: { book: OrderBook }) {
  return <OrderBookLadder view={useOrderBook(book)} />;
}
```

### `useOrderBookStatus`

Read the status of a book. The component renders when the status changes and not when prices do, and it learns at once when the prices are gone.

```ts
function useOrderBookStatus(book: OrderBook): SyncStatus;
```

Example:

```tsx
const status = useOrderBookStatus(book);
if (status.state === "error") return <button onClick={book.start}>Try again</button>;
```

### `useOrderBook`

Read an order book in a component. The book renders it at most once per display frame, or per `intervalMs`. A server renders an empty book.

```ts
function useOrderBook<S extends string, O extends object>(
  input: BookInput<S, O>,
  options?: ViewOptions,
): OrderBookView;
```

Example:

```ts
const { bids, asks } = useOrderBook({ adapter: okx, symbol: "BTC-USDT" }, { levels: 10 });
```

Read one value. The book renders the component again only when that value has changed.

```ts
function useOrderBook<S extends string, O extends object, T>(
  input: BookInput<S, O>,
  options: ViewOptions | undefined,
  selector: BookSelector<T>,
): T;
```

Example:

```ts
const mid = useOrderBook(book, {}, (view) => view.mid);
```

### `BookInput`

What the hooks accept: options, or a book.

With options the hook opens a connection of its own, as `useOrderBookConnection` does. Two hooks with options are two connections. A book is only read. Whoever created it starts and closes it.

```ts
type BookInput<S extends string = string, O extends object = object> =
  OrderBook | OrderBookOptions<S, O>;
```

Example:

```tsx
function Market({ input }: { input: BookInput }) {
  return <OrderBookLadder view={useOrderBook(input)} />;
}
```

### `BookSelector`

Picks what a component needs from the book. Results are compared with `Object.is`, so return a primitive or an object that keeps its identity, such as `snapshot.status`.

```ts
type BookSelector<T> = (view: OrderBookView, snapshot: BookSnapshot) => T;
```

Example:

```ts
const bestBid: BookSelector<string | undefined> = (view) => view.bids[0]?.price;
```

### `useOrderBookLadder`

Rows for a ladder with your own markup. It needs no DOM, so it should work in React Native too.

```ts
function useOrderBookLadder<S extends string, O extends object>(
  input: BookInput<S, O>,
  { formatPrice, formatSize, ...options }: ViewOptions & LadderFormat = {},
): LadderModel;
```

Example:

```tsx
const { bids, getRowProps } = useOrderBookLadder(book, { grouping: "0.5" });
return bids.map((row) => (
  <div key={row.key} {...getRowProps(row)}>
    {row.displayPrice} {row.displaySize}
  </div>
));
```

### `LadderModel`

What `useOrderBookLadder` returns. It stays the same object until the book or a formatter changes.

```ts
interface LadderModel {
  /** Best bid first. */
  readonly bids: readonly LadderRow[];
  /** Best ask first. Reverse a copy for a ladder with the asks on top. */
  readonly asks: readonly LadderRow[];
  /** Attributes to spread on the element of a row. */
  readonly getRowProps: (row: LadderRow) => RowProps;
  /** The view behind the rows, with the spread, the midpoint and the imbalance. */
  readonly view: OrderBookView;
}
```

Example:

```ts
const { bids, asks, view }: LadderModel = useOrderBookLadder(book);
```

### `SyncStatusBadge`

The state of the book in a word, or in words of your own. Screen readers announce it when it changes.

```ts
function SyncStatusBadge(props: SyncStatusBadgeProps): ReactElement;
```

Example:

```tsx
return <SyncStatusBadge status={status} />;
```

### `SyncStatusBadgeProps`

Props of `SyncStatusBadge`.

```ts
interface SyncStatusBadgeProps {
  /** From `useOrderBookStatus`, or from `getSnapshot`. */
  readonly status: SyncStatus;
  /** What to say about it. The name of the state by default. */
  readonly children?: ReactNode;
  /** Another class for the element, next to `db-status`. */
  readonly className?: string;
  /** Styles for the element. */
  readonly style?: BookStyle;
}
```

Example:

```ts
const props: SyncStatusBadgeProps = { status: book.getSnapshot().status };
```

### `OrderBookLadder`

The levels of a book, side by side or stacked. Each side scrolls on its own and keeps the best price in place while the book changes. Only the rows that you can see and a few around them are mounted and formatted.

Tab reaches a side. The arrow keys, Page Up, Page Down, Home and End scroll it, or move from row to row if there is an `onSelectLevel`, and then Enter selects. Colors follow the `color-scheme` of the page.

```ts
function OrderBookLadder(props: OrderBookLadderProps): ReactElement;
```

Example:

```tsx
return (
  <OrderBookLadder view={view} layout="stacked" onSelectLevel={({ price }) => setPrice(price)} />
);
```

### `LadderLevel`

A level and the side of the book that it is on.

```ts
interface LadderLevel extends PriceLevel {
  /** `bid` for somebody who wants to buy at this price, `ask` for somebody who wants to sell. */
  readonly side: "bid" | "ask";
}
```

Example:

```ts
const orderFor = ({ side, price }: LadderLevel) => ({ price, isBuy: side === "ask" });
```

### `LadderRow`

One row of a ladder, ready to show.

```ts
interface LadderRow extends LadderLevel {
  /** React key. It belongs to the price, not to the position in the list. */
  readonly key: string;
  /** `total` as a share of `maxTotal`, from 0 to 1: the length of a depth bar. */
  readonly fraction: number;
  /** Price after `formatPrice`. */
  readonly displayPrice: string;
  /** Size after `formatSize`. */
  readonly displaySize: string;
  /** Total after `formatSize`. */
  readonly displayTotal: string;
}
```

Example:

```tsx
const bar = <span style={{ width: `${100 * row.fraction}%` }} />;
```

### `RowProps`

Attributes for the element of a row. React wants the key separately.

```ts
interface RowProps {
  /** Table semantics. Give the parent the role `rowgroup` or `table`. */
  readonly role: "row";
  /** Side of the row, for styles. */
  readonly "data-side": LadderRow["side"];
  /** Raw price, for event handlers and tests. */
  readonly "data-price": string;
}
```

Example:

```tsx
const element = <div key={row.key} {...getRowProps(row)} />;
```

### `LadderLabels`

The words in a ladder. Those that you leave out stay English.

```ts
interface LadderLabels {
  /** Name of the bids. Side by side, it is also the heading of their prices. */
  readonly bids?: string;
  /** Name of the asks. Side by side, it is also the heading of their prices. */
  readonly asks?: string;
  /** Heading of the prices in the stacked layout. */
  readonly price?: string;
  /** Heading of the sizes. */
  readonly size?: string;
  /** Heading of the running totals. */
  readonly total?: string;
  /** What stands before the spread in the stacked layout. */
  readonly spread?: string;
}
```

Example:

```ts
const german: LadderLabels = {
  bids: "Geld",
  asks: "Brief",
  price: "Preis",
  size: "Menge",
  total: "Summe",
  spread: "Spanne",
};
```

### `BookStyle`

Styles that can also set the CSS variables of the components.

```ts
interface BookStyle extends CSSProperties {
  /** Color of the bids. */
  readonly "--db-bid"?: string;
  /** Color of the asks. */
  readonly "--db-ask"?: string;
  /** Strength of the depth bars, from 0 to 1. */
  readonly "--db-bar-opacity"?: number | string;
  /** Size of the text. */
  readonly "--db-font-size"?: string;
  /** Color of the headings and of the axis. */
  readonly "--db-muted"?: string;
  /** Color of the lines. */
  readonly "--db-line"?: string;
  /** Color of the outline around what has the keyboard focus. */
  readonly "--db-focus"?: string;
}
```

Example:

```ts
const wide: BookStyle = { maxWidth: 720, "--db-bar-opacity": 0.15 };
```

### `OrderBookLadderProps`

Props of `OrderBookLadder`.

```ts
interface OrderBookLadderProps extends LadderFormat {
  /** What to show, from `useOrderBook` or `getView`. */
  readonly view: OrderBookView;
  /** `columns` puts bids and asks side by side, or below each other if there is no room, and is
   * the default. `stacked` puts the asks above the bids, so that the best prices meet. */
  readonly layout?: "columns" | "stacked";
  /** Height of the rows of one side in CSS pixels, 320 by default. */
  readonly height?: number;
  /** Height of one row in CSS pixels, 28 by default. */
  readonly rowHeight?: number;
  /** Makes the rows selectable, with a mouse, a finger or the keyboard. It receives the level
   * that was on screen when the press began, even if the row has moved since. Nothing is
   * selected if somebody scrolls, lets go more than about 10 pixels away or outside of the list,
   * or if the book has lost its prices in between.
   *
   * Each side is then a `listbox` with an `option` per row, and no longer a `table`.
   *
   * With `grouping`, the price is the edge of its group: a bid is rounded down, an ask up. If
   * you switch between two books that are both live, give each ladder its own `key`. */
  readonly onSelectLevel?: (level: LadderLevel) => void;
  /** Words to use instead of the English ones. */
  readonly labels?: LadderLabels;
  /** Another class for the outer element, next to `db-ladder`. */
  readonly className?: string;
  /** Styles for the outer element. */
  readonly style?: BookStyle;
  /** What stands between asks and bids in the stacked layout, for example the last trade. The
   * spread by default. */
  readonly children?: ReactNode;
}
```

Example:

```ts
const props: OrderBookLadderProps = { view, layout: "stacked", height: 224, rowHeight: 28 };
```

### `DepthChart`

The total size between the midpoint and each price, with the midpoint in the middle.

Point at a price to read it: the last level up to there, the total, and the distance from the midpoint. A click, a finger that leaves the screen or the arrow keys choose a place that stays until something else gets the focus. The numbers follow the market, and are gone while the book has no prices. Screen readers get a summary, and the level after a key.

```ts
function DepthChart(props: DepthChartProps): ReactElement;
```

Example:

```tsx
const view = useOrderBook(book, { levels: 500 });
return <DepthChart view={view} {...createLadderFormat(view)} />;
```

### `DepthChartLabels`

The words in a chart. Those that you leave out stay English. Where a ladder has the same word, it has the same name, so one object can serve both.

```ts
interface DepthChartLabels {
  /** What the chart is, for screen readers. */
  readonly chart?: string;
  /** Name of the bids, for screen readers. */
  readonly bids?: string;
  /** Name of the asks, for screen readers. */
  readonly asks?: string;
  /** What stands before the price under the pointer. */
  readonly price?: string;
  /** What stands before the cumulative size at that price. */
  readonly total?: string;
  /** What stands before the midpoint. */
  readonly mid?: string;
  /** What stands before the spread. */
  readonly spread?: string;
  /** What stands before the largest total, which is at the top of the chart. */
  readonly max?: string;
}
```

Example:

```ts
const german: DepthChartLabels = {
  chart: "Markttiefe",
  bids: "Geld",
  asks: "Brief",
  price: "Preis",
  total: "Summe",
  mid: "Mitte",
  spread: "Spanne",
  max: "Max.",
};
```

### `DepthChartProps`

Props of `DepthChart`.

```ts
interface DepthChartProps extends LadderFormat {
  /** What to draw, from `useOrderBook` or `getView`. The default of 20 levels is a very small
   * part of most markets, so ask for a few hundred. */
  readonly view: OrderBookView;
  /** Height in CSS pixels with everything in it, 180 by default. Below 120 there is only the
   * curve, for a small picture in a list. The width follows the container. */
  readonly height?: number;
  /** How far the chart goes on each side, as a share of the midpoint: 0.01 is one percent. By
   * default it goes as far as the side of the view that ends first. If the view ends before the
   * range does, the curve ends there too. */
  readonly range?: number;
  /** Words to use instead of the English ones. */
  readonly labels?: DepthChartLabels;
  /** Another class for the outer element, next to `db-chart`. */
  readonly className?: string;
  /** Styles for the outer element. */
  readonly style?: BookStyle;
}
```

Example:

```ts
const props: DepthChartProps = { view, height: 200, range: 0.01 };
```

### `createLadderFormat`

Print every row with the same number of decimals, so that the columns line up. Name the places yourself if they should not change with the visible levels.

```ts
function createLadderFormat(
  view: OrderBookView,
  decimals: LadderDecimals = {},
): {
  readonly formatPrice: (price: string) => string;
  readonly formatSize: (size: string | number) => string;
};
```

Example:

```tsx
const format = createLadderFormat(view, { price: 2, size: 4 });
return <OrderBookLadder view={view} {...format} />;
```

### `LadderFormat`

How to print prices and sizes. It changes what is shown, never what is sorted or compared.

```ts
interface LadderFormat {
  /** Receives the price text of the view, or a spread in plain digits. Without it the text is
   * shown unchanged. */
  readonly formatPrice?: (price: string) => string;
  /** Receives a size as text, or a running total as a number. */
  readonly formatSize?: (size: string | number) => string;
}
```

Example:

```ts
const format: LadderFormat = { formatPrice: (price) => `$${price}` };
```

### `LadderDecimals`

How many decimal places to print, each from 0 to 100. Leave one out to print as many as the rows of the view need, without the zeros that some exchanges append.

```ts
interface LadderDecimals {
  /** Places for prices. */
  readonly price?: number;
  /** Places for sizes and totals. */
  readonly size?: number;
}
```

Example:

```ts
const decimals: LadderDecimals = { price: 2, size: 5 };
```

## `depthbook/testing`

### `createTestMarket`

Create a market for the tests of your app, without a network and without waiting. Books on it have their prices as soon as `start` returns. Without `prices`, they wait until the first `set`.

The market ignores `staleMs` and `intervalMs`, so a test never waits for them. `fail("stale")` acts as if the exchange had been silent for `staleMs`. Only `timeoutMs` of `readOrderBook` is real time.

```ts
function createTestMarket(prices?: TestPrices): TestMarket;
```

Example:

```ts
const market = createTestMarket({ bids: [["99", "2"]], asks: [["101", "1"]] });
console.log(market.book.getView().mid); // 100
market.fail("gap");
console.log(market.book.getSnapshot().status.state); // "resyncing"
```

### `TestPrices`

The prices of a test market. A side that you leave out stays as it is.

```ts
interface TestPrices {
  /** All bids, each as its price and size in decimal text. They can be in any order. */
  readonly bids?: readonly Level[];
  /** All asks. Pass `[]` for an empty side. */
  readonly asks?: readonly Level[];
}
```

Example:

```ts
const prices: TestPrices = {
  bids: [["99", "2"]],
  asks: [
    ["101", "1"],
    ["102", "4"],
  ],
};
```

### `TestFailure`

What can go wrong with a market. `rejected` is a refusal such as an unknown symbol, after which the book stops. After any other failure it tries again.

```ts
type TestFailure = Exclude<ErrorCode, "listener" | "timeout">;
```

Example:

```ts
const failure: TestFailure = "gap";
```

### `TestMarket`

A market that does what your test says. When one of its functions returns, every book on it has changed and all listeners have heard about it. In a test of a component, wrap the call in `act`. If a listener calls one, that change comes after the current one, once everybody has heard it.

```ts
interface TestMarket {
  /** Pass it to a component or function that opens a book of its own. Any number can use it. */
  readonly options: OrderBookOptions<"TEST">;
  /** Pass it to a component or function that expects a book. It is opened when you first ask. */
  readonly book: OrderBook;
  /** Change the prices. Throws a `BookError` if one is not decimal text. After `fail`, books get
   * the new prices when the market recovers. */
  readonly set: (prices: TestPrices) => void;
  /** Break every connection until you call `recover`. Books hide their prices, and their status
   * has a `BookError` with this code. Each further call is another failed attempt, except after
   * `rejected`, when the book has stopped. A book that starts while the market fails tells its
   * `error` listeners before `start` returns, so add them first. A component adds its own only
   * once it has mounted, so render it before you call this. Do not start the book again in an
   * `error` listener: it would fail at once, without end. */
  readonly fail: (code: TestFailure, reason?: string) => void;
  /** Let books connect again, without the wait between two attempts. After `rejected`, a book also
   * needs `start()`. */
  readonly recover: () => void;
}
```

Example:

```ts
const halve = ({ set }: TestMarket) => set({ bids: [["50", "2"]], asks: [["51", "1"]] });
```

### `createReplay`

Replay recorded messages to test an adapter. For the tests of an app, `createTestMarket` is easier.

```ts
function createReplay(options?: ReplayOptions): Replay;
```

Example:

```ts
const replay = createReplay();
const book = createOrderBook({
  adapter: okx,
  symbol: "BTC-USDT",
  transport: replay.transport,
});
```

### `Replay`

A connection that you play by hand. Everything acts on the newest one the book has opened.

```ts
interface Replay {
  /** Pass it to `createOrderBook`. Use one replay per book. */
  readonly transport: Transport;
  /** Open the connection. The book now subscribes and asks for its REST snapshot, if any. */
  readonly open: () => void;
  /** Deliver one message: recorded text, or an object that is sent as JSON. Kraken needs the
   * text, because its checksum counts the zeros in it. */
  readonly send: (message: unknown) => void;
  /** Break the connection. The book opens a new one after its retry delay. */
  readonly disconnect: () => void;
}
```

Example:

```ts
book.start();
replay.open();
replay.send(message);
replay.disconnect();
```

### `ReplayOptions`

Options of `createReplay`.

```ts
interface ReplayOptions {
  /** The answer to every request for a snapshot, as an object and not as text. It arrives one
   * microtask later. Of the built-in adapters, only Binance needs it. */
  readonly snapshot: unknown;
}
```

Example:

```ts
const options: ReplayOptions = { snapshot: { lastUpdateId: 1, bids: [], asks: [] } };
```

### `createDemoMarket`

Simulate a market without a network: 240 levels per side that drift at random. It is for demos and for development. In a test, `createTestMarket` has the prices that you choose.

```ts
function createDemoMarket(props: DemoMarketOptions = {}): DemoMarket;
```

Example:

```ts
const demo = createDemoMarket();
const book = createOrderBook(demo.options);
book.start();
```

### `DemoMarket`

A simulated market and its controls.

```ts
interface DemoMarket {
  /** Pass it to `createOrderBook` or to a hook. */
  readonly options: OrderBookOptions<"DEMO">;
  /** Updates per second, a positive integer. 12 at first. */
  readonly setRate: (rate: number) => void;
  /** Largest price move per update, a positive integer. 2 at first. */
  readonly setVolatility: (ticks: number) => void;
  /** Milliseconds that every connection takes to open, 0 at first. Without it the simulated
   * market connects too fast to see how your app looks while it waits. */
  readonly setLatency: (milliseconds: number) => void;
  /** Lose the next update. The book notices, hides its prices and recovers. */
  readonly dropUpdate: () => void;
}
```

Example:

```ts
demo.setRate(30);
demo.dropUpdate();
```

### `DemoMarketOptions`

Options of `createDemoMarket`.

```ts
interface DemoMarketOptions {
  /** Numbers from 0 up to but not including 1, `Math.random` by default. With numbers of your own,
   * the market is the same every time. */
  readonly random?: () => number;
}
```

Example:

```ts
const options: DemoMarketOptions = { random: () => 0.5 };
```

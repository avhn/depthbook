/** What to connect to, and how. The adapter decides which symbols and options are allowed.
 *
 * Without type arguments it describes a market on any exchange, for props and lists. A wrong
 * symbol is then found when the book connects, not when the code compiles.
 * @example
 * const markets: OrderBookOptions[] = [
 *   { adapter: binance, symbol: "BTCUSDT", adapterOptions: { limit: 5000 } },
 *   { adapter: okx, symbol: "BTC-USDT" },
 * ];
 */
export interface OrderBookOptions<S extends string = string, O extends object = object> {
  /** Exchange, imported from its own subpath. */
  readonly adapter: Adapter<S, O>;
  /** Market in the exchange's own spelling: `BTCUSDT`, `BTC-USDT` or `BTC/USD`. */
  readonly symbol: NoInfer<S>;
  /** Settings of this exchange, such as snapshot depth. */
  readonly adapterOptions?: NoInfer<O> | undefined;
  /** Longest silence in milliseconds before the book reconnects, 30000 by default. If the
   * exchange still answers but no level has changed for at least this long, the book stays live
   * and checks itself against a second connection. */
  readonly staleMs?: number | undefined;
  /** Shortest time between two notifications in milliseconds. Without it, there is one per display
   * frame. A new status does not wait for it. */
  readonly intervalMs?: number | undefined;
  /** Replacement for the network, for tests and proxies. */
  readonly transport?: Transport | undefined;
  /** Replacement for timers and randomness, for tests. */
  readonly scheduler?: Scheduler | undefined;
}
/** One market's order book. You own the connection: `start` opens it and `close` ends it,
 * whether or not anything listens. The methods do not use `this`, so you can pass them around.
 * @example
 * const stop = book.subscribe(() => console.log(book.getView({ levels: 1 })));
 * book.start();
 * // Later:
 * stop();
 * book.close();
 */
export interface OrderBook {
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
/** What `getView` should return: how many rows, and how coarse.
 * @example
 * const view = book.getView({ levels: 20, grouping: "0.05" });
 */
export interface ViewOptions {
  /** Rows per side, counted after grouping. A positive integer, 20 by default. */
  readonly levels?: number | undefined;
  /** Price step as decimal text, such as `"0.5"`. Bids round down and asks round up, so a
   * grouped price is never better than the real one. If an exchange sends only part of its
   * levels, a group that reaches beyond the last one is left out, so a very large step can leave
   * no rows. Ungrouped by default. */
  readonly grouping?: string | undefined;
  /** Also give every row its worth in the quote asset, such as the dollars in BTC-USD, as
   * `quoteSize` and `quoteTotal`. Off by default. */
  readonly quote?: boolean | undefined;
}
/** Both sides of the book, best price first. With a book from `createOrderBook`, they are empty
 * unless it is live. Totals, spread and midpoint are numbers for display, without the noise of
 * floating point: a spread of 0.1 is not 0.09999999999854481. The midpoint can have one decimal
 * more than the prices.
 * @example
 * const { bids, asks, spread } = book.getView();
 * console.log(bids[0]?.price, asks[0]?.price, spread);
 */
export interface OrderBookView {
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
/** One row of a view.
 * @example
 * const width = `${(100 * row.total) / view.maxTotal}%`;
 */
export interface PriceLevel {
  /** Price text from the exchange, or the edge of the group when the view is grouped. */
  readonly price: string;
  /** Size at this price in the base asset. Grouped sizes are summed exactly. */
  readonly size: string;
  /** Sizes added up from the best price to this row. A number, for display only. */
  readonly total: number;
  /** Price times size in the quote asset, as exact decimal text. A group adds up its levels at
   * their own prices, not at its edge. Only there if the view was read with `quote`. */
  readonly quoteSize?: string | undefined;
  /** The `quoteSize` of all rows from the best price to this one. A number, for display only.
   * Divided by `total`, it is the average price down to this row. Only there if the view was read
   * with `quote`. */
  readonly quoteTotal?: number | undefined;
}
/** Everything about the book except its prices. The same object until something changes. It is not
 * the snapshot that an exchange sends.
 * @example
 * const { status, updates } = book.getSnapshot();
 * console.log(status.state, `${updates} updates so far`);
 */
export interface BookSnapshot {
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
/** Where the book is in its life. Only a `live` book has prices.
 *
 * - `idle`: created, not started.
 * - `connecting`: started, and not complete yet.
 * - `live`: in sync.
 * - `resyncing`: something went wrong, and the book is on its way back. It stays in this state,
 *   with the last error, until it is live again.
 * - `error`: stopped, because the exchange or the adapter has refused. `start` tries again.
 * - `closed`: ended by `close`.
 * @example
 * function describe(status: SyncStatus) {
 *   switch (status.state) {
 *     case "live":
 *       return "In sync";
 *     case "resyncing":
 *       return `Reconnecting: ${status.error.message}`;
 *     case "error":
 *       return `Stopped: ${status.error.message}`;
 *     default:
 *       return "No prices yet";
 *   }
 * }
 */
export type SyncStatus =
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
/** Events and what their listeners receive. `update` arrives at most once per display frame or
 * `intervalMs`, the others at once.
 * @example
 * book.on("status", (status) => {
 *   if (status.state === "resyncing") console.log(`Next attempt in ${status.delayMs} ms`);
 * });
 */
export interface BookEvents {
  /** Every change of the status. */
  readonly status: SyncStatus;
  /** Everything that interrupts the book, including what will be retried, and what a listener of
   * another event has thrown. If nobody listens, that and a refusal are logged. */
  readonly error: BookError;
  /** The latest snapshot after one or more changes, at most once per display frame or
   * `intervalMs`. */
  readonly update: BookSnapshot;
}
/** The error given to `error` listeners and carried by the status after a failure. The message
 * starts with the exchange and the market. Adapters throw it too, with the code `rejected` when a
 * retry cannot help. In JSON it has its code and message.
 * @example
 * book.on("error", (error) => {
 *   if (error.code === "rejected") alert(error.message);
 * });
 */
export class BookError extends Error {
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
  ) {
    super(message, options);
    this.name = "BookError";
    this.code = code;
    this.retryAfterMs = options.retryAfterMs ?? 0;
  }
  /** What `JSON.stringify` writes. Without this, the message of an error would be missing. */
  toJSON(): Pick<BookError, "name" | "code" | "message" | "retryAfterMs"> {
    return { ...this, message: this.message };
  }
}
/** Why a connection or an update failed. A later version can add a code, so give a `switch` a
 * `default`.
 *
 * - `gap`: an update is missing, repeated or out of order, or the price has moved past the last
 *   level that the book knows.
 * - `checksum`: the book does not match the checksum the exchange sent.
 * - `transport`: the socket, the snapshot request or the exchange itself failed.
 * - `stale`: nothing usable arrived within `staleMs`.
 * - `invalid`: a message or a price cannot be read safely.
 * - `rejected`: the exchange refuses this symbol, the adapter refuses these options or has a
 *   mistake, or this runtime lacks something the book needs. The book stops until you call
 *   `start()` again. Every other failed connection is retried.
 * - `listener`: one of your listeners threw. The book keeps running.
 * - `timeout`: `readOrderBook` got no prices in time. A book never has this code.
 * @example
 * const expected: ErrorCode[] = ["gap", "stale", "transport"];
 */
export type ErrorCode =
  "gap" | "checksum" | "transport" | "stale" | "invalid" | "rejected" | "listener" | "timeout";
/** Stops a timer or removes a listener. Calling it again does nothing.
 * @example
 * const stop: Cancel = book.on("status", ({ state }) => console.log(state));
 * stop();
 */
export type Cancel = () => void;
/** A public feed: how to connect, how to read it and how to notice that something is missing.
 * Create one with `defineAdapter`.
 * @example
 * const exchanges: Adapter[] = [binance, okx, coinbase, kraken, bybit];
 */
export interface Adapter<S extends string = string, O extends object = object> {
  /** Exchange name, used in error messages. */
  readonly name: string;
  /** Start the protocol for one symbol. Keep connection state in here, not on the adapter. */
  // A method and not a property, so a list can hold adapters with different symbol types.
  connect(symbol: S, options?: O): Feed;
  /** Decides whether an update may follow the last one. */
  readonly sequence: Sequence;
  /** Checksum of the raw book, given up to 25 levels per side with the best price first. It is
   * compared with the `checksum` of a frame. Nobody sees prices before they have passed. */
  readonly checksum?: ((bids: readonly Level[], asks: readonly Level[]) => number) | undefined;
}
/** The protocol of one connection. `connect` returns a new one every time, so it can hold state.
 * @example
 * const feed: Feed = binance.connect("BTCUSDT", { limit: 5000 });
 * console.log(feed.url);
 */
export interface Feed {
  /** WebSocket address. */
  readonly url: string;
  /** Text messages to send once the socket is open. */
  readonly subscribe?: readonly string[] | undefined;
  /** Text to send every 15 seconds while the book is live, or every half `staleMs` if that is
   * shorter. The wait begins with the first message after the last ping, so a ping that is
   * followed by silence is not repeated. It is also sent once after a REST snapshot that no
   * update has joined yet. If `parse` returns `"confirmed"` for the answer, a quiet market does
   * not have to wait for a change. */
  readonly ping?: string | undefined;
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
  readonly snapshot?: SnapshotRequest | undefined;
  /** Levels per side that the exchange keeps up to date, if it does not send all of them. */
  readonly depth?: number | undefined;
  /** What it means when an update leaves more than `depth` levels on a side. `"drop"` is the
   * default: the exchange does not say which levels fall out, so the book removes the deepest.
   * `"gap"`: the exchange always says so, and one level too many proves that an update is
   * missing. */
  readonly surplus?: "drop" | "gap" | undefined;
  /** Milliseconds after which the exchange closes every connection. After 80 to
   * 90 percent of this time, the book opens the next one and changes over once that has caught up.
   * It looks at the clock every five seconds, so this should be a minute or more. */
  readonly lifetimeMs?: number | undefined;
}
/** A snapshot that has to be requested, because the socket sends only changes.
 * @example
 * const request: SnapshotRequest = {
 *   url: "https://feed.example.com/book?levels=1000",
 *   limit: 1000,
 *   parse: (json) => ({ ...(json as Frame), kind: "snapshot" }),
 * };
 */
export interface SnapshotRequest {
  /** Address of the snapshot. */
  readonly url: string;
  /** Levels per side that the address asks for. A side that comes back with that many was cut
   * off, and what lies beyond is unknown. The book then ends at its last price and requests
   * another snapshot when half of the levels are used up, but on one connection not sooner than
   * 5 ms per level after the last answer. Leave this out if the snapshot is always complete. */
  readonly limit?: number | undefined;
  /** Turn the decoded JSON into a frame of the kind `snapshot`. */
  readonly parse: (json: unknown) => Frame;
}
/** One exchange message in the engine's terms. Sizes are absolute, not differences.
 * @example
 * const frame: Frame = {
 *   kind: "delta",
 *   seq: 1042,
 *   ts: Date.now(),
 *   bids: [["1.10", "0"]],
 *   asks: [],
 * };
 */
export interface Frame {
  /** A `snapshot` starts the book or replaces all of it, a `delta` changes it. */
  readonly kind: "snapshot" | "delta";
  /** Sequence after this frame, a nonnegative safe integer. */
  readonly seq: number;
  /** Sequence this frame follows, for exchanges that link updates. */
  readonly prevSeq?: number | undefined;
  /** First sequence of a range, a nonnegative safe integer, for exchanges that batch updates. */
  readonly firstSeq?: number | undefined;
  /** Exchange time in Unix milliseconds, or `Date.now()` if the exchange sends none. */
  readonly ts: number;
  /** Changed bids, in wire order. */
  readonly bids: readonly Level[];
  /** Changed asks, in wire order. */
  readonly asks: readonly Level[];
  /** Checksum of the book after this frame. Leave it out when the exchange sends none. */
  readonly checksum?: number | undefined;
}
/** One price level as the exchange wrote it: price and absolute size in decimal text. A size of
 * zero removes the level.
 * @example
 * const bid: Level = ["1.10", "2"];
 */
export type Level = readonly [price: string, size: string];
/** Decide about the next delta: apply it, drop it because the book already contains it, or
 * report a gap to start over. `previous` is the `seq` of the last frame.
 *
 * A snapshot over HTTP overlaps with the updates that arrive in the meantime. Drop those that it
 * contains. The one after them may begin inside the snapshot, and `first` is true until it has
 * been applied. From then on, every update has to follow the last one exactly.
 * @example
 * // For a snapshot over HTTP and updates that each cover a range of numbers.
 * const sequence: Sequence = (previous, { firstSeq, seq }, first) => {
 *   if (first && seq <= previous) return "drop";
 *   const next = previous + 1;
 *   return firstSeq === next || (first && firstSeq! < next) ? "apply" : "gap";
 * };
 */
export type Sequence = (previous: number, delta: Frame, first: boolean) => "apply" | "drop" | "gap";
/** Replaces the network, one half or both. By default the native WebSocket and fetch are used.
 * @example
 * const transport: Transport = {
 *   fetch: async (url, signal) => {
 *     const response = await fetch(`/proxy?url=${encodeURIComponent(url)}`, { signal });
 *     const seconds = Number(response.headers.get("Retry-After"));
 *     if (seconds) throw new BookError("transport", "Busy", { retryAfterMs: seconds * 1000 });
 *     return response.json();
 *   },
 * };
 */
export interface Transport {
  /** Open a socket for a feed URL. Return it before calling any of its handlers. A book can ask
   * for a second one while the first is still in use. */
  readonly socket?: ((url: string) => Socket) | undefined;
  /** Load a REST snapshot and return its decoded JSON. If the exchange answers with an error,
   * return that as well: the Binance adapter knows which ones are final. If it asks you to
   * wait, throw a `BookError` with `retryAfterMs` instead. */
  readonly fetch?: ((url: string, signal: AbortSignal) => Promise<unknown>) | undefined;
}
/** The part of a WebSocket that the engine uses. The engine assigns the handlers.
 * @example
 * socket.onmessage?.({ data: "pong" });
 */
export interface Socket {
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
/** Clock and randomness, replaceable in tests.
 * @example
 * const cancel = scheduler.after(250, () => console.log("later"));
 */
export interface Scheduler {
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

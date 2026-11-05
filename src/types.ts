/** Price and absolute quantity, both unsigned decimal strings.
 * @example const bid: Level = ["1.10", "2"];
 */
export type Level = readonly [price: string, size: string];
/** Ordered display row. Totals are base asset quantities.
 * @example const width = row.total / view.maxTotal;
 */
export interface PriceLevel {
  readonly price: string;
  readonly size: string;
  readonly total: number;
}
/** Optional projection. Group before slicing the displayed rows.
 * @example const view = book.getView({ levels: 20, grouping: "0.05" });
 */
export interface ViewOptions {
  readonly levels?: number;
  readonly grouping?: string;
}
/** Best-first ladders. Mid and spread use ungrouped best quotes.
 * @example const { bids, asks } = book.getView();
 */
export interface OrderBookView {
  readonly bids: readonly PriceLevel[];
  readonly asks: readonly PriceLevel[];
  readonly maxTotal: number;
  readonly mid: number | null;
  readonly spread: number | null;
  readonly imbalance: number;
}
/** Machine-readable reason for a failed connection or update.
 * @example if (error.code === "gap") count++;
 */
export type ErrorCode = "gap" | "checksum" | "transport" | "stale" | "invalid" | "listener";
/** Error passed to error listeners, with the original cause if available.
 * @example book.on("error", error => console.warn(error.code));
 */
export class BookError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "BookError";
  }
}
/** Current lifecycle phase. Only live data has passed replay.
 * @example if (status.state === "resyncing") console.log(status.delay);
 */
export type SyncStatus =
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
/** Versioned store metadata, stable until the next change. Time is Unix milliseconds.
 * @example const {status,seq} = book.getSnapshot();
 */
export interface BookSnapshot {
  readonly version: number;
  readonly status: SyncStatus;
  readonly seq: number | null;
  readonly ts: number | null;
  readonly updates: number;
  readonly checksum: "verified" | "unavailable";
}
/** Named event payloads. Only update is coalesced.
 * @example type Retry = BookEvents["resync"];
 */
export interface BookEvents {
  readonly status: SyncStatus;
  readonly error: BookError;
  readonly update: BookSnapshot;
  readonly resync: Extract<SyncStatus, { state: "resyncing" }>;
}
/** Cancels a timer or removes a listener, idempotently.
 * @example const stop: Cancel = book.subscribe(render); stop();
 */
export type Cancel = () => void;
/** Clock with asynchronous, cancellable jobs. Random returns a value in [0, 1).
 * @example const timer = scheduler.after(250, reconnect);
 */
export interface Scheduler {
  readonly after: (milliseconds: number, run: () => void) => Cancel;
  readonly frame: (run: () => void) => Cancel;
  readonly random: () => number;
}
/** Minimal text socket shared by native and deterministic transports.
 * @example socket.onmessage = ({data}) => console.log(data);
 */
export interface Socket {
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  send(text: string): void;
  close(): void;
}
/** Injectable market data transport. The fetch function returns decoded JSON.
 * @example const transport: Transport = { fetch: async () => ({ levels: [] }) };
 */
export interface Transport {
  readonly socket?: (url: string) => Socket;
  readonly fetch?: (url: string, signal: AbortSignal) => Promise<unknown>;
}
/** One normalized exchange frame. Sizes replace existing sizes.
 * @example const frame: Frame = {kind:"delta",seq:2,ts:1000,bids:[["1","0"]],asks:[]};
 */
export interface Frame {
  readonly kind: "snapshot" | "delta";
  readonly seq: number;
  readonly prevSeq?: number;
  readonly firstSeq?: number;
  readonly ts: number;
  readonly bids: readonly Level[];
  readonly asks: readonly Level[];
  readonly checksum?: number;
}
/** Per-connection protocol. If provided, REST starts only after the socket opens.
 * @example const feed = binance.connect("BTCUSDT", {limit:100});
 */
export interface Feed {
  readonly url: string;
  readonly subscribe?: readonly string[];
  readonly ping?: string;
  readonly parse: (text: string) => readonly Frame[];
  readonly snapshot?: { readonly url: string; readonly parse: (json: unknown) => Frame };
}
/** Sequence decision for the next delta. First indicates the snapshot bridge.
 * @example const sequence: Sequence = (prev,d) => d.seq === prev+1 ? "apply" : "gap";
 */
export type Sequence = (previous: number, delta: Frame, first: boolean) => "apply" | "drop" | "gap";
/** Public feed protocol. State belongs to connect, not the shared adapter.
 * @example const feed = adapter.connect(symbol, undefined);
 */
export interface Adapter<S extends string = string, O extends object = Record<string, never>> {
  readonly name: string;
  readonly connect: (symbol: S, options?: O) => Feed;
  readonly sequence: Sequence;
  readonly checksum?: (bids: readonly Level[], asks: readonly Level[]) => number;
  readonly feedDepth?: number;
}
/** Options inferred from the chosen adapter. Durations are milliseconds.
 * @example createOrderBook({adapter:binance,symbol:"BTCUSDT",adapterOptions:{limit:500}});
 */
export interface OrderBookOptions<
  S extends string = string,
  O extends object = Record<string, never>,
> {
  readonly adapter: Adapter<S, O>;
  readonly symbol: NoInfer<S>;
  readonly adapterOptions?: NoInfer<O>;
  readonly depthLimit?: number;
  readonly staleMs?: number;
  readonly intervalMs?: number;
  readonly transport?: Transport;
  readonly scheduler?: Scheduler;
}
/** Synchronous reader with explicit, restartable connection ownership.
 * @example book.start(); const view = book.getView(); book.close();
 */
export interface OrderBook {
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

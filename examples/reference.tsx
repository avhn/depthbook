// Type-checked context for the short examples in docs/api.md. No connection on import.
import {
  createOrderBook,
  defineAdapter,
  BookError,
  type OrderBook,
  type OrderBookOptions,
  type OrderBookView,
  type PriceLevel,
  type ViewOptions,
  type Level,
  type ErrorCode,
  type SyncStatus,
  type BookEvents,
  type BookSnapshot,
  type Cancel,
  type Scheduler,
  type Socket,
  type Transport,
  type Frame,
  type Feed,
  type Adapter,
  type Sequence,
} from "depthbook";
import { binance, type BinanceOptions, type BinanceSymbol } from "depthbook/binance";
import { okx, okxChecksum, type OkxSymbol } from "depthbook/okx";
import { coinbase, type CoinbaseSymbol } from "depthbook/coinbase";
import { kraken, krakenChecksum, type KrakenOptions, type KrakenSymbol } from "depthbook/kraken";
import { bybit, type BybitOptions, type BybitSymbol } from "depthbook/bybit";
import { createReplay, createMockFeed, type Replay, type MockFeed } from "depthbook/testing";
import {
  useOrderBook,
  useOrderBookLadder,
  createLadderFormat,
  OrderBookLadder,
  DepthChart,
  SyncStatusBadge,
  type LadderModel,
  type LadderFormat,
  type LadderDecimals,
  type BookSelector,
  type BookInput,
  type LadderRow,
  type RowProps,
  type LadderProps,
  type DepthChartProps,
  type SyncStatusBadgeProps,
} from "depthbook/react";
import "depthbook/react/styles.css";

export const pair: BinanceSymbol = "BTCUSDT";
export const limits: BinanceOptions = { limit: 500, speed: 100 };
export const options: OrderBookOptions<BinanceSymbol, BinanceOptions> = {
  adapter: binance,
  symbol: pair,
  adapterOptions: limits,
};
export const spot = binance.connect(pair, limits);
export const instrument: OkxSymbol = "BTC-USDT";
export const books = okx.connect(instrument);
export const product: CoinbaseSymbol = "ETH-USD";
export const market = coinbase.connect(product);
export const protocol: Adapter<OkxSymbol> = okx;
export const named = defineAdapter({ ...okx, name: "Public books" });
export const feed: Feed = protocol.connect(instrument);
export const sequence: Sequence = (prev, d) => (d.seq === prev + 1 ? "apply" : "gap");
export const bid: Level = ["10.00", "1.25"];
export const frame: Frame = { kind: "snapshot", seq: 1, ts: 0, bids: [bid], asks: [] };
export const crc = okxChecksum([bid], [["11", "2"]]);
export const krakenPair: KrakenSymbol = "BTC/USD";
export const krakenDepth: KrakenOptions = { depth: 25 };
export const krakenFeed = kraken.connect(krakenPair, krakenDepth);
export const unsigned = krakenChecksum([bid], [["11.0", "2.00"]]);
export const bybitPair: BybitSymbol = "ETHUSDT";
export const bybitDepth: BybitOptions = { depth: 200 };
export const bybitFeed = bybit.connect(bybitPair, bybitDepth);
export const replay = createReplay();
export const tape: Replay = replay;
export const transport: Transport = tape.transport;
export const socket: Socket = transport.socket!("mock:");
export const simulated = createMockFeed(() => 0.5);
export const mock: MockFeed = simulated;
export const raw = createOrderBook(options);
export const book: OrderBook = raw;
export const snapshot: BookSnapshot = book.getSnapshot();
export const status: SyncStatus = snapshot.status;
export const topic = "resync" as const satisfies keyof BookEvents;
export const code: ErrorCode = "gap";
export const fault = new BookError(code, "Missing update");
export const projection: ViewOptions = { levels: 10, grouping: "0.05" };
export const view: OrderBookView = book.getView(projection);
export const best: PriceLevel | undefined = view.bids[0];
export function listen(scheduler: Scheduler) {
  const stop: Cancel = book.on(topic, (event) => console.log(event.delay));
  const timer: ReturnType<Scheduler["after"]> = scheduler.after(1000, stop);
  return timer;
}
export const input: BookInput = book;
export const midpoint: BookSelector<number | null> = (v) => v.mid;
export const decimals: LadderDecimals = { price: 2, size: 4 };
export const format = createLadderFormat(view, decimals);
export const labels: LadderFormat = { formatPrice: (p) => "USD " + p };
export const table: LadderProps = { view, height: 240, ...format };
export const chart: DepthChartProps = { view, height: 180 };
export const badge: SyncStatusBadgeProps = { status };
export function Reference() {
  const mid = useOrderBook(input, {}, midpoint);
  const rows = useOrderBookLadder(book, format);
  const model: LadderModel = rows;
  const row: LadderRow | undefined = model.bids[0];
  const props: RowProps | undefined = row && model.getRowProps(row);
  return (
    <section aria-label={props?.["data-price"]}>
      {mid}
      <OrderBookLadder {...table} />
      <DepthChart {...chart} />
      <SyncStatusBadge {...badge} />
    </section>
  );
}

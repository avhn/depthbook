import { expect, expectTypeOf, test } from "bun:test";
import {
  createManualBook,
  createOrderBook,
  defineAdapter,
  type OrderBook,
  type Adapter,
  type OrderBookOptions,
  type OrderBookView,
  type SyncStatus,
  type BookError,
  type Level,
  type PriceLevel,
} from "depthbook";
import { binance, type BinanceOptions, type BinanceSymbol } from "depthbook/binance";
import { okx } from "depthbook/okx";
import { bybit } from "depthbook/bybit";
import { coinbase } from "depthbook/coinbase";
import { kraken } from "depthbook/kraken";
import type { BookInput } from "depthbook/react";

test("a book has the six states that the usage policy promises until the next major version", () => {
  expectTypeOf<SyncStatus["state"]>().toEqualTypeOf<
    "idle" | "connecting" | "live" | "resyncing" | "error" | "closed"
  >();
});

test("adapter controls symbol and options inference and events narrow", () => {
  const options = {
    adapter: binance,
    symbol: "BTCUSDT",
    adapterOptions: { limit: 5000 },
  } satisfies OrderBookOptions<BinanceSymbol, BinanceOptions>;
  const book = createOrderBook(options);
  expectTypeOf(book).toEqualTypeOf<OrderBook>();
  expectTypeOf(book.getView()).toEqualTypeOf<OrderBookView>();
  book.on("error", (e) => expectTypeOf(e).toEqualTypeOf<BookError>());
  book.on("status", (s) => {
    if (s.state === "resyncing") expectTypeOf(s.delayMs).toEqualTypeOf<number>();
  });
  const custom = defineAdapter({
    name: "custom",
    connect: (symbol: "ONE" | "TWO", _opts?: { flag: boolean }) => ({
      url: symbol,
      parse: () => [],
    }),
    sequence: () => "gap",
  });
  expectTypeOf(custom).toEqualTypeOf<Adapter<"ONE" | "TWO", { flag: boolean }>>();
  createOrderBook({ adapter: custom, symbol: "ONE", adapterOptions: { flag: true } });
  // @ts-expect-error the depth has moved into what connect returns
  defineAdapter({ ...custom, feedDepth: 100 });
  const needy = (symbol: string, { url }: { url: string }) => ({
    url: url + symbol,
    parse: () => [],
  });
  // @ts-expect-error nobody has to pass options
  defineAdapter({ name: "needy", connect: needy, sequence: () => "gap" });
  // @ts-expect-error symbol must come from connect, not from this string
  createOrderBook({ adapter: custom, symbol: "THREE" });
  // @ts-expect-error invalid adapter option
  createOrderBook({ adapter: custom, symbol: "ONE", adapterOptions: { flag: 2 } });
  // @ts-expect-error invalid interval
  createOrderBook({ adapter: binance, symbol: "BTCUSDT", adapterOptions: { updateMs: 5 } });
  // @ts-expect-error product ID must include a separator
  createOrderBook({ adapter: coinbase, symbol: "BTCUSD" });
  // @ts-expect-error no OKX limit option
  createOrderBook({ adapter: okx, symbol: "ETH-USDT", adapterOptions: { limit: 10 } });
  // @ts-expect-error lowercase spot symbols are invalid
  createOrderBook({ adapter: binance, symbol: "ethusdt" });
  const readonlyCheck = () => {
    // @ts-expect-error unknown event
    book.on("tick", () => {});
    // @ts-expect-error views are immutable
    book.getView().asks[0]!.size = "1";
  };
  expectTypeOf(readonlyCheck).toBeFunction();
});

test("symbols can be put together from typed parts", () => {
  const assets = ["BTC", "ETH"] as const;
  const quote = "USDC" as Uppercase<string>;
  for (const asset of assets) {
    createOrderBook({ adapter: binance, symbol: `${asset}USDT` });
    createOrderBook({ adapter: bybit, symbol: `${asset}${quote}` });
    createOrderBook({ adapter: kraken, symbol: `${asset}/EUR` });
  }
  createOrderBook({ adapter: binance, symbol: quote });
  const typed: string = "btc";
  // @ts-expect-error text from elsewhere may be lowercase
  createOrderBook({ adapter: binance, symbol: `${typed}USDT` });
  createOrderBook({ adapter: binance, symbol: `${typed}usdt`.toUpperCase() as BinanceSymbol });
});

test("markets of different exchanges fit in one list or prop", () => {
  const markets: OrderBookOptions[] = [
    { adapter: binance, symbol: "BTCUSDT", adapterOptions: { limit: 1000 } },
    { adapter: kraken, symbol: "BTC/USD", adapterOptions: { depth: 500 } },
    { adapter: okx, symbol: "BTC-USDT" },
  ];
  expectTypeOf(markets.map((market) => createOrderBook(market))).toEqualTypeOf<OrderBook[]>();
  expectTypeOf(markets[0]!).toExtend<BookInput>();
  expectTypeOf(createOrderBook(markets[0]!)).toExtend<BookInput>();
  // An app can pass on settings that nobody has chosen, even with exactOptionalPropertyTypes.
  const chosen: { limit?: 1000 | 5000; grouping?: string; staleMs?: number } = {};
  const { limit, grouping, staleMs } = chosen;
  const book = createOrderBook({
    adapter: binance,
    symbol: "BTCUSDT",
    adapterOptions: { limit },
    staleMs,
  });
  expect(book.getView({ levels: undefined, grouping }).bids).toEqual([]);
  // So can somebody who describes a feed.
  const described: { ping?: string; depth?: number; prevSeq?: number } = {};
  const { ping, depth, prevSeq } = described;
  const own = defineAdapter({
    name: "Own",
    sequence: () => "apply",
    connect: () => ({
      url: "wss://feed.example.com",
      ping,
      depth,
      parse: () => [{ kind: "snapshot", seq: 1, prevSeq, ts: 1, bids: [], asks: [] }],
    }),
  });
  expect(createOrderBook({ adapter: own, symbol: "ANY" }).getSnapshot().version).toBe(0);
  // Without options there is nothing to disagree about, so the list needs no annotation.
  const plain = [
    { adapter: binance, symbol: "BTCUSDT" },
    { adapter: coinbase, symbol: "BTC-USD" },
  ] as const;
  for (const market of plain) createOrderBook(market);
});

test("a manual book takes numbers, wants both sides and can have no view", () => {
  const book = createManualBook();
  expectTypeOf(book.getView()).toEqualTypeOf<OrderBookView | null>();
  const levels: readonly Level[] = [["1", "2"]];
  book.replace({ bids: levels, asks: [[3, "4"]] });
  const wrong = () => {
    // @ts-expect-error a missing side is a mistake and not an empty one
    book.replace({ bids: levels });
    // @ts-expect-error a level is a pair
    book.replace({ bids: [{ price: "1", size: "2" }], asks: [] });
    // @ts-expect-error an adapter still has to keep the text of the exchange
    [1, 2] satisfies Level;
    // @ts-expect-error the hooks need a status, and this book has none
    ((_: BookInput) => {})(book);
  };
  expectTypeOf(wrong).toBeFunction();
  // A row that somebody has made for a test before 1.1.0.
  const row: PriceLevel = { price: "1", size: "2", total: 2 };
  expectTypeOf(row.quoteTotal).toEqualTypeOf<number | undefined>();
});

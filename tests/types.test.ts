import { test, expectTypeOf } from "bun:test";
import {
  createOrderBook,
  defineAdapter,
  type OrderBook,
  type Adapter,
  type OrderBookOptions,
  type OrderBookView,
  type BookError,
} from "depthbook";
import { binance, type BinanceOptions, type BinanceSymbol } from "depthbook/binance";
import { okx } from "depthbook/okx";
import { coinbase } from "depthbook/coinbase";

test("adapter controls symbol and options inference and events narrow", () => {
  const options = {
    adapter: binance,
    symbol: "BTCUSDT",
    adapterOptions: { limit: 500 },
  } satisfies OrderBookOptions<BinanceSymbol, BinanceOptions>;
  const book = createOrderBook(options);
  expectTypeOf(book).toEqualTypeOf<OrderBook>();
  expectTypeOf(book.getView()).toEqualTypeOf<OrderBookView>();
  book.on("error", (e) => expectTypeOf(e).toEqualTypeOf<BookError>());
  book.on("status", (s) => {
    if (s.state === "resyncing") expectTypeOf(s.delay).toEqualTypeOf<number>();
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
  // @ts-expect-error symbol must come from connect, not from this string
  createOrderBook({ adapter: custom, symbol: "THREE" });
  // @ts-expect-error invalid adapter option
  createOrderBook({ adapter: custom, symbol: "ONE", adapterOptions: { flag: 2 } });
  // @ts-expect-error invalid interval
  createOrderBook({ adapter: binance, symbol: "BTCUSDT", adapterOptions: { speed: 5 } });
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

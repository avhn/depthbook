import { expect, test } from "bun:test";
import { createOrderBook, type OrderBookOptions, type Level } from "depthbook";
import { binance } from "depthbook/binance";
import { okx } from "depthbook/okx";
import { coinbase, type CoinbaseSymbol } from "depthbook/coinbase";
import { createReplay } from "depthbook/testing";
import { clock } from "./helper.js";
import { kraken } from "depthbook/kraken";

test("Kraken stops in a runtime that hides the source text of numbers", () => {
  const replay = createReplay();
  const book = createOrderBook({
    adapter: kraken,
    symbol: "BTC/USD",
    scheduler: clock().scheduler,
    transport: replay.transport,
  });
  const parse = JSON.parse;
  try {
    // Model a pre-context runtime: only key and value reach the reviver.
    JSON.parse = (text, reviver): unknown =>
      parse(
        text,
        reviver &&
          function (this: unknown, key: string, value: unknown): unknown {
            return reviver.call(this, key, value);
          },
      );
    book.on("error", () => {});
    book.start();
    replay.open();
    replay.send(
      '{"channel":"book","type":"snapshot","data":[{"symbol":"BTC/USD","bids":[{"price":12.50,"qty":2.00}],"asks":[],"checksum":0,"timestamp":"2026-01-01T00:00:00Z"}]}',
    );
  } finally {
    JSON.parse = parse;
  }
  expect(book.getSnapshot().status).toMatchObject({
    state: "error",
    error: {
      code: "rejected",
      message:
        "Kraken BTC/USD: Checksums need a runtime whose JSON.parse passes source text to its reviver",
    },
  });
  expect(book.getView().bids).toHaveLength(0);
  book.close();
});

function recorded<S extends string, O extends object>(
  options: OrderBookOptions<S, O>,
  file: string,
  seq: number,
  bid: string,
  ask: string,
) {
  test(`recorded ${file} converges`, async () => {
    const fixture = (await Bun.file(`${import.meta.dir}/fixtures/${file}.json`).json()) as {
      rest?: unknown;
      messages: unknown[];
    };
    const replay = createReplay({ snapshot: fixture.rest });
    const book = createOrderBook({
      ...options,
      transport: replay.transport,
      scheduler: clock().scheduler,
    });
    book.start();
    replay.open();
    fixture.messages.forEach(replay.send);
    await Promise.resolve();
    expect(book.getSnapshot()).toMatchObject({
      status: { state: "live" },
      seq,
      checksum: "unavailable",
    });
    expect(book.getView().bids[0]?.price).toBe(bid);
    expect(book.getView().asks[0]?.price).toBe(ask);
    book.close();
  });
}
recorded(
  { adapter: binance, symbol: "BTCUSDT" },
  "binance-BTC",
  105708276206,
  "47025.86000000",
  "47025.87000000",
);
recorded(
  { adapter: binance, symbol: "ETHUSDT" },
  "binance-ETH",
  85605286008,
  "1549.29000000",
  "1549.30000000",
);
recorded({ adapter: okx, symbol: "BTC-USDT" }, "okx-BTC", 87753522496, "47023.9", "47024");
recorded({ adapter: okx, symbol: "ETH-USDT" }, "okx-ETH", 79336901712, "1549.36", "1549.37");
recorded({ adapter: coinbase, symbol: "BTC-USD" }, "coinbase-BTC", 6, "46993.25", "46993.26");
recorded({ adapter: coinbase, symbol: "ETH-USD" }, "coinbase-ETH", 7, "1548.05", "1548.12");

const bids: Level[] = [
  ["3366.1", "7"],
  ["3366", "6"],
  ["3365.9", "5"],
  ["3365.8", "4"],
];
const asks: Level[] = [
  ["3366.8", "9"],
  ["3368", "8"],
  ["3372", "8"],
  ["3373", "6"],
];
test("legacy OKX worked example interleaves both sides, including unequal lengths and top 25 cutoff", () => {
  // Independent signed CRC32 values from zlib, not the adapter under test.
  const checksum = okx.checksum!;
  expect(checksum(bids, asks)).toBe(-1737562028);
  expect(checksum(bids.slice(0, 1), asks)).toBe(-843843717);
  const many = Array<Level>(26).fill(["1", "2"]);
  expect(checksum(many, asks)).toBe(checksum(many.slice(0, 25), asks));
});
function okxSession() {
  const replay = createReplay(),
    time = clock();
  const book = createOrderBook({
    adapter: okx,
    symbol: "BTC-USDT",
    depthLimit: 1,
    scheduler: time.scheduler,
    transport: replay.transport,
  });
  book.start();
  replay.open();
  function send(prevSeqId: number, seqId: number, checksum = 0) {
    const initial = prevSeqId === -1;
    replay.send({
      arg: { instId: "BTC-USDT", channel: "books" },
      action: initial ? "snapshot" : "update",
      data: [
        {
          prevSeqId,
          seqId,
          ts: "1000",
          checksum,
          bids: initial ? bids : [],
          asks: initial ? asks : [],
        },
      ],
    });
  }
  return { send, book, ...time };
}
test("checks raw depth beyond display limit and clears corrupt updates before notifying", () => {
  const { book, send } = okxSession();
  send(-1, 10, -1737562028);
  expect(book.getSnapshot().checksum).toBe("verified");
  expect(book.getView().asks).toHaveLength(1);
  send(10, 11, 123);
  expect(book.getSnapshot().status).toMatchObject({
    state: "resyncing",
    error: { code: "checksum" },
  });
  expect(book.getView().bids).toHaveLength(0);
});
test("OKX fixed zero, empty heartbeat, maintenance reset, gap and ping", () => {
  const { book, send, advance } = okxSession();
  send(-1, 10);
  advance(15000);
  send(10, 15);
  send(15, 15);
  send(15, 3);
  send(3, 5);
  expect(book.getSnapshot()).toMatchObject({
    seq: 5,
    checksum: "unavailable",
    status: { state: "live" },
  });
  send(4, 6);
  expect(book.getSnapshot().status).toMatchObject({ error: { code: "gap" } });
});
test("Coinbase advances sequence for control messages, merges batched events and detects missing frames", () => {
  const replay = createReplay();
  const book = createOrderBook({
    adapter: coinbase,
    symbol: "BTC-USD",
    scheduler: clock().scheduler,
    transport: replay.transport,
  });
  book.start();
  replay.open();
  function send(seq: number, channel: string, events: unknown[] = []) {
    replay.send({ sequence_num: seq, timestamp: "2026-01-01T00:00:00Z", channel, events });
  }
  function event(type: string, side: string) {
    return {
      type,
      product_id: "BTC-USD",
      updates: [{ side, price_level: "10", new_quantity: "1" }],
    };
  }
  send(0, "subscriptions");
  send(1, "l2_data", [event("snapshot", "bid"), event("update", "offer")]);
  send(2, "heartbeats");
  send(3, "subscriptions");
  expect(book.getSnapshot().seq).toBe(3);
  expect(book.getView().spread).toBe(0);
  send(5, "l2_data", [event("update", "bid")]);
  expect(book.getSnapshot().status).toMatchObject({ error: { code: "gap" } });
});
test("Coinbase drops a product that it had confirmed", () => {
  const feed = coinbase.connect("BTC-USD");
  const send = (sequence_num: number, channel: string, events: object[]) =>
    feed.parse(
      JSON.stringify({ channel, sequence_num, timestamp: "2026-01-01T00:00:00Z", events }),
    );
  const empty = [{ subscriptions: {} }];
  expect(() => send(0, "subscriptions", empty)).toThrow("Unknown product");
  send(0, "l2_data", [{ type: "snapshot", product_id: "BTC-USD", updates: [] }]);
  expect(send(1, "subscriptions", [{ subscriptions: { level2: ["BTC-USD"] } }])).toHaveLength(1);
  // It existed a moment ago, so this is worth another attempt.
  expect(() => send(2, "subscriptions", empty)).toThrow(
    expect.objectContaining({ code: "invalid", message: "Coinbase ended the subscription" }),
  );
});
test("Coinbase answers for dollars when somebody asks for USDC", () => {
  const message = (product: string) =>
    JSON.stringify({
      channel: "l2_data",
      sequence_num: 0,
      timestamp: "2026-01-01T00:00:00Z",
      events: [{ type: "snapshot", product_id: product, updates: [] }],
    });
  const open = (symbol: CoinbaseSymbol) => coinbase.connect(symbol);
  expect(open("BTC-USDC").parse(message("BTC-USD"))).toHaveLength(1);
  // This one has a book of its own.
  expect(open("USDT-USDC").parse(message("USDT-USDC"))).toHaveLength(1);
  for (const [symbol, product] of [
    ["BTC-USDC", "ETH-USD"],
    ["BTC-USD", "BTC-USDC"],
    ["BTC-USDT", "BTC-USD"],
  ] as const) {
    expect(() => open(symbol).parse(message(product))).toThrow("Unexpected market data");
  }
});
test("Binance and OKX say when they are about to close a connection", () => {
  const shutdown = '{"e":"serverShutdown","E":1770123456789,"T":1770124000000}';
  expect(binance.connect("BTCUSDT").parse(shutdown)).toBe("closing");
  const notice = (code: string) => JSON.stringify({ event: "notice", code, msg: "", connId: "a4" });
  expect(okx.connect("BTC-USDT").parse(notice("64008"))).toBe("closing");
  // OKX announces other things, too.
  expect(okx.connect("BTC-USDT").parse(notice("64009"))).toEqual([]);
});
test("a Binance book never claims more levels than Binance sends", () => {
  const limitOf = (limit: number) => {
    const { snapshot } = binance.connect("BTCUSDT", { limit: limit as 7500 });
    return [snapshot?.limit, new URL(snapshot!.url).searchParams.get("limit")];
  };
  expect(limitOf(7500)).toEqual([7500, "7500"]);
  // Binance would answer with 7500 levels, and the book has to know where they end.
  expect(limitOf(10000)).toEqual([7500, "7500"]);
});
test("malformed or misrouted market data fails closed", () => {
  const b = binance.connect("ETHUSDT", { updateMs: 1000 });
  expect(b.url.endsWith("@depth")).toBe(true);
  expect(() => b.parse("[]")).toThrow();
  expect(() => b.parse('{"s":"BTCUSDT"}')).toThrow();
  expect(() => b.snapshot?.parse({ lastUpdateId: 1, bids: null, asks: [] })).toThrow();
  expect(() => b.snapshot?.parse({ lastUpdateId: 1, bids: [[42, 2]], asks: [] })).toThrow();
  expect(() => b.snapshot?.parse({ lastUpdateId: 2 ** 54, bids: [], asks: [] })).toThrow();
  expect(okx.connect("BTC-USDT").parse("pong")).toEqual([]);
  const empty = '{"arg":{"channel":"books","instId":"BTC-USDT"},"action":"update","data":[]}';
  expect(() => okx.connect("BTC-USDT").parse(empty)).toThrow("Unexpected market data");
  expect(() =>
    okx.connect("BTC-USDT").parse('{"event":"error","msg":"invalid subscription"}'),
  ).toThrow("invalid subscription");
  expect(() =>
    coinbase.connect("BTC-USD").parse('{"type":"error","message":"invalid product"}'),
  ).toThrow("invalid product");
});

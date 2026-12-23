import { expect, spyOn, test } from "bun:test";
import { BookError, createOrderBook, type OrderBookOptions } from "depthbook";
import { binance } from "depthbook/binance";
import { bybit } from "depthbook/bybit";
import { coinbase } from "depthbook/coinbase";
import { kraken } from "depthbook/kraken";
import { okx } from "depthbook/okx";
import { adapter, clock, frame, network } from "./helper.js";

function session(options: OrderBookOptions, net = network()) {
  const time = clock();
  const book = createOrderBook({
    ...options,
    scheduler: time.scheduler,
    transport: net.transport,
  });
  return { ...time, ...net, book };
}

// Recorded on 2026-12-23 by asking each exchange for a market that does not exist.
const unknown: [market: OrderBookOptions, answer: string, message: string][] = [
  [
    { adapter: okx, symbol: "NOPE-USDT" },
    '{"event":"error","msg":"Subscribe failed, wrong URL or channel:books,instId:NOPE-USDT doesn\'t exist. Please use the correct URL, channel and parameters referring to API document.","code":"60018","connId":"00944ddd"}',
    "OKX NOPE-USDT: 60018 Subscribe failed, wrong URL or channel:books,instId:NOPE-USDT doesn't exist. Please use the correct URL, channel and parameters referring to API document.",
  ],
  [
    { adapter: bybit, symbol: "NOPEUSDT" },
    '{"success":false,"ret_msg":"Invalid symbol :[orderbook.50.NOPEUSDT]","conn_id":"dcl1kecormdqm885fj60-7nyg","op":"subscribe"}',
    "Bybit NOPEUSDT: Invalid symbol :[orderbook.50.NOPEUSDT]",
  ],
  [
    { adapter: kraken, symbol: "NOPE/USD" },
    '{"error":"Currency pair not supported NOPE/USD","method":"subscribe","success":false,"symbol":"NOPE/USD","time_in":"2026-12-22T22:41:56.390609Z","time_out":"2026-12-22T22:41:56.390667Z"}',
    "Kraken NOPE/USD: Currency pair not supported NOPE/USD",
  ],
  [
    { adapter: coinbase, symbol: "NOPE-USD" },
    '{"channel":"subscriptions","timestamp":"2026-12-22T22:41:56.655573702Z","sequence_num":0,"events":[{"subscriptions":{}}]}',
    "Coinbase NOPE-USD: Unknown product",
  ],
];
for (const [market, answer, message] of unknown)
  test(`${market.adapter.name} reports an unknown market once and stops`, () => {
    const { book, open, send, advance, sockets, tasks } = session(market);
    const errors: BookError[] = [];
    book.on("error", (error) => errors.push(error));
    book.start();
    open(0);
    send(0, answer);
    expect(errors.map((error) => [error.code, error.message])).toEqual([["rejected", message]]);
    expect(book.getSnapshot().status).toEqual({ state: "error", error: errors[0]! });
    advance(60000);
    expect(tasks.size).toBe(0);
    expect(sockets.map((socket) => socket.closed)).toEqual([true]);
    book.start();
    expect(book.getSnapshot().status.state).toBe("connecting");
    expect(sockets).toHaveLength(2);
    book.close();
  });

test("a book without an error listener logs that it gave up", () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const [market, answer, message] = unknown[1]!;
    for (const listening of [false, true]) {
      const { book, open, send } = session(market);
      if (listening) book.on("error", () => {});
      book.start();
      open(0);
      send(0, answer);
    }
    expect(log.mock.calls).toEqual([[new BookError("rejected", message)]]);
  } finally {
    log.mockRestore();
  }
});

for (const [market, answer, message] of [
  [
    { adapter: okx, symbol: "BTC-USDT" },
    '{"event":"error","code":"60014","msg":"Requests too frequent"}',
    "OKX BTC-USDT: 60014 Requests too frequent",
  ],
  [
    { adapter: bybit, symbol: "BTCUSDT" },
    '{"success":false,"ret_msg":"Too many visits!","op":"subscribe"}',
    "Bybit BTCUSDT: Too many visits!",
  ],
  [
    { adapter: kraken, symbol: "BTC/USD" },
    '{"method":"subscribe","success":false,"error":"Exceeded msg rate"}',
    "Kraken BTC/USD: Exceeded msg rate",
  ],
  [
    { adapter: coinbase, symbol: "BTC-USD" },
    '{"type":"error","message":"rate limit exceeded"}',
    "Coinbase BTC-USD: rate limit exceeded",
  ],
] as [OrderBookOptions, string, string][])
  test(`${market.adapter.name} retries after an error that can pass, without logging it`, () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    try {
      const { book, open, send } = session(market);
      book.start();
      open(0);
      send(0, answer);
      expect(book.getSnapshot().status).toMatchObject({
        state: "resyncing",
        error: { code: "transport", message },
      });
      book.close();
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

test("Coinbase counts a subscription notice without details as no refusal", () => {
  const feed = coinbase.connect("BTC-USD");
  const notice = { channel: "subscriptions", timestamp: "2026-01-01T00:00:00Z", sequence_num: 0 };
  for (const events of [
    undefined,
    [],
    [{}],
    [{ subscriptions: { heartbeats: ["heartbeats"] } }],
    [{ subscriptions: { level2: ["BTC-USD"] } }],
  ])
    expect(feed.parse(JSON.stringify({ ...notice, events }))).toEqual([]);
});

test("somebody who listens right after start() hears why it could not connect", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const { book } = session({ adapter: binance, symbol: "btcusdt" });
    const errors: string[] = [];
    book.start();
    expect(book.getSnapshot().status.state).toBe("connecting");
    book.on("error", ({ code }) => errors.push(code));
    await Promise.resolve();
    expect(errors).toEqual(["rejected"]);
    expect(log).not.toHaveBeenCalled();
    // Closing in the meantime calls it off.
    book.start();
    book.close();
    await Promise.resolve();
    expect(errors).toEqual(["rejected"]);
    expect(book.getSnapshot().status.state).toBe("closed");
  } finally {
    log.mockRestore();
  }
});
test("symbols and options that cannot work are refused before connecting", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const [market, message] of [
      [{ adapter: binance, symbol: "BTC-USDT" }, "Expected a symbol such as BTCUSDT"],
      [{ adapter: binance, symbol: "btcusdt" }, "Expected a symbol such as BTCUSDT"],
      [{ adapter: bybit, symbol: "BTC/USDT" }, "Expected a symbol such as BTCUSDT"],
      [{ adapter: kraken, symbol: "BTCUSD" }, "Expected a symbol such as BTC/USD"],
      [
        { adapter: bybit, symbol: "BTCUSDT", adapterOptions: { depth: 500 } },
        "Depth must be 1, 50, 200 or 1000, got 500",
      ],
      [
        { adapter: kraken, symbol: "BTC/USD", adapterOptions: { depth: 50 } },
        "Depth must be 10, 25, 100, 500 or 1000, got 50",
      ],
    ] as [OrderBookOptions, string][]) {
      const { book, sockets } = session(market);
      book.start();
      await Promise.resolve();
      expect(book.getSnapshot().status).toMatchObject({
        state: "error",
        error: {
          code: "rejected",
          message: `${market.adapter.name} ${market.symbol}: ${message}`,
        },
      });
      expect(sockets).toHaveLength(0);
    }
    expect(log).toHaveBeenCalledTimes(6);
  } finally {
    log.mockRestore();
  }
});

test("a Binance pair with a Chinese name is encoded in both addresses", () => {
  const feed = binance.connect("币安人生USDT");
  expect(new URL(feed.url).pathname).toBe(`/ws/${encodeURIComponent("币安人生")}usdt@depth@100ms`);
  expect(new URL(feed.snapshot!.url).searchParams.get("symbol")).toBe("币安人生USDT");
  expect(feed.parse('{"result":["币安人生usdt@depth@100ms"],"id":1}')).toEqual([]);
});

test("Binance's error answers are understood when a fetch just passes them on", async () => {
  for (const [answer, status] of [
    [
      { code: -1121, msg: "Invalid symbol." },
      { state: "error", error: { code: "rejected", message: "-1121 Invalid symbol." } },
    ],
    [
      { code: -1003, msg: "Too much request weight used." },
      { state: "resyncing", error: { message: "-1003 Too much request weight used." } },
    ],
  ] as const) {
    const { book, open } = session(
      { adapter: binance, symbol: "NOPEUSDT" },
      network(() => Promise.resolve(answer)),
    );
    book.on("error", () => {});
    book.start();
    open(0);
    await Promise.resolve();
    const message = `Binance NOPEUSDT: ${status.error.message}`;
    expect(book.getSnapshot().status).toMatchObject({
      ...status,
      error: { ...status.error, message },
    });
    book.close();
  }
});

test("anything can be thrown, even what has no text form", () => {
  const secretive = Object.defineProperty(new Error(), "message", {
    get() {
      throw new Error("No");
    },
  });
  for (const thrown of [Object.create(null), secretive]) {
    const { book, open, send } = session({
      adapter: {
        ...adapter,
        sequence() {
          throw thrown;
        },
      },
      symbol: "X",
    });
    book.start();
    open(0);
    send(0, frame(1));
    expect(book.getView().bids).toHaveLength(1);
    send(0, frame(2));
    expect(book.getView().bids).toEqual([]);
    expect(book.getSnapshot().status).toMatchObject({
      state: "resyncing",
      error: { code: "transport", message: "test X: Unknown error" },
    });
    book.close();
  }
});

test("unreadable data is quoted, and long messages are cut", () => {
  const long = `{"e":"trade","x":"${"9".repeat(300)}"}`;
  for (const [text, message] of [
    ["not json", "Expected a JSON object in not json"],
    [long, `Unexpected market data in ${long.slice(0, 200)}...`],
  ] as const) {
    const { book, open, send } = session({ adapter: binance, symbol: "BTCUSDT" });
    book.start();
    open(0);
    send(0, text);
    expect(book.getSnapshot().status).toMatchObject({
      error: { code: "invalid", message: `Binance BTCUSDT: ${message}` },
    });
    book.close();
  }
});

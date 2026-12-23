import { expect, test } from "bun:test";
import { BookError, createOrderBook, type Level } from "depthbook";
import { kraken, krakenChecksum } from "depthbook/kraken";
import { createReplay } from "depthbook/testing";
import { clock, frame, read, setup } from "./helper.js";

// https://docs.kraken.com/exchange/guides/websockets/book-checksum-v2.md
test("Kraken worked example hashes only the best 10 asks then bids, including trailing zeros", () => {
  const bids: Level[] = [
    ["45283.5", "0.10000000"],
    ["45283.4", "1.54582015"],
    ["45282.1", "0.10000000"],
    ["45281.0", "0.10000000"],
    ["45280.3", "1.54592586"],
    ["45279.0", "0.07990000"],
    ["45277.6", "0.03310103"],
    ["45277.5", "0.30000000"],
    ["45277.3", "1.54602737"],
    ["45276.6", "0.15445238"],
  ];
  const asks: Level[] = [
    ["45285.2", "0.00100000"],
    ["45286.4", "1.54571953"],
    ["45286.6", "1.54571109"],
    ["45289.6", "1.54560911"],
    ["45290.2", "0.15890660"],
    ["45291.8", "1.54553491"],
    ["45294.7", "0.04454749"],
    ["45296.1", "0.35380000"],
    ["45297.5", "0.09945542"],
    ["45299.5", "0.18772827"],
  ];
  expect(krakenChecksum(bids, asks)).toBe(3310070434);
  expect(krakenChecksum([...bids, ["45276.0", "9"]], [...asks, ["45300.0", "1"]])).toBe(3310070434);
});

async function recording(asset: string) {
  // Keep messages as text: re-encoding a parsed number loses checksum-significant zeros.
  return (await Bun.file(`${import.meta.dir}/fixtures/kraken-${asset}.json`).json()) as {
    messages: string[];
  };
}
for (const [asset, bid, ask, size] of [
  ["BTC", "47155.4", "47155.5", "0.25790450"],
  ["ETH", "1556.76", "1556.87", "0.64221320"],
] as const) {
  test(`recorded kraken-${asset} verifies every update and trims displaced prices`, async () => {
    const { messages } = await recording(asset);
    const replay = createReplay();
    const book = createOrderBook({
      adapter: kraken,
      symbol: `${asset}/USD`,
      adapterOptions: { depth: 10 },
      transport: replay.transport,
      scheduler: clock().scheduler,
    });
    book.start();
    replay.open();
    for (const [i, text] of messages.entries()) {
      replay.send(text);
      expect(book.getSnapshot()).toMatchObject({
        status: { state: "live" },
        seq: i + 1,
        checksum: "verified",
      });
      expect(book.getView().bids).toHaveLength(10);
      expect(book.getView().asks).toHaveLength(10);
    }
    expect(book.getSnapshot().updates).toBe(5);
    expect(book.getView().bids[0]?.price).toBe(bid);
    expect(book.getView().asks[0]).toMatchObject({ price: ask, size });
    book.close();
  });
}

test("Kraken checks raw reserve levels and hides prices on a missing update", async () => {
  const { messages } = await recording("BTC");
  const replay = createReplay();
  const book = createOrderBook({
    adapter: kraken,
    symbol: "BTC/USD",
    adapterOptions: { depth: 10 },
    depthLimit: 1,
    scheduler: clock().scheduler,
    transport: replay.transport,
  });
  book.start();
  replay.open();
  replay.send(messages[0]);
  expect(book.getSnapshot().checksum).toBe("verified");
  expect(book.getView().asks).toHaveLength(1);
  replay.send(messages[2]);
  expect(book.getSnapshot().status).toMatchObject({
    state: "resyncing",
    error: { code: "checksum" },
  });
  expect(book.getView().bids).toHaveLength(0);
  book.close();
});

const item = {
  symbol: "BTC/USD",
  timestamp: "2026-12-19T21:37:31.944366Z",
  bids: [],
  asks: [],
  checksum: 0,
};
function message(data: unknown = item, type = "snapshot") {
  return JSON.stringify({ channel: "book", type, data: [data] });
}

test("Kraken preserves raw tokens, counts only book messages and isolates connections", () => {
  const feed = kraken.connect("BTC/USD");
  expect(feed.url).toBe("wss://ws.kraken.com/v2");
  expect(feed.subscribe?.[0]).toContain('"depth":100');
  expect(feed.parse('{"method":"subscribe","success":true}')).toEqual([]);
  expect(feed.parse('{"channel":"status"}')).toEqual([]);
  const raw = message({ ...item, bids: [{ price: 10, qty: 1 }] }).replace(
    '"price":10,"qty":1',
    '"price":10.00,"qty":0.00000010',
  );
  expect(feed.parse(raw)).toEqual([
    {
      kind: "snapshot",
      seq: 1,
      ts: 1797716251944,
      bids: [["10.00", "0.00000010"]],
      asks: [],
      checksum: 0,
    },
  ]);
  expect(feed.parse('{"channel":"heartbeat"}')).toEqual([]);
  expect(read(feed, message(item, "update"))[0]?.seq).toBe(2);
  expect(read(kraken.connect("BTC/USD"), raw)[0]?.seq).toBe(1);
  expect(kraken.sequence(1, frame(2), true)).toBe("apply");
  expect(kraken.sequence(1, frame(3), false)).toBe("gap");
});

test("a Kraken book has as many levels as it has subscribed to, counted after each message", () => {
  for (const depth of [10, 25, 100, 500, 1000] as const) {
    const { book, start, send } = setup({
      adapter: kraken,
      symbol: "BTC/USD",
      adapterOptions: { depth },
    });
    expect(kraken.connect("BTC/USD", { depth }).subscribe).toEqual([
      JSON.stringify({
        method: "subscribe",
        params: { channel: "book", symbol: ["BTC/USD"], depth, snapshot: true },
      }),
    ]);
    start();
    const prices = Array.from({ length: depth }, (_, index) => depth - index);
    const update = (best: number[], bids: unknown[], type = "update") => {
      const checksum = krakenChecksum(
        best.slice(0, 10).map((price) => [String(price), "1"]),
        [],
      );
      send(message({ ...item, bids, checksum }, type));
    };
    const shown = () => book.getView({ levels: 2000 }).bids.map(({ price }) => Number(price));
    update(
      prices,
      prices.map((price) => ({ price, qty: 1 })),
      "snapshot",
    );
    // This price comes and goes within one message, so nothing drops out at the end.
    const change = (qty: number) => ({ price: depth + 1, qty });
    update(prices, [change(1), change(0)]);
    expect(shown()).toEqual(prices);
    // Now one does, and Kraken does not say so.
    const longer = [depth + 1, ...prices];
    update(longer, [change(1)]);
    expect(shown()).toEqual(longer.slice(0, depth));
    expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, checksum: "verified" });
    book.close();
  }
});

test("Kraken rejects malformed data before advancing its local counter", () => {
  // @ts-expect-error Kraken requires a slash-separated pair
  expect(() => kraken.connect("BTCUSD")).toThrow(BookError);
  // @ts-expect-error unsupported depth
  expect(() => kraken.connect("BTC/USD", { depth: 50 })).toThrow(BookError);
  const feed = kraken.connect("BTC/USD");
  expect(() => feed.parse('{"success":false,"error":"unknown pair"}')).toThrow("unknown pair");
  for (const text of [
    "{",
    "[]",
    '{"channel":"book","type":"snapshot","data":[]}',
    message(item, "delta"),
    message().replace('"book"', '"ticker"'),
    message({ ...item, symbol: "ETH/USD" }),
    message({ ...item, asks: null }),
    ...["", "2026", "2026-13-19T21:37:31Z", 123].map((timestamp) =>
      message({ ...item, timestamp }),
    ),
    ...[-1, 2 ** 32, 0.1, "0", null].map((checksum) => message({ ...item, checksum })),
    ...[
      { price: 0, qty: 2 },
      { price: 1, qty: -1 },
      { price: "1", qty: 2 },
      { price: 1, qty: 1e-9 },
      { price: 1 },
      null,
    ].map((row) => message({ ...item, asks: [row] })),
  ])
    expect(() => feed.parse(text)).toThrow(BookError);
  expect(read(feed, message())[0]?.seq).toBe(1);
});

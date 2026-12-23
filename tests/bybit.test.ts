import { expect, test } from "bun:test";
import { BookError, createOrderBook } from "depthbook";
import { bybit } from "depthbook/bybit";
import { createReplay } from "depthbook/testing";
import { clock, frame, read } from "./helper.js";

for (const [asset, seq, bid, ask] of [
  ["BTC", 56026423, "47191.8", "47191.9"],
  ["ETH", 55116163, "1558.15", "1558.16"],
] as const) {
  test(`recorded bybit-${asset} converges on the update ID, not the cross sequence`, async () => {
    const { messages } = (await Bun.file(
      `${import.meta.dir}/fixtures/bybit-${asset}.json`,
    ).json()) as { messages: unknown[] };
    const replay = createReplay();
    const book = createOrderBook({
      adapter: bybit,
      symbol: `${asset}USDT`,
      transport: replay.transport,
      scheduler: clock().scheduler,
    });
    book.start();
    replay.open();
    messages.forEach(replay.send);
    expect(book.getSnapshot()).toMatchObject({
      status: { state: "live" },
      updates: 5,
      seq,
      checksum: "unavailable",
    });
    const { bids, asks } = book.getView({ levels: 100 });
    expect(bids).toHaveLength(50);
    expect(asks).toHaveLength(50);
    expect(bids[0]?.price).toBe(bid);
    expect(asks[0]?.price).toBe(ask);
    book.close();
  });
}

test("a level too many gives a lost Bybit message away", async () => {
  const { messages } = (await Bun.file(`${import.meta.dir}/fixtures/bybit-BTC.json`).json()) as {
    messages: unknown[];
  };
  function replayed(lost?: number) {
    const replay = createReplay();
    const book = createOrderBook({
      adapter: bybit,
      symbol: "BTCUSDT",
      transport: replay.transport,
      scheduler: clock().scheduler,
    });
    book.start();
    replay.open();
    messages.filter((_, index) => index !== lost).forEach(replay.send);
    const { status } = book.getSnapshot();
    const view = book.getView({ levels: 50 });
    book.close();
    return "error" in status ? status.error.message : view;
  }
  const missing = "Bybit BTCUSDT: Update missing: 51 levels in a feed of 50";
  // Nothing comes after the last one that could show the loss.
  for (const lost of [2, 3]) expect(replayed(lost)).toBe(missing);
  expect(replayed()).toMatchObject({ bids: { length: 50 } });
});

const data = { s: "BTCUSDT", u: 10, seq: 9981, b: [["10.00", "2.100"]], a: [["11", "1"]] } as const;
function message(type = "snapshot", fields: object = {}, depth = 50) {
  return {
    topic: `orderbook.${depth}.BTCUSDT`,
    type,
    ts: 1000,
    cts: 999,
    data: { ...data, ...fields },
  };
}
function session(depth: 1 | 50 = 50) {
  const replay = createReplay();
  const book = createOrderBook({
    adapter: bybit,
    symbol: "BTCUSDT",
    adapterOptions: { depth },
    scheduler: clock().scheduler,
    transport: replay.transport,
  });
  book.start();
  replay.open();
  replay.send(message("snapshot", {}, depth));
  return { book, send: replay.send };
}

test("Bybit subscribes to public spot, skips control messages and parses decimal text", () => {
  const feed = bybit.connect("BTCUSDT");
  expect(feed.url).toBe("wss://stream.bybit.com/v5/public/spot");
  expect(feed.ping).toBe('{"op":"ping"}');
  expect(feed.parse('{"op":"subscribe","success":true}')).toEqual([]);
  expect(feed.parse('{"op":"ping","ret_msg":"pong","success":true}')).toEqual([]);
  for (const depth of [1, 50, 200, 1000] as const)
    expect(bybit.connect("BTCUSDT", { depth }).subscribe).toEqual([
      `{"op":"subscribe","args":["orderbook.${depth}.BTCUSDT"]}`,
    ]);
  expect(feed.parse(JSON.stringify(message()))).toEqual([
    { kind: "snapshot", seq: 10, ts: 1000, bids: data.b, asks: data.a },
  ]);
  const delta = message("delta", { u: "12", seq: "10000", b: [], a: [["11", "0"]] });
  expect(feed.parse(JSON.stringify({ ...delta, ts: "1001" }))).toEqual([
    { kind: "delta", seq: 12, ts: 1001, bids: [], asks: [["11", "0"]] },
  ]);
});

test("Bybit accepts forward jumps, drops duplicate IDs and fails closed on regression", () => {
  expect(bybit.sequence(10, frame(11), true)).toBe("apply");
  expect(bybit.sequence(10, frame(15), false)).toBe("apply");
  expect(bybit.sequence(10, frame(10), false)).toBe("drop");
  expect(bybit.sequence(10, frame(9), false)).toBe("gap");
  const { book, send } = session();
  send(
    message("delta", {
      u: 15,
      seq: 11200,
      b: [
        ["10", "0"],
        ["9", "2"],
      ],
      a: [],
    }),
  );
  send(message("delta", { u: 15, seq: 11200 }));
  expect(book.getSnapshot()).toMatchObject({ seq: 15, updates: 2 });
  expect(book.getView().bids.map((row) => row.price)).toEqual(["9"]);
  send(message("delta", { u: 14 }));
  expect(book.getSnapshot().status).toMatchObject({ state: "resyncing", error: { code: "gap" } });
  expect(book.getView().bids).toHaveLength(0);
  book.close();
});

test("Bybit restart and subsequent snapshots replace both sides without reconnecting", () => {
  const { book, send } = session();
  send(
    message("delta", {
      u: 11,
      seq: 9999,
      b: [["9", "2"]],
      a: [
        ["11", "0"],
        ["12", "3"],
      ],
    }),
  );
  send(message("snapshot", { u: 1, seq: 1, b: [["7", "4"]], a: [["8", "1"]] }));
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 1, updates: 3 });
  expect(book.getView().bids.map((row) => row.price)).toEqual(["7"]);
  expect(book.getView().asks.map((row) => row.price)).toEqual(["8"]);
  send(message("delta", { u: 2, seq: 4, b: [["7", "0"]], a: [] }));
  expect(book.getView().bids).toHaveLength(0);
  send(message("snapshot"));
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 10, updates: 5 });
  expect(book.getView().asks.map((row) => row.price)).toEqual(["11"]);
  book.close();
});

test("Bybit level 1 repeats and replaces snapshots even at the same update ID", () => {
  const { book, send } = session(1);
  send(message("snapshot", {}, 1));
  send(message("snapshot", { u: 12, seq: 10014, b: [["6", "1"]], a: [["7", "1"]] }, 1));
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, updates: 3 });
  expect(book.getView().bids.map((row) => row.price)).toEqual(["6"]);
  expect(book.getView().asks.map((row) => row.price)).toEqual(["7"]);
  // This topic has no changes, so one that comes anyway cannot be trusted.
  send(message("delta", { u: 13 }, 1));
  expect(book.getSnapshot().status).toMatchObject({ error: { code: "invalid" } });
  book.close();
});

test("Bybit rejects malformed IDs, timestamps, levels and routes before changing state", () => {
  // @ts-expect-error invalid symbol
  expect(() => bybit.connect("btcusdt")).toThrow(BookError);
  // @ts-expect-error unsupported depth
  expect(() => bybit.connect("BTCUSDT", { depth: 500 })).toThrow(BookError);
  const feed = bybit.connect("BTCUSDT");
  expect(() => feed.parse('{"op":"subscribe","success":false,"ret_msg":"invalid topic"}')).toThrow(
    "invalid topic",
  );
  for (const value of ["", " ", "-1", "+1", "1.0", "1e3", "0x10", -1, 1.5, 2 ** 53, null, true]) {
    for (const payload of [message("snapshot", { u: value }), { ...message(), ts: value }])
      expect(() => feed.parse(JSON.stringify(payload))).toThrow(BookError);
  }
  for (const payload of [
    [],
    message("update"),
    message("snapshot", {}, 200),
    message("snapshot", { s: "ETHUSDT" }),
    message("snapshot", { u: 0 }),
    message("delta", { u: 1 }),
    message("snapshot", { b: null }),
    ...[[1, "2"], ["1"], null].map((row) => message("snapshot", { a: [row] })),
  ])
    expect(() => feed.parse(JSON.stringify(payload))).toThrow(BookError);
  // The book reads the numbers.
  for (const row of [
    ["", "1"],
    ["0", "2"],
    ["1", "-1"],
    ["1", "1e2"],
  ]) {
    const { book, send } = session();
    send(message("delta", { u: 11, b: [], a: [row] }));
    expect(book.getSnapshot().status).toMatchObject({ error: { code: "invalid" } });
    expect(book.getView().bids).toEqual([]);
    book.close();
  }
  expect(read(feed, JSON.stringify(message()))[0]?.kind).toBe("snapshot");
});

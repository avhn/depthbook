import { expect, test } from "bun:test";
import { createOrderBook } from "depthbook";
import { binance } from "depthbook/binance";
import { createReplay } from "depthbook/testing";
import { adapter, clock, frame, setup } from "./helper.js";

test("unbridged REST prices stay private even to synchronous replay observers", async () => {
  const replay = createReplay({ lastUpdateId: 11, bids: [["10", "1"]], asks: [] });
  const book = createOrderBook({
    adapter: binance,
    symbol: "BTCUSDT",
    transport: replay.transport,
    scheduler: clock().scheduler,
  });
  const observations: number[] = [];
  book.on("status", () => observations.push(book.getView().bids.length));
  book.start();
  replay.open();
  await Promise.resolve();
  expect(book.getView().bids.length).toBe(0);
  replay.send({ e: "depthUpdate", s: "BTCUSDT", E: 1, U: 11, u: 12, b: [], a: [] });
  expect(observations).toEqual([0, 0, 0, 0, 1]);
});

test("a stalled REST request cannot grow the queue without bound", () => {
  const replay = createReplay();
  const book = createOrderBook({
    adapter: binance,
    symbol: "BTCUSDT",
    scheduler: clock().scheduler,
    transport: { ...replay.transport, fetch: () => new Promise(() => {}) },
  });
  book.start();
  replay.open();
  for (let i = 1; i <= 4097; i++)
    replay.send({ e: "depthUpdate", s: "BTCUSDT", E: 1, U: i, u: i, b: [], a: [] });
  expect(book.getSnapshot().status).toMatchObject({
    state: "resyncing",
    error: { code: "gap", message: "Binance BTCUSDT: Too many updates before the snapshot" },
  });
});

test("a feed with a snapshot request may not send snapshots over the socket as well", () => {
  const { book, start, send } = setup({
    adapter: {
      ...adapter,
      connect: () => ({
        ...adapter.connect("X"),
        snapshot: { url: "test", parse: () => frame(1) },
      }),
    },
  });
  start();
  send(frame(1));
  expect(book.getSnapshot().status).toMatchObject({
    error: {
      code: "gap",
      message: "test X: Expected the snapshot from its request, not the socket",
    },
  });
  book.close();
});

test("invalid IDs and replacement snapshots fail closed", () => {
  for (const payload of [
    frame(1),
    frame(2, { seq: -1 }),
    frame(2, { seq: Number.MAX_SAFE_INTEGER + 1 }),
  ]) {
    const { book, start, send } = setup();
    start();
    send(frame(1));
    send(payload);
    expect(book.getSnapshot().status.state).toBe("resyncing");
    expect(book.getView().asks).toHaveLength(0);
  }
});
test("successive grouped buckets do not inherit the previous quantity scale", () => {
  const { book, start, send } = setup();
  start();
  send(
    frame(1, {
      bids: [
        ["3.2", "1.000"],
        ["2.9", "1"],
        ["2.7", "1.2"],
        ["1.1", "1"],
      ],
    }),
  );
  expect(book.getView({ grouping: "1" }).bids.map((row) => row.size)).toEqual([
    "1.000",
    "2.2",
    "1",
  ]);
});

import { expect, test } from "bun:test";
import { createOrderBook, type SyncStatus, type Socket } from "depthbook";
import { binance } from "depthbook/binance";
import { createDemoMarket, createReplay } from "depthbook/testing";
import { adapter, clock, frame, setup } from "./helper.js";

function bridge(id: number) {
  const replay = createReplay({ snapshot: { lastUpdateId: id, bids: [["20", "1"]], asks: [] } });
  const time = clock();
  const book = createOrderBook({
    adapter: binance,
    symbol: "BTCUSDT",
    scheduler: time.scheduler,
    transport: replay.transport,
  });
  const states: string[] = [];
  book.on("status", (s) => states.push(s.state));
  book.start();
  replay.open();
  function diff(U: number, u: number) {
    replay.send({ e: "depthUpdate", s: "BTCUSDT", E: 1, U, u, b: [["20", String(u)]], a: [] });
  }
  return { book, states, diff, ...time };
}
test("buffers, drops covered events, bridges an overlapping range and enforces strict continuation", async () => {
  const { book, states, diff } = bridge(10);
  diff(8, 10);
  diff(9, 13);
  diff(14, 16);
  expect(book.getSnapshot().seq).toBeNull();
  await Promise.resolve();
  expect(states).toEqual(["connecting", "live"]);
  expect(book.getView().bids[0]?.size).toBe("16");
  expect(book.getSnapshot().updates).toBe(3);
  diff(16, 17);
  expect(book.getSnapshot().status).toMatchObject({ state: "resyncing", error: { code: "gap" } });
  expect(book.getSnapshot().seq).toBeNull();
});
test("does not declare live if REST is ahead, and times out despite obsolete frames", async () => {
  const { book, diff, advance } = bridge(20);
  diff(4, 5);
  await Promise.resolve();
  expect(book.getSnapshot()).toMatchObject({
    status: { state: "connecting" },
    seq: null,
    ts: null,
  });
  advance(29000);
  diff(10, 20);
  advance(1000);
  expect(book.getSnapshot().status).toMatchObject({ state: "resyncing", error: { code: "stale" } });
  const later = bridge(10);
  await Promise.resolve();
  later.diff(11, 13);
  expect(later.book.getSnapshot().status.state).toBe("live");
});
test("stale REST snapshot or gap during replay never produces a live event", async () => {
  for (const id of [5, 10]) {
    const { book, states, diff } = bridge(id);
    diff(11, 12);
    diff(14, 17);
    await Promise.resolve();
    expect(states).not.toContain("live");
    expect(book.getSnapshot().status.state).toBe("resyncing");
  }
});
test("coalesces updates without delaying state, listeners can unsubscribe or fail safely", () => {
  const { book, start, send, advance } = setup({ intervalMs: 8 });
  const errors: string[] = [];
  let renders = 0;
  book.on("error", (e) => errors.push(e.code));
  book.on("error", () => {
    throw new Error("secondary");
  });
  const failing = book.on("update", () => {
    throw new Error("first");
  });
  const render = () => {
    renders++;
  };
  const stop = book.subscribe(render);
  const initial = book.getSnapshot();
  expect(initial).toBe(book.getSnapshot());
  start();
  send(frame(1));
  const snapshot = book.getSnapshot();
  send(frame(2));
  send(frame(3));
  expect(book.getSnapshot()).not.toBe(snapshot);
  expect(book.getSnapshot().seq).toBe(3);
  advance(7);
  expect(renders).toBe(0);
  advance(1);
  expect(renders).toBe(1);
  expect(errors).toEqual(["listener"]);
  failing();
  book.off("update", render);
  stop();
  send(frame(4));
  advance(16);
  expect(renders).toBe(1);
});
test("a new status comes with the next frame, however long the interval is", () => {
  const { book, start, send, advance } = setup({ intervalMs: 1000 });
  start();
  send(frame(1));
  advance(16);
  const heard: string[] = [];
  book.subscribe(() => {
    heard.push(`${book.getSnapshot().status.state} ${book.getView().bids.length}`);
  });
  send(frame(2));
  advance(500);
  expect(heard).toEqual([]);
  // The gap takes the prices away, so nobody should wait for the rest of the second.
  send(frame(9));
  advance(16);
  expect(heard).toEqual(["resyncing 0"]);
});
test("prices after a new status wait for a whole interval", () => {
  const { book, start, send, advance } = setup({ intervalMs: 1000 });
  let updates = 0;
  book.subscribe(() => {
    updates++;
  });
  start();
  send(frame(1));
  advance(16);
  expect(updates).toBe(1);
  advance(484);
  send(frame(2));
  advance(999);
  expect(updates).toBe(1);
  advance(1);
  expect(updates).toBe(2);
});
test("the interval still counts while a hidden tab has no frames", () => {
  const { scheduler, advance } = clock();
  const { book, start, send } = setup({
    intervalMs: 1000,
    scheduler: { ...scheduler, frame() {} },
  });
  let updates = 0;
  book.subscribe(() => {
    updates++;
  });
  start();
  send(frame(1));
  advance(1000);
  expect(updates).toBe(1);
  send(frame(2));
  advance(999);
  expect(updates).toBe(1);
  advance(1);
  expect(updates).toBe(2);
});
test("a frame that comes after the interval does not hurry the next prices", () => {
  const { scheduler, advance } = clock();
  const frames: (() => void)[] = [];
  const { book, start, send } = setup({
    intervalMs: 1000,
    scheduler: { ...scheduler, frame: (run) => frames.push(run) },
  });
  let updates = 0;
  book.subscribe(() => {
    updates++;
  });
  start();
  send(frame(1));
  // The tab was hidden for a while, so its frame is late.
  advance(1000);
  expect(updates).toBe(1);
  send(frame(2));
  for (const run of frames.splice(0)) run();
  expect(updates).toBe(1);
  // A status in the same interval still gets a frame of its own.
  send(frame(9));
  for (const run of frames.splice(0)) run();
  expect(updates).toBe(2);
  advance(999);
  expect(updates).toBe(2);
});
test("canceling twice leaves a listener alone that was added again", () => {
  const { book, start } = setup();
  let calls = 0;
  const count = () => {
    calls++;
  };
  const cancel = book.on("status", count);
  cancel();
  book.on("status", count);
  cancel();
  start();
  expect(calls).toBeGreaterThan(0);
});
test("staleness, exponential retry, reset after recovery and explicit close", () => {
  const { book, start, send, open, disconnect, advance, tasks } = setup({ staleMs: 100 });
  const states: SyncStatus[] = [];
  book.on("status", (s) => states.push(s));
  start();
  book.start();
  advance(100);
  const failure = book.getSnapshot().status;
  expect(failure).toMatchObject({
    state: "resyncing",
    error: { code: "stale" },
    attempt: 1,
    delayMs: 250,
  });
  // For whoever looks at the book, nothing changes until it is live or fails again.
  advance(250);
  open();
  expect(book.getSnapshot().status).toBe(failure);
  expect(states.map(({ state }) => state)).toEqual(["connecting", "resyncing"]);
  disconnect();
  expect(book.getSnapshot().status).toMatchObject({
    error: { code: "transport" },
    attempt: 2,
    delayMs: 500,
  });
  advance(500);
  open();
  send(frame(1));
  disconnect();
  expect(book.getSnapshot().status).toMatchObject({ attempt: 1, delayMs: 250 });
  book.close();
  book.close();
  expect(states.filter(({ state }) => state === "closed")).toHaveLength(1);
  advance(5000);
  expect(tasks.size).toBe(0);
  expect(book.getSnapshot().status.state).toBe("closed");
  start();
  disconnect();
  expect(book.getSnapshot().status).toMatchObject({ attempt: 1, delayMs: 250 });
  advance(250);
  open();
  send(frame(1));
  expect(book.getSnapshot().status.state).toBe("live");
});
test("a frame that runs at once delivers every single change", () => {
  const { scheduler } = clock();
  const { book, start, send } = setup({ scheduler: { ...scheduler, frame: (run) => run() } });
  const seen: unknown[] = [];
  book.on("update", ({ seq }) => seen.push([seq, book.getView().bids[0]?.size]));
  start();
  send(frame(1));
  send(frame(2));
  send(frame(3));
  expect(seen.slice(-3)).toEqual([
    [1, "1"],
    [2, "2"],
    [3, "3"],
  ]);
  book.close();
  expect(seen.at(-1)).toEqual([null, undefined]);
});
test("late socket callbacks and aborted REST completions cannot write into a new connection", async () => {
  const time = clock();
  const sockets: Socket[] = [];
  const signals: AbortSignal[] = [];
  const book = createOrderBook({
    adapter: binance,
    symbol: "BTCUSDT",
    scheduler: time.scheduler,
    transport: {
      socket: () => {
        const socket: Socket = {
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null,
          send() {},
          close() {},
        };
        sockets.push(socket);
        return socket;
      },
      fetch: (_, signal) => {
        signals.push(signal);
        return Promise.resolve({ lastUpdateId: 1, bids: [], asks: [] });
      },
    },
  });
  book.start();
  const old = sockets[0]!;
  old.onopen?.();
  book.close();
  book.start();
  old.onerror?.();
  old.onmessage?.({ data: "bad" });
  await Promise.resolve();
  expect(signals[0]?.aborted).toBe(true);
  expect(book.getSnapshot().status.state).toBe("connecting");
  expect(book.getSnapshot().seq).toBeNull();
  sockets[1]?.onerror?.();
  expect(book.getSnapshot().status.state).toBe("resyncing");
});
test("factory failures respect close from error listener and status callbacks", async () => {
  const { book, advance, tasks } = setup({
    transport: {
      socket() {
        throw new Error("offline");
      },
    },
  });
  book.on("error", () => book.close());
  book.start();
  await Promise.resolve();
  advance(2000);
  expect(tasks.size).toBe(0);
  expect(book.getSnapshot().status.state).toBe("closed");
  let requests = 0;
  const other = setup({
    adapter: {
      ...adapter,
      connect(symbol) {
        requests++;
        return adapter.connect(symbol);
      },
    },
  });
  other.book.on("status", (s) => {
    if (s.state === "connecting") other.book.close();
  });
  other.start();
  expect(other.book.getSnapshot().status.state).toBe("closed");
  expect(requests).toBe(0);
});
test("offline mock enters live and exercises the actual gap path", async () => {
  const feed = createDemoMarket({ random: () => 0.5 });
  feed.setRate(100);
  feed.setVolatility(3);
  const book = createOrderBook(feed.options);
  book.start();
  await Promise.resolve();
  expect(book.getSnapshot().status.state).toBe("live");
  expect(book.getView().spread).toBe(2);
  const gap = new Promise<void>((resolve) => {
    book.on("status", ({ state }) => {
      if (state === "resyncing") resolve();
    });
  });
  feed.dropUpdate();
  await gap;
  expect(book.getSnapshot().status).toMatchObject({ error: { code: "gap" } });
  book.close();
});

import { expect, test } from "bun:test";
import { createOrderBook, type Socket, type SyncStatus } from "depthbook";
import { okx } from "depthbook/okx";
import { binance } from "depthbook/binance";
import { coinbase } from "depthbook/coinbase";
import { bybit } from "depthbook/bybit";
import { adapter, clock, frame, read, setup } from "./helper.js";

function envelope(ts: unknown, initial = true) {
  return JSON.stringify({
    arg: { channel: "books", instId: "BTC-USDT" },
    action: initial ? "snapshot" : "update",
    data: [
      {
        ts,
        bids: [["10", initial ? "2" : "99"]],
        asks: [],
        seqId: initial ? 1 : 2,
        prevSeqId: initial ? -1 : 1,
        checksum: initial ? 0 : 123,
      },
    ],
  });
}
function socket(): Socket {
  return { onopen: null, onclose: null, onerror: null, onmessage: null, send() {}, close() {} };
}
test("a synchronous Bybit subscription snapshot stays live without another frame", () => {
  const ws = socket(),
    time = clock(),
    states: string[] = [];
  ws.send = () =>
    ws.onmessage?.({
      data: JSON.stringify({
        topic: "orderbook.50.BTCUSDT",
        type: "snapshot",
        ts: 1000,
        data: { s: "BTCUSDT", u: 1, seq: 20, b: [["10", "2"]], a: [["11", "3"]] },
      }),
    });
  const book = createOrderBook({
    adapter: bybit,
    symbol: "BTCUSDT",
    transport: { socket: () => ws },
    scheduler: time.scheduler,
  });
  book.on("status", (status) => states.push(status.state));
  book.start();
  ws.onopen?.();
  time.advance(16);
  expect(states).toEqual(["connecting", "live"]);
  expect(book.getSnapshot()).toMatchObject({ seq: 1, updates: 1, status: { state: "live" } });
  expect(book.getView().bids[0]?.size).toBe("2");
  book.close();
  time.advance(16);
  expect(time.tasks.size).toBe(0);
});
for (const stage of ["adapter", "socket"])
  test(`closing during ${stage} creation leaves no orphan socket or timer`, () => {
    const ws = socket();
    let created = 0,
      closed = 0;
    ws.close = () => {
      closed++;
    };
    const { book, advance, tasks } = setup({
      adapter: {
        ...adapter,
        connect: (symbol) => {
          if (stage === "adapter") book.close();
          return adapter.connect(symbol);
        },
      },
      transport: {
        socket: () => {
          created++;
          if (stage === "socket") book.close();
          return ws;
        },
      },
    });
    book.start();
    advance(16);
    expect(book.getSnapshot().status.state).toBe("closed");
    expect(created).toBe(stage === "adapter" ? 0 : 1);
    expect(closed).toBe(created);
    expect([ws.onopen, ws.onmessage, ws.onerror, ws.onclose]).toEqual([null, null, null, null]);
    expect(tasks.size).toBe(0);
  });
test("checksum code sees no price that is not verified, and a closing socket sees none at all", () => {
  const ws = socket(),
    observed: unknown[] = [];
  const book = createOrderBook({
    adapter: {
      ...okx,
      checksum: (bids, asks) => {
        observed.push(["verify", book.getSnapshot().status.state, book.getView().bids[0]?.size]);
        return okx.checksum!(bids, asks);
      },
    },
    symbol: "BTC-USDT",
    transport: { socket: () => ws },
    scheduler: clock().scheduler,
  });
  ws.close = () =>
    observed.push([
      "close",
      book.getSnapshot().status.state,
      book.getSnapshot().seq,
      book.getView().bids.length,
    ]);
  book.start();
  ws.onopen?.();
  ws.onmessage?.({ data: envelope("100") });
  ws.onmessage?.({ data: envelope("101", false) });
  expect(observed).toEqual([
    ["verify", "live", undefined],
    ["close", "resyncing", null, 0],
  ]);
  expect(book.getSnapshot().status).toMatchObject({
    state: "resyncing",
    error: { code: "checksum" },
  });
});
test("throwing cancellation reports an error without restoring live data", () => {
  const ws = socket();
  ws.close = () => {
    throw new Error("close failed");
  };
  const { book } = setup({ transport: { socket: () => ws } });
  const errors: string[] = [];
  book.on("error", (error) =>
    errors.push(`${error.code}:${book.getSnapshot().status.state}:${book.getView().bids.length}`),
  );
  book.start();
  ws.onopen?.();
  ws.onmessage?.({ data: JSON.stringify(frame(1)) });
  book.close();
  expect(errors).toEqual(["transport:closed:0"]);
});

test("an error that closes the book when it is read does not bring the book back", async () => {
  const { book, tasks, advance } = setup({
    adapter: {
      ...adapter,
      connect() {
        throw Object.defineProperty(new Error(), "message", {
          get() {
            book.close();
            return "Offline";
          },
        });
      },
    },
  });
  book.start();
  await Promise.resolve();
  advance(16);
  expect(book.getSnapshot().status.state).toBe("closed");
  expect(tasks.size).toBe(0);
});

test("reading the error of a connection that is gone does not touch the next one", async () => {
  let attempts = 0;
  const { book } = setup({
    adapter: {
      ...adapter,
      connect(symbol) {
        if (attempts++) return adapter.connect(symbol);
        // oxlint-disable-next-line no-throw-literal
        throw { toString: () => (book.close(), "Offline") };
      },
    },
  });
  book.start();
  book.close();
  book.start();
  await Promise.resolve();
  expect(attempts).toBe(2);
  expect(book.getSnapshot().status.state).toBe("connecting");
});

test("a scheduler that closes the book while it cancels causes one update", () => {
  const time = clock();
  const { book, send, open } = setup({
    intervalMs: 100,
    scheduler: {
      ...time.scheduler,
      after(ms, run) {
        const cancel = time.scheduler.after(ms, run);
        return () => {
          cancel();
          if (ms === 100) book.close();
        };
      },
    },
  });
  const heard: string[] = [];
  book.subscribe(() => {
    heard.push(book.getSnapshot().status.state);
  });
  book.start();
  open();
  send(frame(1));
  time.advance(1000);
  expect(heard).toEqual(["closed"]);
});

test("a frame that passes while the socket closes is not followed by a second update", () => {
  const time = clock();
  const book = createOrderBook({
    adapter,
    symbol: "X",
    transport: { socket: () => ({ ...socket(), close: () => time.advance(16) }) },
    scheduler: time.scheduler,
  });
  const heard: string[] = [];
  book.subscribe(() => {
    heard.push(book.getSnapshot().status.state);
  });
  book.start();
  book.close();
  time.advance(1000);
  expect(heard).toEqual(["closed"]);
});

test("a nested close supersedes resyncing for remaining listeners", () => {
  const { book, start, send } = setup();
  const received: SyncStatus["state"][] = [];
  const mismatches: SyncStatus[] = [];
  book.on("status", (s) => {
    if (s.state === "resyncing") book.close();
  });
  book.on("status", (s) => {
    received.push(s.state);
    if (book.getSnapshot().status !== s) mismatches.push(s);
  });
  start();
  send(frame(1));
  send(frame(3));
  expect(mismatches).toEqual([]);
  expect(received).toEqual(["connecting", "live", "closed"]);
});
test("a listener never gets an update from before another one closed the book", () => {
  const { scheduler } = clock();
  for (const isImmediate of [false, true]) {
    const { book, start, send, advance } = setup(
      isImmediate ? { scheduler: { ...scheduler, frame: (run) => run() } } : {},
    );
    const seen: [version: number, state: string][] = [];
    book.on("update", ({ status }) => {
      if (status.state === "live") book.close();
    });
    book.on("update", ({ version, status }) => seen.push([version, status.state]));
    start();
    send(frame(1));
    advance(32);
    expect(seen.at(-1)).toEqual([book.getSnapshot().version, "closed"]);
    expect(seen.map(([, state]) => state)).not.toContain("live");
    expect(new Set(seen.map(([version]) => version)).size).toBe(seen.length);
  }
});

test("a new status does not wait for the interval if one listener keeps it from the next", () => {
  const { book, start, send, advance } = setup({ intervalMs: 1000 });
  const heard: string[] = [];
  book.subscribe(() => {
    if (book.getSnapshot().status.state === "live") book.close();
  });
  book.subscribe(() => heard.push(book.getSnapshot().status.state));
  start();
  send(frame(1));
  advance(16);
  expect(heard).toEqual([]);
  advance(16);
  expect(heard).toEqual(["closed"]);
});

test("a message that one listener brings forward does not keep the last one from the next", () => {
  const { book, start, send, advance } = setup({ intervalMs: 1000 });
  const heard: (number | null)[] = [];
  book.subscribe(() => {
    if (book.getSnapshot().seq === 1) send(frame(2));
  });
  book.subscribe(() => heard.push(book.getSnapshot().seq));
  start();
  send(frame(1));
  advance(16);
  expect(heard).toEqual([1]);
  advance(1000);
  expect(heard).toEqual([1, 2]);
});

test("prices that change inside a listener wait for the interval", () => {
  const { book, start, send, advance, now } = setup({ intervalMs: 1000 });
  const heard: number[] = [];
  book.subscribe(() => {
    heard.push(now());
    if (heard.length === 1) send(frame(2));
  });
  start();
  send(frame(1));
  advance(500);
  expect(heard).toEqual([16]);
  advance(516);
  expect(heard).toEqual([16, 1016]);
});

test("a book that is closed while a message is read or a retry is planned stays closed", async () => {
  // The answer to a ping would make this book live, or keep it live.
  for (const live of [false, true]) {
    const reading = setup({
      adapter: {
        ...adapter,
        connect: () => ({
          url: "test",
          snapshot: { url: "rest", parse: () => frame(1) },
          parse(text) {
            if (text !== "bye") return adapter.connect("X").parse(text);
            reading.book.close();
            return [];
          },
        }),
      },
    });
    reading.start();
    await Promise.resolve();
    if (live) reading.send(frame(2));
    expect(reading.book.getSnapshot().status.state).toBe(live ? "live" : "connecting");
    reading.send("bye");
    reading.advance(16);
    expect(reading.book.getSnapshot().status.state).toBe("closed");
    expect(reading.tasks.size).toBe(0);
  }

  for (const step of ["random", "after"] as const) {
    const planning = setup();
    planning.start();
    planning.send(frame(1));
    const original = planning.scheduler[step] as (...values: unknown[]) => unknown;
    Object.assign(planning.scheduler, {
      [step](...values: unknown[]) {
        planning.book.close();
        return original(...values);
      },
    });
    planning.disconnect();
    planning.advance(16);
    expect(planning.tasks.size, step).toBe(0);
    expect(planning.book.getSnapshot().status.state, step).toBe("closed");
  }
});

for (const failOn of ["subscribe", "ping"])
  test(`synchronous error in ${failOn} cannot leave sends or heartbeats running`, () => {
    const ws = socket(),
      sent: string[] = [];
    ws.send = (text) => {
      sent.push(text);
      if (text === failOn) ws.onerror?.();
    };
    const { book, advance, tasks } = setup({
      adapter: {
        ...adapter,
        connect: () => ({
          ...adapter.connect("X"),
          subscribe: ["subscribe", "extra"],
          ping: "ping",
        }),
      },
      transport: { socket: () => ws },
    });
    book.start();
    ws.onopen?.();
    ws.onmessage?.({ data: JSON.stringify(frame(1)) });
    if (failOn === "ping") advance(15000);
    expect(book.getSnapshot().status.state).toBe("resyncing");
    book.close();
    advance(16);
    expect(sent).toEqual(failOn === "subscribe" ? ["subscribe"] : ["subscribe", "extra", "ping"]);
    expect(tasks.size).toBe(0);
  });
test("timestamps reject coercion across exchange wire formats", () => {
  const o = okx.connect("BTC-USDT"),
    b = binance.connect("BTCUSDT"),
    c = coinbase.connect("BTC-USD");
  for (const value of ["", " ", " 1", "1.0", "0x10", "1e3", "-1", "9007199254740992", null, 42]) {
    expect(() => o.parse(envelope(value))).toThrow();
    expect(() =>
      c.parse(JSON.stringify({ channel: "subscriptions", timestamp: value, sequence_num: 0 })),
    ).toThrow();
    if (value !== 42)
      expect(() =>
        b.parse(
          JSON.stringify({ e: "depthUpdate", s: "BTCUSDT", E: value, U: 1, u: 1, b: [], a: [] }),
        ),
      ).toThrow();
  }
  expect(() =>
    c.parse(JSON.stringify({ channel: "subscriptions", timestamp: "2026", sequence_num: 0 })),
  ).toThrow();
  expect(read(o, envelope("123"))[0]?.ts).toBe(123);
});

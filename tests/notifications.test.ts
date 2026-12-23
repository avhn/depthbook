import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { BookError, createOrderBook, type Frame, type OrderBookOptions } from "depthbook";
import { adapter, clock, frame, network } from "./helper.js";

const log = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => {
  log.mockClear();
});
afterAll(() => {
  log.mockRestore();
});

/** A market whose messages hold any number of frames, and a count of what it costs to follow. */
function market(options: Partial<OrderBookOptions> = {}) {
  const time = clock();
  const net = network();
  const planned = { frames: 0, timers: 0 };
  const book = createOrderBook({
    adapter: {
      ...adapter,
      connect: () => ({ url: "test", parse: (text) => [JSON.parse(text) as Frame].flat() }),
    },
    symbol: "X",
    scheduler: {
      ...time.scheduler,
      after(ms, run) {
        planned.timers++;
        return time.scheduler.after(ms, run);
      },
      frame(run) {
        planned.frames++;
        time.scheduler.frame(run);
      },
    },
    transport: net.transport,
    ...options,
  });
  function start() {
    book.start();
    net.open(0);
    net.send(0, frame(1));
  }
  return { ...time, ...net, book, start, planned };
}

/** Some test setups turn everything that is logged into an error of the test. */
function whileConsoleThrows(run: () => void) {
  log.mockImplementation(() => {
    throw new Error("Nothing may be logged");
  });
  try {
    expect(run).toThrow("Nothing may be logged");
  } finally {
    log.mockImplementation(() => {});
  }
}
const broken = () => {
  throw new TypeError("No such row");
};

test("all frames of a message arrive as one change", () => {
  const { book, start, send } = market();
  start();
  const { version } = book.getSnapshot();
  send(0, [frame(2), frame(3), frame(4)]);
  expect(book.getSnapshot()).toMatchObject({ version: version + 1, seq: 4, ts: 104, updates: 4 });
  expect(book.getView().bids[0]?.size).toBe("4");
});

test("nobody sees the good half of a message whose other half proves a loss", () => {
  const { scheduler } = clock();
  // These listeners run at once, without a frame in between.
  const { book, start, send } = market({ scheduler: { ...scheduler, frame: (run) => run() } });
  const seen: (string | undefined)[] = [];
  book.subscribe(() => seen.push(book.getView().bids[0]?.size));
  start();
  send(0, [frame(2), frame(9)]);
  expect(seen).toEqual([undefined, "1", undefined]);
  expect(book.getSnapshot()).toMatchObject({
    status: { state: "resyncing", error: { code: "gap" } },
    seq: null,
    ts: null,
    updates: 1,
  });
});

test("a snapshot and a gap in one message never look live", () => {
  const { book, open, send } = market();
  const states: string[] = [];
  book.on("status", ({ state }) => states.push(state));
  book.start();
  open(0);
  send(0, [frame(1), frame(3)]);
  expect(states).toEqual(["connecting", "resyncing"]);
});

test("a snapshot that was sent twice does not take the book back in time", () => {
  const old = { ...frame(5), kind: "snapshot" } as const;
  for (const [snapshot, code] of [
    [old, "gap"],
    // The market can have stood still, and an exchange can begin to count again.
    [{ ...old, seq: 6 }, undefined],
    [{ ...old, ts: 200 }, undefined],
    [{ ...old, seq: 1, ts: 200 }, undefined],
  ] as const) {
    const { book, start, send } = market();
    start();
    send(0, [old, frame(6)]);
    send(0, snapshot);
    const { status } = book.getSnapshot();
    expect("error" in status ? status.error.code : undefined).toBe(code);
  }
});

test("while a message is applied, a live book has no prices to show", () => {
  const seen: unknown[] = [];
  const { book, start, send } = market({
    adapter: {
      ...adapter,
      sequence(previous, { seq }) {
        seen.push([book.getSnapshot().status.state, book.getView().bids.length]);
        return seq === previous + 1 ? "apply" : "gap";
      },
    },
  });
  start();
  const { bids } = book.getView();
  expect(bids).toHaveLength(1);
  send(0, frame(2, { bids: [] }));
  expect(seen).toEqual([["live", 0]]);
  expect(book.getView().bids).toEqual(bids);
});

test("a book that is closed in the middle of a message keeps nothing of it", () => {
  const { book, start, send } = market({
    adapter: {
      ...adapter,
      connect: () => ({ url: "test", parse: (text) => [JSON.parse(text) as Frame].flat() }),
      sequence(_, { seq }) {
        if (seq === 3) book.close();
        return "apply";
      },
    },
  });
  start();
  send(0, [frame(2), frame(3)]);
  expect(book.getSnapshot()).toMatchObject({
    status: { state: "closed" },
    seq: null,
    ts: null,
    updates: 1,
  });
});

test("listeners never run in the middle of a message", () => {
  const { scheduler, advance } = clock();
  const { book, start, send } = market({
    scheduler,
    adapter: {
      ...adapter,
      sequence() {
        // Time that passes in here brings the next frame forward.
        advance(16);
        return "drop";
      },
    },
  });
  const seen: unknown[] = [];
  book.subscribe(() => seen.push([book.getSnapshot().status.state, book.getView().bids.length]));
  start();
  send(0, frame(2));
  expect(seen).toEqual([["live", 1]]);
});

test("a console that throws does not keep a book from its next attempt", () => {
  const { book, start, sockets, advance } = market();
  start();
  book.on("status", broken);
  whileConsoleThrows(() => sockets[0]!.onclose?.());
  expect(book.getSnapshot().status.state).toBe("resyncing");
  advance(1000);
  expect(sockets).toHaveLength(2);
});

test("a console that throws does not keep a book from its first attempt", () => {
  const { book, sockets, open, send } = market();
  book.on("status", broken);
  whileConsoleThrows(() => book.start());
  expect(sockets).toHaveLength(1);
  open(0);
  send(0, frame(1));
  expect(book.getSnapshot().status.state).toBe("live");
});

test("a console that throws does not keep a book from starting over", () => {
  const { book, start, sockets, open, send } = market();
  start();
  const stop = book.on("status", () => {
    stop();
    book.close();
    book.start();
  });
  book.on("error", broken);
  book.on("status", broken);
  whileConsoleThrows(() => send(0, frame(9)));
  expect(sockets).toHaveLength(2);
  open(1);
  send(1, frame(1));
  expect(book.getSnapshot().status.state).toBe("live");
});

test("a listener and a console that throw are no failure of the connection", () => {
  const { book, open, send, sockets } = market();
  book.start();
  open(0);
  book.on("status", broken);
  whileConsoleThrows(() => send(0, frame(1)));
  expect(book.getSnapshot().status.state).toBe("live");
  expect(sockets).toHaveLength(1);
});

test("a listener that another one has removed hears nothing any more", () => {
  const { book, start, send, advance } = market();
  start();
  const heard: string[] = [];
  book.subscribe(() => {
    heard.push("first");
    stop();
  });
  const stop = book.subscribe(() => heard.push("second"));
  send(0, frame(2));
  advance(16);
  expect(heard).toEqual(["first"]);
});

test("when the last listener leaves, nothing waits for the end of the interval", () => {
  // A hidden tab has timers but no frames.
  const { scheduler, tasks, advance } = clock();
  const { book, start, send } = market({
    scheduler: { ...scheduler, frame() {} },
    intervalMs: 60000,
  });
  const heard: number[] = [];
  start();
  const before = tasks.size;
  const stop = book.subscribe(() => heard.push(book.getSnapshot().seq!));
  const other = book.subscribe(() => {});
  send(0, frame(2));
  expect(tasks.size).toBe(before + 1);
  stop();
  expect(tasks.size).toBe(before + 1);
  other();
  expect(tasks.size).toBe(before);
  // Whoever comes next hears about the next change.
  book.subscribe(() => heard.push(book.getSnapshot().seq!));
  send(0, frame(3));
  advance(20000);
  send(0, frame(4));
  advance(20000);
  send(0, frame(5));
  advance(20000);
  expect(heard).toEqual([5]);
});

test("a message without frames does not prove that a requested snapshot is complete", async () => {
  const net = network(() => Promise.resolve({}));
  const { book } = market({
    adapter: {
      ...adapter,
      connect: () => ({
        url: "test",
        snapshot: { url: "rest", parse: () => frame(1) },
        parse: (text) => {
          if (text === "listed") return "confirmed";
          return text === "heartbeat" ? [] : [JSON.parse(text) as Frame];
        },
      }),
    },
    transport: net.transport,
  });
  book.start();
  net.open(0);
  // There is no snapshot yet that this could confirm.
  net.send(0, "listed");
  await Promise.resolve();
  net.send(0, "heartbeat");
  expect(book.getSnapshot().status.state).toBe("connecting");
  net.send(0, "listed");
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 1 });
  // The next update still has to follow the snapshot.
  net.send(0, frame(3));
  expect(book.getSnapshot().status).toMatchObject({ error: { code: "gap" } });
});

for (const intervalMs of [undefined, 1000])
  test(`a book that nobody listens to plans nothing for them (interval ${intervalMs})`, () => {
    const { book, start, send, advance, planned } = market({ intervalMs });
    start();
    const { timers } = planned;
    for (let seq = 2; seq < 50; seq++) send(0, frame(seq));
    expect(planned).toEqual({ frames: 0, timers });
    // Reading does not need a listener.
    expect(book.getView().bids[0]?.size).toBe("49");

    const heard: (number | null)[] = [];
    const stop = book.subscribe(() => heard.push(book.getSnapshot().seq));
    advance(1000);
    // What has happened before is no news.
    expect(heard).toEqual([]);
    send(0, frame(50));
    advance(1000);
    expect(heard).toEqual([50]);
    stop();
    const { frames } = planned;
    send(0, frame(51));
    expect(planned.frames).toBe(frames);
  });

test("a listener that throws does not fail in silence", () => {
  const { book, start, send, advance } = market();
  start();
  book.subscribe(broken);
  send(0, frame(2));
  advance(16);
  expect(log).toHaveBeenCalledTimes(1);
  const [error] = log.mock.calls[0] as [BookError];
  expect(error).toBeInstanceOf(BookError);
  expect(error).toMatchObject({
    code: "listener",
    message: 'test X: A listener for "update" threw: No such row',
  });
  // The original error knows the line.
  expect(error.cause).toBeInstanceOf(TypeError);
  expect(book.getSnapshot().status.state).toBe("live");

  // An app that listens decides for itself, unless that listener is broken as well.
  const errors: string[] = [];
  const stop = book.on("error", ({ code }) => errors.push(code));
  send(0, frame(3));
  advance(16);
  expect(errors).toEqual(["listener"]);
  expect(log).toHaveBeenCalledTimes(1);
  stop();
  book.on("error", broken);
  send(0, frame(4));
  advance(16);
  expect(log).toHaveBeenCalledTimes(2);
});

test("a failure keeps its reason until the book is back", () => {
  const { book, start, sockets, advance, open, send } = market();
  start();
  const states: string[] = [];
  book.on("status", ({ state }) => states.push(state));
  sockets[0]!.onclose?.({ code: 1006 });
  const { status } = book.getSnapshot();
  expect(status).toMatchObject({
    state: "resyncing",
    attempt: 1,
    delayMs: 250,
    error: { code: "transport", message: "test X: Connection closed (1006)" },
  });
  advance(250);
  open(1);
  expect(book.getSnapshot().status).toBe(status);
  send(1, frame(1));
  expect(states).toEqual(["resyncing", "live"]);
});

for (const [url, target] of [
  ["wss://feed.example.com/v1/key?key=1", " to feed.example.com"],
  ["wss://name:key@feed.example.com:8443/", " to feed.example.com:8443"],
  ["wss://feed.example.com?key=1@x", " to feed.example.com"],
  ["wss://[::1]:8080/key", " to [::1]:8080"],
  ["demo:", ""],
  ["", ""],
] as const)
  test(`an error keeps all but the host of "${url}" to itself`, () => {
    const { book, sockets } = market({
      adapter: { ...adapter, connect: () => ({ url, parse: () => [] }) },
    });
    book.start();
    sockets[0]!.onerror?.();
    expect(book.getSnapshot().status).toMatchObject({
      error: { message: `test X: Connection${target} failed` },
    });
  });

test("an error survives JSON with everything a log needs", () => {
  const { book, start, sockets } = market();
  start();
  sockets[0]!.onclose?.({ code: 1006 });
  expect(JSON.parse(JSON.stringify(book.getSnapshot().status))).toEqual({
    state: "resyncing",
    attempt: 1,
    delayMs: 250,
    delay: 250,
    error: {
      name: "BookError",
      code: "transport",
      message: "test X: Connection closed (1006)",
      retryAfterMs: 0,
    },
  });
  // An app can add what it knows.
  const error = Object.assign(new BookError("gap", "Lost"), { requestId: 7 });
  expect(JSON.parse(JSON.stringify(error))).toMatchObject({ message: "Lost", requestId: 7 });
});

import { afterEach, expect, spyOn, test } from "bun:test";
import { BookError, createOrderBook, type Feed, type OrderBookOptions } from "depthbook";
import { binance } from "depthbook/binance";
import { adapter, clock, frame, network } from "./helper.js";

const day = 24 * 60 * 60 * 1000;

/** A live book whose exchange answers everything and changes a level now and then. */
function session(feed: Partial<Feed> = {}, options: Partial<OrderBookOptions> = {}) {
  const time = clock();
  const net = network();
  const errors: string[] = [];
  const states: string[] = [];
  const book = createOrderBook({
    adapter: {
      ...adapter,
      connect: () => ({
        ...adapter.connect("X"),
        parse: (text) => (text === "closing" ? "closing" : [JSON.parse(text)]),
        ...feed,
      }),
    },
    symbol: "X",
    scheduler: time.scheduler,
    transport: net.transport,
    ...options,
  });
  book.on("error", (error) => errors.push(`${error.code}: ${error.message}`));
  book.on("status", ({ state }) => states.push(state));
  book.start();
  net.open(0);
  net.send(0, frame(1));
  let seq = 1;
  /** Let the market trade on the first connection for some seconds. */
  function trade(seconds: number) {
    for (let second = 0; second < seconds; second++) {
      time.advance(1000);
      net.send(0, frame(++seq));
    }
  }
  const closed = () => net.sockets.map((socket) => socket.closed);
  return { ...time, ...net, book, trade, closed, errors, states };
}

test("a book moves to another connection before the exchange closes the first one", () => {
  const { book, scheduler, open, send, trade, sockets, closed, states, errors } = session();
  Object.assign(scheduler, { random: () => 0.5 });
  trade(3);
  send(0, "closing");
  // All of its other connections have heard the same, so each waits for a time of its own.
  trade(9);
  expect(sockets).toHaveLength(1);
  trade(6);
  expect(sockets).toHaveLength(2);
  // Changes would have ended a check. This connection is needed whatever happens.
  open(1);
  trade(2);
  expect(closed()).toEqual([false, false]);
  const { seq } = book.getSnapshot();
  // The times of these connections can be compared, and the book never goes back.
  send(1, frame(1, { ts: 100 + seq! - 1 }));
  expect(closed()).toEqual([false, false]);
  send(1, frame(2, { ts: 100 + seq! }));
  expect(closed()).toEqual([true, false]);
  sockets[0]!.onclose?.({ code: 1001 });
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 2 });
  expect(states.filter((state) => state === "live")).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("an announcement before the book is live is not forgotten", () => {
  const time = clock();
  const { sockets, transport, open, send } = network();
  const book = createOrderBook({
    adapter: {
      ...adapter,
      connect: () => ({
        ...adapter.connect("X"),
        parse: (text) => (text === "closing" ? "closing" : [JSON.parse(text)]),
      }),
    },
    symbol: "X",
    scheduler: time.scheduler,
    transport,
  });
  book.start();
  open(0);
  send(0, "closing");
  time.advance(10000);
  // A connection that shows nothing yet has nothing to lose.
  expect(sockets).toHaveLength(1);
  send(0, frame(1));
  time.advance(5000);
  expect(sockets).toHaveLength(2);
  book.close();
});

test("a replacement that fails is tried again, and the book stays live until the end", () => {
  const { book, send, trade, sockets, errors } = session();
  send(0, "closing");
  // The first attempts come soon after each other, because the end can be less than a minute away.
  for (const [index, seconds] of [5, 8, 15, 30, 60, 120].entries()) {
    expect(sockets).toHaveLength(index + 2);
    sockets[index + 1]!.onclose?.({ code: 1006 });
    // The exchange can say it more than once.
    send(0, "closing");
    trade(seconds - 1);
    expect(sockets).toHaveLength(index + 2);
    trade(1);
  }
  // Three in a row end the check of a quiet market, but this one has changed in between.
  expect(book.getSnapshot().status.state).toBe("live");
  expect(errors).toEqual([]);
  sockets[0]!.onclose?.({ code: 1001 });
  expect(errors).toEqual(["transport: test X: Socket closed (1001)"]);
});

test("quick attempts to replace the connection of a quiet market do not count as checks", () => {
  const { book, send, advance, sockets, errors } = session();
  let seq = 1;
  send(0, "closing");
  /** The exchange answers, but no level changes. */
  function wait(seconds: number) {
    for (let second = 0; second < seconds; second++) {
      advance(1000);
      send(0, frame(++seq, { bids: [], asks: [] }));
    }
  }
  for (const [index, seconds] of [5, 8, 15, 30, 60].entries()) {
    sockets[index + 1]!.onclose?.({ code: 1006 });
    wait(seconds);
  }
  expect(book.getSnapshot().status.state).toBe("live");
  expect(sockets).toHaveLength(7);
  // Nothing has confirmed these prices for two minutes.
  sockets[6]!.onclose?.({ code: 1006 });
  expect(book.getSnapshot().status.state).toBe("resyncing");
  expect(errors).toEqual(["transport: test X: Socket closed (1006)"]);
});

test("a message can start the replacement when the timers are late", () => {
  const { book, trade, sleep, scheduler, sockets, open, send, errors } = sleeper();
  Object.assign(scheduler, { random: () => 0.5 });
  send(0, "closing");
  expect(sockets).toHaveLength(1);
  sleep(10000);
  trade(1);
  expect(sockets).toHaveLength(2);
  trade(1);
  expect(sockets).toHaveLength(2);
  open(1);
  send(1, frame(1, { ts: 200 }));
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
  expect([book.getSnapshot().status.state, errors]).toEqual(["live", []]);
});

test("an announcement that is repeated does not put off the replacement", () => {
  const { scheduler, send, trade, sockets } = session();
  Object.assign(scheduler, { random: () => 0.25 });
  send(0, "closing");
  trade(4);
  Object.assign(scheduler, { random: () => 0.9 });
  send(0, "closing");
  expect(sockets).toHaveLength(1);
  trade(1);
  expect(sockets).toHaveLength(2);
});

test("a book that reconnects on its own has no replacement to wait for", () => {
  const { open, send, advance, trade, sockets, closed } = session();
  send(0, "closing");
  trade(5);
  expect(sockets).toHaveLength(2);
  sockets[0]!.onclose?.({ code: 1001 });
  expect(closed()).toEqual([true, true]);
  advance(500);
  open(2);
  // The new connection has changes, so there is no reason to check it.
  for (let seq = 1; seq < 6; seq++) {
    send(2, frame(seq));
    advance(29000);
  }
  expect(sockets).toHaveLength(3);
});

test("a connection is replaced before it reaches its age limit", () => {
  const { book, open, send, advance, sockets, errors } = session({ lifetimeMs: day });
  let last = 0;
  let seq = 1;
  const started: number[] = [];
  for (let minute = 1; minute <= 3 * 24 * 60; minute++) {
    for (let part = 0; part < 3; part++) {
      advance(20000);
      send(last, frame(++seq));
    }
    if (sockets.length - 1 === last) continue;
    started.push(minute);
    open(++last);
    send(last, frame(1, { ts: 1e9 }));
    seq = 1;
  }
  // Eight tenths of 24 hours are 1152 minutes. Up to a tenth more is left to chance.
  expect(started).toEqual([1152, 2304, 3456]);
  expect(book.getSnapshot().status.state).toBe("live");
  expect(errors).toEqual([]);
});

test("a short life is enough to change over", () => {
  const { scheduler, open, send, trade, sockets, closed } = session({ lifetimeMs: 10000 });
  Object.assign(scheduler, { random: () => 0.99 });
  sockets[0]!.onclose?.({ code: 1001 });
  trade(1);
  open(1);
  send(1, frame(1));
  for (let second = 0; second < 8; second++) trade(1);
  expect(sockets).toHaveLength(2);
  trade(1);
  expect(sockets).toHaveLength(3);
  open(2);
  send(2, frame(1));
  expect(closed()).toEqual([true, true, false]);
});

test("a second connection never takes prices back, not even after another one", () => {
  const { book, open, send, advance, closed } = session();
  const at = (ts: number, seq = 1) => frame(seq, { ts, bids: [["9", String(ts)]] });
  const size = () => book.getView().bids[0]?.size;
  send(0, at(110, 2));
  send(0, "closing");
  advance(5000);
  open(1);
  send(1, at(109));
  expect([closed(), size()]).toEqual([[false, false], "110"]);
  send(1, at(115, 2));
  expect([closed(), size()]).toEqual([[true, false], "115"]);
  // The second one is a connection like the first, whose last change counts.
  send(1, "closing");
  advance(5000);
  open(2);
  send(2, at(112));
  expect([closed(), size()]).toEqual([[true, false, false], "115"]);
  send(2, at(115, 2));
  expect([closed(), size()]).toEqual([[true, true, false], "115"]);
});

test("an adapter with an impossible number is refused", async () => {
  const snapshot = { url: "", limit: 0, parse: () => frame(1) };
  const feeds = [{ depth: -1 }, { depth: 0 }, { depth: 1.5 }, { lifetimeMs: 0 }, { snapshot }];
  for (const [feed, feedDepth] of [...feeds.map((feed) => [feed] as const), [{}, 0] as const]) {
    const { sockets, transport } = network();
    const book = createOrderBook({
      adapter: { ...adapter, feedDepth, connect: () => ({ ...adapter.connect("X"), ...feed }) },
      symbol: "X",
      scheduler: clock().scheduler,
      transport,
    });
    const errors: string[] = [];
    book.on("error", (error) => errors.push(`${error.code}: ${error.message}`));
    book.start();
    await Promise.resolve();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toStartWith("rejected: test X: ");
    expect(book.getSnapshot().status.state).toBe("error");
    expect(sockets).toHaveLength(0);
  }
});

const fetch = spyOn(globalThis, "fetch");
afterEach(() => fetch.mockReset());

/** A Binance book that uses the built-in fetch. */
function requesting(respond: () => Response) {
  fetch.mockImplementation((() =>
    Promise.resolve(respond())) as unknown as typeof globalThis.fetch);
  const time = clock();
  const net = network();
  const book = createOrderBook({
    adapter: binance,
    symbol: "BTCUSDT",
    scheduler: time.scheduler,
    transport: { socket: net.transport.socket },
  });
  const delays: number[] = [];
  book.on("resync", ({ delay }) => delays.push(delay));
  book.start();
  net.open(0);
  return { ...time, ...net, book, delays, settle: () => Bun.sleep(1) };
}

for (const [name, response, delay] of [
  ["says how long", { status: 429, headers: { "Retry-After": "17" } }, 17250],
  ["bans the address", { status: 418, headers: { "Retry-After": "120" } }, 120250],
  ["hides for how long", { status: 429 }, 60250],
  ["bans the address without a time", { status: 418 }, 60250],
  ["makes no sense", { status: 429, headers: { "Retry-After": "soon" } }, 60250],
  ["is down for a while", { status: 503, headers: { "Retry-After": "30" } }, 30250],
  ["is down", { status: 500 }, 250],
] as const)
  test(`the next attempt waits when the exchange ${name}`, async () => {
    const { delays, book, settle } = requesting(() => new Response("Too many", response));
    await settle();
    expect(delays).toEqual([delay]);
    expect(book.getSnapshot().status).toMatchObject({
      state: "resyncing",
      error: { code: "transport", retryAfterMs: delay - 250 },
    });
    book.close();
  });

test("the exchange can name the time of the next attempt", async () => {
  const later = new Date(Date.now() + 600_000).toUTCString();
  const headers = { "Retry-After": later };
  const { delays, book, settle } = requesting(() => new Response("", { status: 503, headers }));
  await settle();
  // An HTTP date has no milliseconds.
  expect(delays[0]).toBeGreaterThan(598_000);
  expect(delays[0]).toBeLessThanOrEqual(600_250);
  book.close();
});

test("a second connection does not ask again before the exchange allows it", async () => {
  let status = 200;
  const { book, open, send, advance, sockets, settle } = requesting(() =>
    status === 200
      ? Response.json({ lastUpdateId: 10, bids: [["9", "1"]], asks: [] })
      : new Response("", { status, headers: { "Retry-After": "600" } }),
  );
  const listed = { result: ["btcusdt@depth@100ms"], id: 1 };
  await settle();
  send(0, listed);
  status = 429;
  const quiet = (seconds: number) => {
    for (let second = 0; second < seconds; second += 10) {
      advance(10000);
      send(0, listed);
    }
  };
  quiet(30);
  open(1);
  await settle();
  expect(sockets[1]!.closed).toBe(true);
  // A change means that the next check can wait, but not that it may come earlier.
  send(0, { e: "depthUpdate", s: "BTCUSDT", E: 1, U: 11, u: 11, b: [["8", "1"]], a: [] });
  quiet(590);
  expect(sockets).toHaveLength(2);
  quiet(10);
  expect(sockets).toHaveLength(3);
  expect(book.getSnapshot().status.state).toBe("live");
  book.close();
});

test("Binance counts requests per minute, whoever loads the snapshot", async () => {
  const { delays, settle, book } = requesting(() =>
    Response.json({ code: -1003, msg: "Too much request weight used" }),
  );
  await settle();
  expect(delays).toEqual([60250]);
  book.close();
});

for (const [asked, delay] of [
  [5000, 5250],
  [-5000, 250],
  [NaN, 250],
  [Infinity, Infinity],
] as const) {
  test(`a loader of your own can ask to wait for ${asked} ms`, async () => {
    const time = clock();
    const { transport, open } = network(() =>
      Promise.reject(new BookError("transport", "Busy", { retryAfterMs: asked })),
    );
    const book = createOrderBook({
      adapter: binance,
      symbol: "BTCUSDT",
      scheduler: time.scheduler,
      transport,
    });
    const delays: number[] = [];
    book.on("resync", (status) => delays.push(status.delay));
    book.start();
    open(0);
    await Bun.sleep(1);
    expect(delays).toEqual([delay]);
    book.close();
  });
}

for (const [status, seconds, delay] of [
  [429, "600", 600_250],
  [429, "0", 250],
  [503, "600", 600_250],
] as const)
  test(`a ${status} for ${seconds} seconds counts even if its explanation never ends`, async () => {
    const headers = { "Retry-After": seconds };
    const { delays, book, settle } = requesting(
      () => new Response(new ReadableStream(), { status, headers }),
    );
    await settle();
    expect(delays).toEqual([delay]);
    expect(book.getSnapshot().status).toMatchObject({
      error: { message: `Binance BTCUSDT: Snapshot request failed: HTTP ${status}` },
    });
    book.close();
  });

test("an announcement does not prove that the snapshot is complete", async () => {
  const { book, send, settle } = requesting(() =>
    Response.json({ lastUpdateId: 10, bids: [["9", "1"]], asks: [] }),
  );
  await settle();
  send(0, { e: "serverShutdown", E: 1, T: 2 });
  expect(book.getSnapshot().status.state).toBe("replaying");
  send(0, { result: ["btcusdt@depth@100ms"], id: 1 });
  expect(book.getSnapshot().status.state).toBe("live");
  book.close();
});

test("a shorter wait does not end a longer one", async () => {
  const waits = ["600", "5"];
  const { delays, book, open, settle } = requesting(
    () => new Response("", { status: 429, headers: { "Retry-After": waits.shift()! } }),
  );
  await settle();
  // Whoever starts the book again wants an answer now. The refusal still holds.
  book.close();
  book.start();
  open(1);
  await settle();
  expect(delays).toEqual([600_250, 600_250]);
  book.close();
});

/** A computer whose timers stand still while it sleeps. The time of day goes on. */
function sleeper() {
  let slept = 0;
  const all = session();
  Object.assign(all.scheduler, { now: () => all.now() + slept });
  return { ...all, sleep: (ms: number) => (slept += ms) };
}

test("a computer that wakes up soon notices how long it has slept", () => {
  const { book, trade, sleep, advance, errors } = sleeper();
  trade(3);
  sleep(60 * 60 * 1000);
  expect(book.getSnapshot().status.state).toBe("live");
  advance(5000);
  expect(errors).toEqual(["stale: test X: Waited 30000 ms for any message"]);
  expect(book.getView().bids).toEqual([]);
});

test("a short nap costs nothing if the connection has survived", () => {
  const { book, trade, sleep, errors } = sleeper();
  trade(3);
  sleep(60 * 60 * 1000);
  // What the exchange has sent in the meantime arrives before the timers run.
  trade(60);
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 64 });
  expect(errors).toEqual([]);
});

test("a clock that is set back does not extend the deadline", () => {
  const { book, trade, sleep, advance, errors } = sleeper();
  trade(3);
  sleep(-60 * 60 * 1000);
  advance(5000);
  expect(book.getSnapshot().status.state).toBe("live");
  advance(30000);
  expect(errors).toEqual(["stale: test X: Waited 30000 ms for any message"]);
});

test("a clock that is set back delays neither the next check nor a retry", () => {
  const { book, send, sleep, advance, sockets } = sleeper();
  let seq = 1;
  const delays: number[] = [];
  book.on("resync", ({ delay }) => delays.push(delay));
  sleep(-60 * 60 * 1000);
  for (let second = 0; second < 55; second += 5) {
    advance(5000);
    send(0, frame(++seq, { bids: [], asks: [] }));
  }
  expect(sockets).toHaveLength(2);
  sockets[0]!.onerror?.();
  expect(delays).toEqual([250]);
});

test("a wait that a computer has slept through is over", () => {
  const { book, scheduler, now, advance, sockets } = session({
    parse() {
      throw new BookError("transport", "Busy", { retryAfterMs: 600_000 });
    },
  });
  expect(book.getSnapshot().status).toMatchObject({ state: "resyncing", delay: 600_250 });
  advance(20_000);
  expect(sockets).toHaveLength(1);
  Object.assign(scheduler, { now: () => now() + 60 * 60 * 1000 });
  advance(5000);
  expect(sockets).toHaveLength(2);
});

test("a clock that is set back does not delay the next connection", () => {
  const { send, trade, sleep, scheduler, sockets } = sleeper();
  Object.assign(scheduler, { random: () => 0.5 });
  send(0, "closing");
  sleep(-60 * 60 * 1000);
  trade(10);
  expect(sockets).toHaveLength(1);
  trade(5);
  expect(sockets).toHaveLength(2);
});

test("books that were opened together do not check at the same moment", () => {
  const { scheduler, send, trade, advance, sockets } = session();
  Object.assign(scheduler, { random: () => 0.5 });
  trade(1);
  let seq = 2;
  for (let second = 0; second < 37; second++) {
    advance(1000);
    send(0, frame(++seq, { bids: [], asks: [] }));
  }
  expect(sockets).toHaveLength(1);
  advance(1000);
  expect(sockets).toHaveLength(2);
});

test("messages do not start timers", () => {
  const { scheduler, trade, tasks } = session();
  let started = 0;
  const { after } = scheduler;
  Object.assign(scheduler, {
    after(ms: number, run: () => void) {
      started++;
      return after(ms, run);
    },
  });
  trade(60);
  // One look at the deadlines every five seconds.
  expect(started).toBe(12);
  expect(tasks.size).toBeLessThanOrEqual(2);
});

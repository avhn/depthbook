import { expect, test } from "bun:test";
import fc from "fast-check";
import {
  BookError,
  createOrderBook,
  defineAdapter,
  type Frame,
  type Level,
  type OrderBookView,
} from "depthbook";
import { binance, type BinanceOptions } from "depthbook/binance";
import { okx } from "depthbook/okx";
import { adapter, clock, frame, network } from "./helper.js";

/** A Binance book, and an exchange that answers each request for a snapshot by hand. The types
 * allow only large snapshots, because BTC moves through 100 levels within seconds. */
function trading(limit = 100, onRequest?: (signal: AbortSignal) => void) {
  const time = clock();
  const requests: { answer: (snapshot: unknown) => void; refuse: (error: Error) => void }[] = [];
  const net = network(
    (_url, signal) =>
      new Promise((answer, refuse) => {
        onRequest?.(signal);
        requests.push({ answer, refuse });
      }),
  );
  const errors: string[] = [];
  const states: string[] = [];
  const book = createOrderBook({
    adapter: binance,
    symbol: "BTCUSDT",
    adapterOptions: { limit } as BinanceOptions,
    scheduler: time.scheduler,
    transport: net.transport,
  });
  book.on("error", (error) => errors.push(error.message));
  book.on("status", ({ state }) => states.push(state));
  /** Rows from `best` on, one apart. */
  const rows = (best: number, count: number, direction: 1 | -1): Level[] =>
    Array.from({ length: count }, (_, index) => [String(best + index * direction), "1"]);
  async function answer(index: number, seq: number, bids: Level[], asks: Level[]) {
    requests[index]!.answer({ lastUpdateId: seq, bids, asks });
    await Promise.resolve();
  }
  function change(index: number, seq: number, bids: Level[], asks: Level[] = []) {
    net.send(index, { e: "depthUpdate", s: "BTCUSDT", E: seq, U: seq, u: seq, b: bids, a: asks });
  }
  const gone = (from: number, to: number): Level[] =>
    rows(from, from - to + 1, -1).map(([price]) => [price, "0"]);
  const prices = (side: "bids" | "asks", levels = 1000) =>
    book.getView({ levels })[side].map(({ price }) => Number(price));
  return { ...time, ...net, book, requests, rows, answer, change, gone, prices, errors, states };
}

/** The same with a live book: bids from 1000 down to 901, asks from 1001 up to 1100. */
async function live(onRequest?: (signal: AbortSignal) => void) {
  const all = trading(100, onRequest);
  all.book.start();
  all.open(0);
  await all.answer(0, 10, all.rows(1000, 100, -1), all.rows(1001, 100, 1));
  all.change(0, 11, [["1000", "2"]]);
  expect(all.book.getSnapshot().status.state).toBe("live");
  // Long enough for another request.
  all.advance(500);
  return all;
}

test("a book ends where its snapshot was cut off", async () => {
  const { book, change, prices } = await live();
  expect(prices("bids")).toHaveLength(100);
  // Nobody has said what else there is around 850.
  change(0, 12, [["850", "7"]], [["1100.5", "7"]]);
  expect(prices("bids").at(-1)).toBe(901);
  expect(prices("asks").at(-1)).toBe(1100);
  // The last level can go. The one before it is not the end, because the rest is known.
  change(0, 13, [["901", "0"]]);
  change(0, 14, [["901.5", "3"]]);
  expect(prices("bids").at(-1)).toBe(901.5);
  // Deeper prices are read all the same, so a broken one does not pass unnoticed.
  change(0, 15, [["850", "-1"]]);
  expect(book.getSnapshot().status).toMatchObject({ error: { code: "invalid" } });
});

test("a full snapshot is cut off even if it names a price twice", async () => {
  const { book, open, answer, rows, change, gone } = trading();
  book.start();
  open(0);
  const bids = rows(1000, 100, -1);
  await answer(0, 10, [bids[0]!, ...bids.slice(0, 99)], []);
  change(0, 11, [...gone(1000, 902), ["500", "1"]]);
  expect(book.getSnapshot().status).toMatchObject({ error: { code: "gap" } });
});

test("a group that reaches beyond the last known level is left out", async () => {
  const { book, change } = await live();
  const last = (grouping: string) => {
    const { bids, asks } = book.getView({ levels: 1000, grouping });
    return [bids.at(-1), asks.at(-1)].map((row) => row && [row.price, row.size]);
  };
  // 901 is known and 900 is not, so the group from 900 on would be too small. The one that ends
  // with 1100 is complete.
  expect(last("10")).toEqual([
    ["910", "10"],
    ["1100", "10"],
  ]);
  expect(last("1")).toEqual([
    ["901", "1"],
    ["1100", "1"],
  ]);
  expect(last("70")).toEqual([
    ["910", "70"],
    ["1050", "50"],
  ]);
  // No group of this size is known to its end. The best prices still are.
  expect(book.getView({ grouping: "2000" })).toMatchObject({ bids: [], asks: [], mid: 1000.5 });
  change(0, 12, [["901", "0"]]);
  expect(last("1")[0]).toEqual(["902", "1"]);
});

test("a side with fewer levels than asked for is complete", async () => {
  const { book, rows, open, answer, change, gone, prices, requests } = trading();
  book.start();
  open(0);
  await answer(0, 10, rows(1000, 99, -1), rows(1001, 100, 1));
  change(0, 11, [["850", "7"]]);
  expect(prices("bids").slice(-2)).toEqual([902, 850]);
  expect(book.getView({ levels: 1000, grouping: "500" }).bids.map(({ price }) => price)).toEqual([
    "1000",
    "500",
  ]);
  // It can run empty, and then the market is.
  change(0, 12, [...gone(1000, 902), ["850", "0"]]);
  expect(book.getSnapshot().status.state).toBe("live");
  expect(prices("bids")).toEqual([]);
  expect(requests).toHaveLength(1);
});

test("a book gets another snapshot when half of the old one is used up", async () => {
  const all = await live();
  const { book, rows, requests, answer, change, gone, prices, sockets, states, errors } = all;
  change(0, 12, gone(1000, 951));
  expect(requests).toHaveLength(1);
  change(0, 13, gone(950, 950), [["951", "1"]]);
  expect(requests).toHaveLength(2);
  // The price goes on falling while the snapshot is on its way. What the book shows is right.
  change(0, 14, gone(949, 940));
  expect(prices("bids")).toEqual(rows(939, 39, -1).map(([price]) => Number(price)));
  expect(book.getSnapshot()).toMatchObject({ seq: 14, updates: 5 });

  // The snapshot is a little older than the book, and still has what the last update removed.
  await answer(1, 13, rows(949, 100, -1), rows(1001, 100, 1));
  expect(book.getSnapshot()).toMatchObject({ seq: 14, updates: 6, ts: 14 });
  expect(prices("bids")).toEqual(rows(939, 90, -1).map(([price]) => Number(price)));
  change(0, 15, [["850", "7"]]);
  expect(prices("bids").at(-1)).toBe(850);
  expect(book.getSnapshot()).toMatchObject({ seq: 15, updates: 7 });
  // All of that on one connection, which has been live from the first snapshot on.
  expect(sockets).toHaveLength(1);
  expect(states.filter((state) => state === "live")).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("a rising price uses up the asks", async () => {
  const { book, rows, requests, answer, change, prices, errors } = await live();
  const taken = (from: number, to: number) =>
    rows(from, to - from + 1, 1).map(([price]): Level => [price, "0"]);
  change(0, 12, [], taken(1001, 1050));
  expect(requests).toHaveLength(1);
  change(0, 13, [], taken(1051, 1051));
  expect(requests).toHaveLength(2);
  await answer(1, 13, rows(1000, 100, -1), rows(1052, 100, 1));
  expect(prices("asks")).toHaveLength(100);
  change(0, 14, [], taken(1052, 1151));
  expect(errors).toEqual([
    "Binance BTCUSDT: The price has moved past all 100 levels of the snapshot",
  ]);
  expect(book.getSnapshot().status.state).toBe("resyncing");
});

test("a snapshot can be ahead of the updates", async () => {
  const { book, rows, answer, change, gone, prices, advance } = await live();
  change(0, 12, gone(1000, 950));
  await answer(1, 15, rows(940, 100, -1), rows(1001, 100, 1));
  expect(book.getSnapshot()).toMatchObject({ seq: 15, updates: 4 });
  const shown = prices("bids");
  let heard = 0;
  advance(16);
  book.subscribe(() => heard++);
  // It contains what these three say, so they change nothing.
  for (const seq of [13, 14, 15]) change(0, seq, [["949", String(seq)]]);
  advance(16);
  expect([prices("bids"), heard]).toEqual([shown, 0]);
  change(0, 16, [["940", "0"]]);
  expect(prices("bids")[0]).toBe(939);
  // From here on, none may be missing.
  change(0, 18, []);
  expect(book.getSnapshot().status).toMatchObject({ error: { code: "gap" } });
});

test("a snapshot from a server that lags is not used", async () => {
  const { book, rows, requests, answer, change, gone, prices, advance, errors } = await live();
  change(0, 12, gone(1000, 950));
  const shown = prices("bids");
  await answer(1, 11, rows(1000, 100, -1), rows(1001, 100, 1));
  expect([prices("bids"), book.getSnapshot().seq]).toEqual([shown, 12]);
  // Nor is one that does not reach the updates since the request.
  advance(500);
  change(0, 13, [["949", "2"]]);
  expect(requests).toHaveLength(3);
  change(0, 14, [["949", "3"]]);
  await answer(2, 12, rows(949, 100, -1), rows(1001, 100, 1));
  expect(prices("bids")).toEqual(shown);
  advance(500);
  change(0, 15, [["949", "4"]]);
  await answer(3, 15, rows(949, 100, -1), rows(1001, 100, 1));
  expect(prices("bids")).toHaveLength(100);
  expect([book.getSnapshot().status.state, errors]).toEqual(["live", []]);
});

test("larger snapshots are requested less often", async () => {
  for (const [limit, wait] of [
    [100, 500],
    [500, 2500],
  ] as const) {
    const { book, open, rows, requests, answer, change, gone, advance } = trading(limit);
    book.start();
    open(0);
    await answer(0, 10, rows(5000, limit, -1), rows(5001, limit, 1));
    advance(wait - 1);
    change(0, 11, gone(5000, 5000 - limit / 2));
    expect(requests).toHaveLength(1);
    advance(1);
    change(0, 12, []);
    expect(requests).toHaveLength(1);
    change(0, 13, [["1", "1"]]);
    const best = 4999 - limit / 2;
    await answer(1, 13, rows(best, limit, -1), rows(5001, limit, 1));
    // The price falls so fast that the new one is used up at once.
    change(0, 14, gone(best, best - limit / 2));
    advance(wait - 1);
    change(0, 15, [], [["5001", "2"]]);
    expect(requests).toHaveLength(2);
    advance(1);
    expect(requests).toHaveLength(2);
    change(0, 16, [], [["5001", "3"]]);
    expect(requests).toHaveLength(3);
    book.close();
  }
});

test("a snapshot that cannot be had is requested again later", async () => {
  const { book, rows, requests, answer, change, gone, advance, prices, errors } = await live();
  let seq = 11;
  const attempts: number[] = [];
  /** Let time pass with a change every tenth of a second, and note when a request comes. */
  function trade(ms: number) {
    for (let passed = 0; passed < ms; passed += 100) {
      const before = requests.length;
      change(0, ++seq, [["902", String(seq)]]);
      if (requests.length > before) attempts.push(passed);
      advance(100);
    }
  }
  change(0, ++seq, gone(1000, 950));
  requests[1]!.refuse(new Error("Offline"));
  await Promise.resolve();
  trade(1000);
  expect(attempts.splice(0)).toEqual([500]);
  requests[2]!.refuse(new BookError("transport", "Busy", { retryAfterMs: 2000 }));
  await Promise.resolve();
  trade(5000);
  expect(attempts.splice(0)).toEqual([2000]);
  // An answer that takes longer than `staleMs` has been given up by then.
  trade(30000);
  expect(attempts.splice(0)).toEqual([28500]);
  const shown = prices("bids");
  await answer(3, seq, rows(949, 100, -1), rows(1001, 100, 1));
  expect(prices("bids")).toEqual(shown);
  await answer(4, seq, rows(949, 100, -1), rows(1001, 100, 1));
  expect(prices("bids")).toHaveLength(100);
  expect([book.getSnapshot().status.state, errors]).toEqual(["live", []]);
});

test("a request that is given up is aborted, and so is the last one", async () => {
  const signals: AbortSignal[] = [];
  const all = await live((signal) => signals.push(signal));
  const { book, change, gone, advance } = all;
  let seq = 11;
  change(0, ++seq, gone(1000, 950));
  for (let second = 0; second < 75; second++) {
    advance(1000);
    change(0, ++seq, [["902", String(seq)]]);
  }
  const aborted = () => signals.map((signal) => signal.aborted);
  expect(aborted()).toEqual([false, true, true, false]);
  book.close();
  expect(aborted()).toEqual([true, true, true, true]);
});

test("a request is given up even if the price has come back", async () => {
  const signals: AbortSignal[] = [];
  const all = await live((signal) => signals.push(signal));
  const { change, gone, rows, advance, prices, answer } = all;
  change(0, 12, gone(1000, 950));
  change(0, 13, rows(1000, 51, -1));
  // Nothing but updates without a level arrives from here on.
  advance(29_000);
  change(0, 14, []);
  expect(signals.map((signal) => signal.aborted)).toEqual([false, false]);
  advance(5000);
  expect(signals.map((signal) => signal.aborted)).toEqual([false, true]);
  change(0, 15, []);
  change(0, 16, []);
  await answer(1, 16, rows(1000, 10, -1), rows(1001, 10, 1));
  expect(prices("bids")).toHaveLength(100);
});

test("a request is given up when too many updates wait for it", async () => {
  const signals: AbortSignal[] = [];
  const all = await live((signal) => signals.push(signal));
  const { change, gone, requests, answer, rows, prices, advance, book } = all;
  change(0, 12, gone(1000, 950));
  for (let seq = 13; seq < 13 + 4096; seq++) change(0, seq, []);
  expect(signals[1]!.aborted).toBe(false);
  change(0, 13 + 4096, []);
  expect(signals[1]!.aborted).toBe(true);
  await answer(1, 13 + 4096, rows(949, 100, -1), rows(1001, 100, 1));
  expect(prices("bids")).toHaveLength(49);
  expect(book.getSnapshot().status.state).toBe("live");
  // The next one comes when this one would have been given up anyway.
  for (let second = 0; second < 30; second += 10) {
    expect(requests).toHaveLength(2);
    advance(10_000);
    change(0, 4110 + second / 10, [["902", "2"]]);
  }
  expect(requests).toHaveLength(3);
});

for (const [how, refuse] of [
  ["throws", ({ refuse }) => refuse(new BookError("rejected", "Delisted"))],
  ["says so", ({ answer }) => answer({ code: -1121, msg: "Invalid symbol." })],
] as [
  string,
  (request: { answer: (json: unknown) => void; refuse: (error: Error) => void }) => void,
][])
  test(`a book stops when the exchange refuses its next snapshot for good and ${how}`, async () => {
    const { book, requests, change, gone, errors, prices } = await live();
    change(0, 12, gone(1000, 950));
    refuse(requests[1]!);
    await Promise.resolve();
    expect(book.getSnapshot().status).toMatchObject({
      state: "error",
      error: { code: "rejected" },
    });
    expect(prices("bids")).toEqual([]);
    expect(errors).toHaveLength(1);
  });

test("a clock that is set back changes nothing about the time between two requests", async () => {
  const all = await live();
  const { scheduler, now, requests, change, gone, rows, answer, advance } = all;
  let hours = 0;
  Object.assign(scheduler, { now: () => now() - hours * 60 * 60 * 1000 });
  change(0, 12, gone(1000, 950));
  await answer(1, 12, rows(949, 100, -1), rows(1001, 100, 1));
  hours++;
  change(0, 13, gone(949, 890));
  advance(499);
  change(0, 14, [["889", "2"]]);
  expect(requests).toHaveLength(2);
  advance(1);
  change(0, 15, [["889", "3"]]);
  expect(requests).toHaveLength(3);
  requests[2]!.refuse(new BookError("transport", "Busy", { retryAfterMs: 20_000 }));
  await Promise.resolve();
  hours++;
  change(0, 16, [["889", "4"]]);
  advance(19_999);
  change(0, 17, [["889", "5"]]);
  expect(requests).toHaveLength(3);
  advance(1);
  change(0, 18, [["889", "6"]]);
  expect(requests).toHaveLength(4);
});

test("nothing is left of a request that was refused", async () => {
  const signals: AbortSignal[] = [];
  const { requests, change, gone } = await live((signal) => signals.push(signal));
  change(0, 12, gone(1000, 950));
  // The rest of this answer may still be on its way.
  requests[1]!.refuse(new BookError("transport", "Busy", { retryAfterMs: 60_000 }));
  await Promise.resolve();
  expect(signals.map((signal) => signal.aborted)).toEqual([false, true]);
});

test("a refusal that arrives as an answer counts too", async () => {
  const { requests, change, gone, advance } = await live();
  change(0, 12, gone(1000, 950));
  requests[1]!.answer({ code: -1003, msg: "Too much request weight used" });
  await Promise.resolve();
  for (let seq = 13; seq < 18; seq++) {
    advance(12_000);
    expect(requests).toHaveLength(2);
    change(0, seq, [["902", String(seq)]]);
  }
  expect(requests).toHaveLength(3);
});

test("a wait that the exchange asks for outlives the connection", async () => {
  const { book, requests, change, gone, sockets, advance, open } = await live();
  const delays: number[] = [];
  book.on("resync", ({ delayMs }) => delays.push(delayMs));
  change(0, 12, gone(1000, 950));
  requests[1]!.refuse(new BookError("transport", "Busy", { retryAfterMs: 600_000 }));
  await Promise.resolve();
  advance(1000);
  sockets[0]!.onclose?.({ code: 1006 });
  expect(delays).toEqual([599_250]);
  advance(599_250);
  open(1);
  expect(requests).toHaveLength(3);
  book.close();
});

test("a wait that the exchange asks for holds for a check that is already planned", async () => {
  const { requests, change, gone, sockets, advance, send } = await live();
  change(0, 12, gone(1000, 950));
  requests[1]!.refuse(new BookError("transport", "Busy", { retryAfterMs: 600_000 }));
  await Promise.resolve();
  for (let second = 0; second < 590; second += 10) {
    advance(10_000);
    send(0, { result: ["btcusdt@depth@100ms"], id: 1 });
  }
  expect(sockets).toHaveLength(1);
  advance(10_000);
  expect(sockets).toHaveLength(2);
});

test("a wait that the exchange asks for holds for a connection that is still opening", async () => {
  const { book, requests, change, gone, sockets, advance, open, send, answer, rows } = await live();
  change(0, 12, gone(1000, 950));
  send(0, { e: "serverShutdown", E: 12 });
  expect(sockets).toHaveLength(2);
  requests[1]!.refuse(new BookError("transport", "Busy", { retryAfterMs: 60_000 }));
  await Promise.resolve();
  open(1);
  expect(requests).toHaveLength(2);
  expect(sockets[1]!.closed).toBe(true);
  expect(book.getSnapshot().status.state).toBe("live");
  for (let seq = 13; seq < 24; seq++) {
    advance(5000);
    change(0, seq, [["902", String(seq)]]);
  }
  expect(sockets).toHaveLength(2);
  advance(5000);
  expect(sockets).toHaveLength(3);
  open(2);
  await answer(2, 90, rows(949, 100, -1), rows(1001, 100, 1));
  change(2, 91, [["949", "2"]]);
  expect(sockets[0]!.closed).toBe(true);
  expect(book.getSnapshot().status.state).toBe("live");
});

test("a connection that is not needed has ended before anybody can ask about it", async () => {
  const { book, scheduler, requests, change, gone, sockets, open, send } = await live();
  change(0, 12, gone(1000, 950));
  send(0, { e: "serverShutdown", E: 12 });
  requests[1]!.refuse(new BookError("transport", "Busy", { retryAfterMs: 60_000 }));
  await Promise.resolve();
  const closed: (boolean | undefined)[] = [];
  book.on("status", () => closed.push(...sockets.map((socket) => socket.closed)));
  // Planning the next connection asks for a random number, and that closes the book.
  Object.assign(scheduler, { random: () => (book.close(), 0) });
  open(1);
  expect(closed).toEqual([true, true]);
});

test("a short wait does not bring the next check forward", async () => {
  const { requests, change, gone, sockets, advance, send } = await live();
  change(0, 12, gone(1000, 950));
  requests[1]!.refuse(new BookError("transport", "Busy", { retryAfterMs: 2000 }));
  await Promise.resolve();
  for (let second = 0; second < 25; second += 5) {
    advance(5000);
    send(0, { result: ["btcusdt@depth@100ms"], id: 1 });
  }
  expect(sockets).toHaveLength(1);
  advance(5000);
  expect(sockets).toHaveLength(2);
});

test("a request of an earlier connection has no say in the next one", async () => {
  const { book, requests, change, gone, open, sockets } = await live();
  const delays: number[] = [];
  book.on("resync", ({ delayMs }) => delays.push(delayMs));
  change(0, 12, gone(1000, 950));
  book.close();
  book.start();
  requests[1]!.refuse(new BookError("transport", "Busy", { retryAfterMs: 600_000 }));
  await Promise.resolve();
  open(1);
  sockets[1]!.onclose?.({ code: 1006 });
  expect(delays).toEqual([250]);
});

test("an answer that restarts the book has no say in it", async () => {
  const time = clock();
  const { transport, sockets, open, send } = network(() => Promise.resolve(1));
  let isMeddling = false;
  const side = (best: number, count: number, size = "1"): Level[] =>
    Array.from({ length: count }, (_, index) => [String(best - index), size]);
  const delays: number[] = [];
  const book = createOrderBook({
    adapter: {
      ...adapter,
      connect: () => ({
        ...adapter.connect("X"),
        snapshot: {
          url: "rest",
          limit: 10,
          parse() {
            if (isMeddling) {
              book.close();
              book.start();
              throw new BookError("transport", "Busy", { retryAfterMs: 600_000 });
            }
            return { ...frame(1), bids: side(20, 10) };
          },
        },
      }),
    },
    symbol: "X",
    scheduler: time.scheduler,
    transport,
  });
  book.on("resync", ({ delayMs }) => delays.push(delayMs));
  book.start();
  open(0);
  await Promise.resolve();
  send(0, frame(2));
  time.advance(50);
  isMeddling = true;
  send(0, frame(3, { bids: side(20, 6, "0") }));
  await Promise.resolve();
  expect(sockets).toHaveLength(2);
  sockets[1]!.onclose?.({ code: 1006 });
  expect(delays).toEqual([250]);
});

test("a fetch that throws does not take away the prices", async () => {
  const time = clock();
  let isBroken = false;
  const net = network(() => {
    if (isBroken) throw new Error("Out of budget");
    return Promise.resolve({ lastUpdateId: 1, bids: sides(1000, -1), asks: sides(1001, 1) });
  });
  const sides = (best: number, direction: 1 | -1) =>
    Array.from({ length: 100 }, (_, index) => [String(best + index * direction), "1"]);
  const book = createOrderBook({
    adapter: binance,
    symbol: "BTCUSDT",
    adapterOptions: { limit: 100 } as object,
    scheduler: time.scheduler,
    transport: net.transport,
  });
  book.start();
  net.open(0);
  await Promise.resolve();
  isBroken = true;
  time.advance(500);
  const gone = sides(1000, -1).slice(0, 60);
  const update = { e: "depthUpdate", s: "BTCUSDT", E: 2, U: 2, u: 2, a: [] };
  net.send(0, { ...update, b: gone.map(([price]) => [price, "0"]) });
  await Promise.resolve();
  expect(book.getSnapshot().status.state).toBe("live");
  expect(book.getView({ levels: 100 }).bids).toHaveLength(40);
});

test("a book that is closed or replaced meanwhile ignores the snapshot", async () => {
  const { book, rows, requests, answer, change, gone, sockets, open, advance, send } = await live();
  change(0, 12, gone(1000, 950));
  // The exchange announces that it will close this connection, so the next one takes over.
  send(0, { e: "serverShutdown", E: 12, T: 13 });
  advance(5000);
  open(1);
  await answer(2, 12, rows(949, 100, -1), rows(1001, 100, 1));
  change(1, 13, [["949", "5"]]);
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
  await answer(1, 20, rows(800, 100, -1), rows(1001, 100, 1));
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 13 });
  expect(book.getView().bids[0]).toMatchObject({ price: "949", size: "5" });

  advance(500);
  change(1, 14, gone(949, 890));
  expect(requests).toHaveLength(4);
  book.close();
  await answer(3, 14, rows(889, 100, -1), rows(1001, 100, 1));
  expect(book.getSnapshot()).toMatchObject({ status: { state: "closed" }, seq: null });
});

test("a book that is closed from a callback asks for nothing and shows nothing", async () => {
  const time = clock();
  let requests = 0;
  let latest = 3;
  const side = (best: number, direction: 1 | -1) =>
    Array.from({ length: 100 }, (_, index) => [String(best + index * direction), "1"]);
  const net = network(() => {
    requests++;
    return Promise.resolve({ lastUpdateId: latest, bids: side(1000, -1), asks: side(1001, 1) });
  });
  let onSequence = () => {};
  const book = createOrderBook({
    adapter: {
      ...binance,
      sequence(...update) {
        onSequence();
        return binance.sequence(...update);
      },
    },
    symbol: "BTCUSDT",
    adapterOptions: { limit: 100 } as object,
    scheduler: time.scheduler,
    transport: net.transport,
  });
  const change = (index: number, seq: number, bids: Level[]) =>
    net.send(index, { e: "depthUpdate", s: "BTCUSDT", E: seq, U: seq, u: seq, b: bids, a: [] });
  const gone = side(1000, -1)
    .slice(0, 60)
    .map(([price]): Level => [price!, "0"]);
  const listed = { result: ["btcusdt@depth@100ms"], id: 1 };

  book.start();
  net.open(0);
  await Promise.resolve();
  net.send(0, listed);
  // A quiet market is being checked. The change ends that, and closing the socket ends it all.
  for (let second = 0; second < 30; second += 10) {
    time.advance(10000);
    net.send(0, listed);
  }
  net.sockets[1]!.close = () => book.close();
  change(0, 4, gone);
  expect([book.getSnapshot().status.state, requests]).toEqual(["closed", 1]);

  // The same while the updates since the request are joined to the snapshot.
  book.start();
  net.open(2);
  await Promise.resolve();
  latest = 10;
  time.advance(500);
  change(2, 4, gone);
  expect(requests).toBe(3);
  change(2, 5, []);
  change(2, 6, []);
  let asked = 0;
  onSequence = () => {
    asked++;
    book.close();
  };
  await Promise.resolve();
  expect(asked).toBe(1);
  expect(book.getSnapshot()).toMatchObject({ status: { state: "closed" }, seq: null });
  expect(book.getView().bids).toEqual([]);
});

test("a complete snapshot that comes later has no edge", async () => {
  const time = clock();
  const net = network(() => Promise.resolve({ kind: "snapshot", seq: 1, ts: 1, bids: two, asks }));
  const two = [
    ["10", "1"],
    ["9", "1"],
  ];
  const asks = [["11", "1"]];
  const book = createOrderBook({
    adapter: defineAdapter({
      name: "Own",
      sequence: () => "apply",
      connect: () => ({
        url: "test",
        snapshot: { url: "rest", limit: 2, parse: (json) => json as Frame },
        parse: (text: string) => [JSON.parse(text) as Frame],
      }),
    }),
    symbol: "X",
    scheduler: time.scheduler,
    transport: net.transport,
  });
  book.start();
  net.open(0);
  await Promise.resolve();
  net.send(0, { kind: "delta", seq: 2, ts: 2, bids: [["8", "1"]], asks: [] });
  expect(book.getView().bids).toHaveLength(2);
  net.send(0, { kind: "snapshot", seq: 3, ts: 3, bids: [["10", "1"]], asks });
  net.send(0, { kind: "delta", seq: 4, ts: 4, bids: [["8", "1"]], asks: [] });
  expect(book.getView().bids.map((row) => row.price)).toEqual(["10", "8"]);
});

test("a price that outruns the next snapshot empties the book", async () => {
  const { book, change, gone, sockets, errors } = await live();
  change(0, 12, gone(1000, 950));
  // The level at 901 goes as well, but another one is left in between.
  change(0, 13, [...gone(949, 901), ["901.5", "1"]]);
  expect(book.getSnapshot().status.state).toBe("live");
  change(0, 14, [["901.5", "0"]]);
  expect(errors).toEqual([
    "Binance BTCUSDT: The price has moved past all 100 levels of the snapshot",
  ]);
  expect(book.getView().asks).toEqual([]);
  expect(sockets[0]!.closed).toBe(true);
});

test("the last group of a feed with a fixed depth is left out when it goes on", () => {
  const time = clock();
  const net = network();
  const book = createOrderBook({
    adapter: okx,
    symbol: "BTC-USDT",
    scheduler: time.scheduler,
    transport: net.transport,
  });
  book.start();
  net.open(0);
  const side = (best: number, count: number, direction: 1 | -1) =>
    Array.from({ length: count }, (_, index) => [String(best + index * direction), "1"]);
  const snapshot = (bids: unknown, asks: unknown) => ({
    arg: { channel: "books", instId: "BTC-USDT" },
    action: "snapshot",
    data: [{ prevSeqId: -1, seqId: 1, ts: "1", checksum: 0, bids, asks }],
  });
  net.send(0, snapshot(side(1000, 400, -1), side(1001, 399, 1)));
  const { bids, asks } = book.getView({ levels: 100, grouping: "10" });
  // OKX sends 400 levels. There are more bids than that, down to an unknown price.
  expect(bids.at(-1)).toMatchObject({ price: "610", size: "10" });
  expect(asks.at(-1)).toMatchObject({ price: "1400", size: "9" });
  book.close();
});

test("the limit of a view cuts off groups in the same way", () => {
  const time = clock();
  const net = network();
  const book = createOrderBook({
    adapter: defineAdapter({
      name: "Own",
      sequence: () => "apply",
      connect: () => ({ url: "test", parse: (text: string) => [JSON.parse(text) as Frame] }),
    }),
    symbol: "X",
    depthLimit: 4,
    scheduler: time.scheduler,
    transport: net.transport,
  });
  book.start();
  net.open(0);
  const bids = ["10", "9", "8", "7", "6"].map((price) => [price, "1"]);
  net.send(0, { kind: "snapshot", seq: 1, ts: 1, bids, asks: [] });
  const groups = (grouping: string) => book.getView({ grouping }).bids.map((row) => row.price);
  // The view ends with 7, so it cannot say how much there is from 6 to 8.
  expect(groups("2")).toEqual(["10", "8"]);
  expect(groups("7")).toEqual(["7"]);
});

// Compare with a market that is known to its end, whatever a book has been told about it.
test("a live book shows how the real one begins, and nothing that is not there", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.infiniteStream(fc.nat(99)),
      fc.constantFrom("requested", "kept", "kept in silence"),
      async (dice, kind) => {
        const roll = () => Number(dice.next().value);
        const chance = (percent: number) => roll() < percent;
        type Market = Record<"bids" | "asks", ReadonlyMap<number, string>>;
        const sides = ["bids", "asks"] as const;
        const direction = { bids: -1, asks: 1 };
        const size = 12;
        const text = (tick: number) => (tick / 10).toFixed(1);
        const sorted = (market: Market, side: "bids" | "asks") =>
          [...market[side]].sort(([left], [right]) => (left - right) * direction[side]);

        // The whole market after each update, best prices around 500.
        const history: Market[] = [];
        const start = (side: "bids" | "asks") =>
          new Map(
            Array.from({ length: 40 }, (_, index) => [
              5000 + direction[side] * (index * 3 + 1),
              "1",
            ]),
          );
        history.push({ bids: start("bids"), asks: start("asks") });
        function trade() {
          const next = { bids: new Map(history.at(-1)!.bids), asks: new Map(history.at(-1)!.asks) };
          for (const side of sides) {
            const best = sorted(next, side)[0]?.[0] ?? 5000;
            if (chance(30)) {
              for (const [price] of sorted(next, side).slice(0, roll() % 5))
                next[side].delete(price);
            }
            for (let count = roll() % 4; count > 0; count--) {
              const price = best + direction[side] * ((roll() % (chance(20) ? 90 : 25)) - 5);
              if (chance(30)) next[side].delete(price);
              else next[side].set(price, String(1 + roll()) + (chance(50) ? ".50" : ""));
            }
          }
          history.push(next);
        }

        /** What the exchange tells about a side, by number. */
        const known = (seq: number, side: "bids" | "asks") =>
          sorted(history[seq]!, side).slice(0, kind === "requested" ? Infinity : size);
        const levels = (rows: (readonly [number, string])[]): Level[] =>
          rows.map(([tick, amount]) => [text(tick), amount]);
        function snapshot(seq: number): Frame {
          const rows = (side: "bids" | "asks") => levels(known(seq, side).slice(0, size));
          return { kind: "snapshot", seq, ts: seq, bids: rows("bids"), asks: rows("asks") };
        }
        function delta(seq: number): Frame {
          const rows = (side: "bids" | "asks") => {
            const before = new Map(known(seq - 1, side));
            const after = new Map(known(seq, side));
            const gone = [...before.keys()].filter((price) => !after.has(price));
            // Some exchanges do not say when a price drops out because others came in before it.
            const told = gone.filter(
              (price) => kind !== "kept in silence" || !history[seq]![side].has(price),
            );
            return levels([
              ...[...after].filter(([price, amount]) => before.get(price) !== amount),
              ...told.map((price) => [price, "0"] as const),
            ]);
          };
          return { kind: "delta", seq, ts: seq, bids: rows("bids"), asks: rows("asks") };
        }

        const time = clock();
        const requests: (() => void)[] = [];
        const net = network(
          () =>
            new Promise((resolve) => {
              const seq = history.length - 1 - (roll() % 2 && history.length > 1 ? 1 : 0);
              requests.push(() => resolve(seq));
            }),
        );
        const book = createOrderBook({
          adapter: defineAdapter({
            name: "Market",
            sequence(previous, { seq }, first) {
              if (first && kind === "requested" && seq <= previous) return "drop";
              return seq === previous + 1 ? "apply" : "gap";
            },
            connect: () => ({
              url: "test",
              ping: "ping",
              parse: (message: string) =>
                message === "pong" ? [] : [JSON.parse(message) as Frame],
              ...(kind === "requested"
                ? {
                    snapshot: {
                      url: "rest",
                      limit: size,
                      parse: (seq: unknown) => snapshot(Number(seq)),
                    },
                  }
                : { depth: size }),
            }),
          }),
          symbol: "X",
          scheduler: time.scheduler,
          transport: net.transport,
        });

        /** Groups of the whole market, worked out in whole tenths. */
        function groups(market: Market, side: "bids" | "asks", step: number) {
          const sums = new Map<number, number>();
          for (const [price, amount] of sorted(market, side)) {
            const group = (side === "bids" ? Math.floor : Math.ceil)(price / step) * step;
            sums.set(group, (sums.get(group) ?? 0) + Number(amount));
          }
          return [...sums];
        }
        const plain = (rows: OrderBookView["bids"]) =>
          rows.map((row) => [Math.round(Number(row.price) * 10), Number(row.size)] as const);
        function check() {
          const { status, seq } = book.getSnapshot();
          const view = book.getView({ levels: 1000 });
          if (status.state !== "live") {
            expect([view.bids, view.asks]).toEqual([[], []]);
            return;
          }
          const market = history[seq!]!;
          for (const side of sides) {
            const all = sorted(market, side).map(
              ([price, amount]) => [price, Number(amount)] as const,
            );
            const shown = plain(view[side]);
            expect(shown).toEqual(all.slice(0, shown.length));
            // A side runs out only when the market does.
            if (all.length) expect(shown.length).toBeGreaterThan(0);
            for (const step of [2, 5, 30, 1000]) {
              const grouped = plain(book.getView({ levels: 1000, grouping: text(step) })[side]);
              const real = groups(market, side, step);
              expect(grouped).toEqual(real.slice(0, grouped.length));
              // And no group is missing that lies within the levels above.
              const end = shown.at(-1)?.[0] ?? 0;
              const inside = real.filter(([price]) => (price - end) * direction[side] <= 0);
              expect(grouped.length).toBeGreaterThanOrEqual(inside.length);
            }
          }
        }

        book.start();
        const opened = new Set<number>();
        for (let step = 0; step < 60; step++) {
          for (let index = 0; index < net.sockets.length; index++) {
            if (opened.has(index) || chance(30)) continue;
            opened.add(index);
            net.open(index);
            if (kind !== "requested") net.send(index, snapshot(history.length - 1));
          }
          if (requests.length && chance(60)) {
            requests.shift()!();
            await Promise.resolve();
          }
          trade();
          const message = delta(history.length - 1);
          for (const index of opened) if (chance(99)) net.send(index, message);
          check();
          time.advance(roll() * 10);
          check();
        }
        book.close();
      },
    ),
    { numRuns: Number(process.env.RUNS ?? 50) },
  );
  // A slow computer needs more than the usual five seconds.
}, 30000);

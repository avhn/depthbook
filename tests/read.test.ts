import { expect, spyOn, test } from "bun:test";
import {
  BookError,
  readOrderBook,
  streamOrderBook,
  type ReadOptions,
  type StreamedOrderBook,
  type StreamOptions,
} from "depthbook";
import { createDemoMarket } from "depthbook/testing";
import { adapter, clock, frame, network } from "./helper.js";

/** Let everything that waits for a promise go on. */
async function settle() {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
}

function market(intervalMs?: number) {
  const time = clock();
  const net = network();
  const { scheduler } = time;
  const options = { adapter, symbol: "X", scheduler, transport: net.transport, intervalMs };
  function expectNothingLeft() {
    expect(net.sockets.filter((socket) => !socket.closed)).toEqual([]);
    // Nobody can cancel a display frame that has been asked for.
    time.advance(16);
    expect(time.tasks.size).toBe(0);
  }
  return { ...time, ...net, options, expectNothingLeft };
}

/** Collect how a promise ends, so that a test can let time pass before it looks. */
function outcome<T>(promise: Promise<T>) {
  const result: { value?: T; error?: unknown } = {};
  promise.then(
    (value) => (result.value = value),
    (error: unknown) => (result.error = error),
  );
  return result;
}

function reading(options?: ReadOptions) {
  const all = market();
  return { ...all, result: outcome(readOrderBook(all.options, options)) };
}

test("reads a live book once and leaves nothing behind", async () => {
  const { result, open, send, expectNothingLeft } = reading({ levels: 1 });
  open(0);
  await settle();
  expect(result).toEqual({});
  send(
    0,
    frame(1, {
      bids: [
        ["9", "1"],
        ["8", "1"],
      ],
    }),
  );
  await settle();
  expect(result.value).toEqual({
    bids: [{ price: "9", size: "1", total: 1 }],
    asks: [{ price: "11", size: "1", total: 1 }],
    maxTotal: 1,
    mid: 10,
    spread: 2,
    imbalance: 0,
    ts: 101,
  });
  expectNothingLeft();
});

test("reads after a failed attempt too", async () => {
  const { result, sockets, open, send, advance, expectNothingLeft } = reading();
  sockets[0]!.onclose?.({ code: 1006 });
  await settle();
  expect(result).toEqual({});
  advance(250);
  open(1);
  send(1, frame(1));
  await settle();
  expect(result.value?.bids).toHaveLength(1);
  expectNothingLeft();
});

test("gives up when the time is over and says what went wrong last", async () => {
  const silent = reading();
  silent.advance(9999);
  await settle();
  expect(silent.result).toEqual({});
  silent.advance(1);
  await settle();
  expect(silent.result.error).toBeInstanceOf(BookError);
  expect(silent.result.error).toMatchObject({
    code: "timeout",
    message: "test X: No prices in 10000 ms",
  });
  expect((silent.result.error as BookError).cause).toBeUndefined();
  silent.expectNothingLeft();

  const broken = reading({ timeoutMs: 3000 });
  broken.sockets[0]!.onclose?.({ code: 1006 });
  broken.advance(3000);
  await settle();
  expect(broken.result.error).toMatchObject({
    code: "timeout",
    message: "test X: No prices in 3000 ms. Connection closed (1006)",
    cause: { code: "transport" },
  });
  broken.expectNothingLeft();
});

test("passes on how long the exchange wants to be left alone", async () => {
  const all = market();
  const busy = new BookError("transport", "Busy", { retryAfterMs: 60_000 });
  const socket = () => {
    throw busy;
  };
  const result = outcome(readOrderBook({ ...all.options, transport: { socket } }));
  await settle();
  all.advance(10_000);
  await settle();
  expect(result.error).toMatchObject({ code: "timeout", retryAfterMs: 60_000 });
});

test("does not wait when the exchange refuses the market", async () => {
  const refusing = {
    ...adapter,
    connect() {
      throw new BookError("rejected", "Unknown symbol");
    },
  };
  const { options, expectNothingLeft } = market();
  const result = outcome(readOrderBook({ ...options, adapter: refusing }));
  await settle();
  expect(result.error).toMatchObject({ code: "rejected", message: "test X: Unknown symbol" });
  expectNothingLeft();
});

test("a reading that is aborted rejects with the reason of the signal", async () => {
  const early = reading({ signal: AbortSignal.abort("no") });
  await settle();
  expect(early.result).toEqual({ error: "no" });
  expect(early.sockets).toHaveLength(0);

  const controller = new AbortController();
  const late = reading({ signal: controller.signal });
  controller.abort("changed my mind");
  await settle();
  expect(late.result).toEqual({ error: "changed my mind" });
  late.expectNothingLeft();
});

test("refuses wrong options before it connects", async () => {
  const { options, sockets } = market();
  for (const wrong of [{ timeoutMs: 0 }, { levels: 0 }, { grouping: "zero" }]) {
    const result = outcome(readOrderBook(options, wrong));
    await settle();
    expect(result.error).toBeInstanceOf(Error);
  }
  expect(() => streamOrderBook(options, { levels: 0 })).toThrow(RangeError);
  expect(() => streamOrderBook(options, { grouping: "zero" })).toThrow(BookError);
  expect(() => streamOrderBook({ ...options, staleMs: 0 })).toThrow(RangeError);
  expect(sockets).toHaveLength(0);
});

function following(options?: StreamOptions, intervalMs?: number) {
  const all = market(intervalMs);
  const iterator = streamOrderBook(all.options, options)[Symbol.asyncIterator]();
  return { ...all, iterator, next: () => outcome(iterator.next()) };
}
const bestBid = (result: { value?: IteratorResult<StreamedOrderBook, unknown> }) =>
  (result.value?.value as StreamedOrderBook | undefined)?.bids[0]?.size;

test("a loop gets prices, then the reason why they are gone, then prices again", async () => {
  const { options, sockets, open, send, advance, expectNothingLeft } = market();
  const turns: unknown[] = [];
  const loop = (async () => {
    for await (const { error, ts, bids } of streamOrderBook(options)) {
      turns.push(error ? [error.code, ts, bids.length] : [ts, bids[0]?.size]);
      if (turns.length === 4) break;
    }
  })();
  open(0);
  send(0, frame(1));
  advance(16);
  await settle();
  send(0, frame(2));
  advance(16);
  await settle();
  expect(turns).toEqual([
    [101, "1"],
    [102, "2"],
  ]);
  send(0, frame(9));
  advance(16);
  await settle();
  expect(turns[2]).toEqual(["gap", null, 0]);
  // Nothing more to say until the next connection is live.
  advance(500);
  await settle();
  expect(turns).toHaveLength(3);
  open(1);
  send(1, frame(1));
  advance(16);
  await loop;
  expect(turns[3]).toEqual([101, "1"]);
  expect(sockets).toHaveLength(2);
  expectNothingLeft();
});

test("a loop gets as many levels as it asks for", async () => {
  const { open, send, advance, next, iterator } = following({ levels: 1, grouping: "10" });
  const turn = next();
  await settle();
  open(0);
  send(0, frame(1, { bids: ["19", "18", "8"].map((price) => [price, "1"]), asks: [["21", "1"]] }));
  advance(16);
  await settle();
  expect(turn.value).toMatchObject({ value: { bids: [{ price: "10", size: "2" }] } });
  await iterator.return!();
});

test("a signal that lives on has forgotten what was done", async () => {
  const { signal } = new AbortController();
  const added = spyOn(signal, "addEventListener");
  const removed = spyOn(signal, "removeEventListener");
  const { result, open, send } = reading({ signal });
  open(0);
  send(0, frame(1));
  await settle();
  expect(result.value).toBeDefined();
  const { next, iterator } = following({ signal });
  void next();
  await settle();
  await iterator.return!();
  expect(added).toHaveBeenCalledTimes(2);
  expect(removed.mock.calls).toEqual(added.mock.calls);
});

test("a loop in a hidden tab goes on without a display frame", async () => {
  const { scheduler, tasks, open, send, advance, next, iterator } = following();
  Object.assign(scheduler, { frame: () => () => {} });
  let turn = next();
  await settle();
  open(0);
  for (let seq = 1; seq < 5; seq++) {
    send(0, frame(seq));
    advance(16);
    await settle();
    expect(bestBid(turn)).toBe(String(seq));
    turn = next();
  }
  send(0, frame(5));
  await iterator.return!();
  expect(tasks.size).toBe(0);
});

test("a loop in a hidden tab hears about a failure without a display frame", async () => {
  const { scheduler, open, send, advance, next, iterator } = following(undefined, 1000);
  let turn = next();
  await settle();
  open(0);
  send(0, frame(1));
  advance(16);
  await settle();
  expect(bestBid(turn)).toBe("1");
  turn = next();
  Object.assign(scheduler, { frame: () => () => {} });
  send(0, frame(9));
  await settle();
  expect(turn.value).toMatchObject({ value: { bids: [], error: { code: "gap" } } });
  await iterator.return!();
});

test("a loop in a hidden tab ends when the exchange refuses the market", async () => {
  const { options, scheduler, send, open } = market();
  Object.assign(scheduler, { frame: () => () => {} });
  const refusing = {
    ...adapter,
    connect: () => ({
      url: "test",
      parse(): never {
        throw new BookError("rejected", "No such market");
      },
    }),
  };
  const loop = streamOrderBook({ ...options, adapter: refusing })[Symbol.asyncIterator]();
  const turn = outcome(loop.next());
  open(0);
  send(0, "anything");
  await settle();
  expect(turn.error).toMatchObject({ code: "rejected", message: "test X: No such market" });
});

test("every failed attempt is a turn", async () => {
  const { sockets, advance, next, iterator } = following();
  let turn = next();
  for (let attempt = 0; attempt < 3; attempt++) {
    await settle();
    sockets[attempt]!.onclose?.({ code: 1006 });
    advance(16);
    await settle();
    expect(turn.value).toMatchObject({ value: { error: { code: "transport" }, ts: null } });
    turn = next();
    advance(30_000);
  }
  await iterator.return!();
});

test("a slow loop gets the newest state and no turn twice", async () => {
  const { open, send, advance, next, iterator } = following();
  let turn = next();
  await settle();
  open(0);
  send(0, frame(1));
  advance(16);
  await settle();
  expect(bestBid(turn)).toBe("1");
  send(0, frame(2));
  advance(16);
  send(0, frame(3));
  turn = next();
  await settle();
  expect(bestBid(turn)).toBe("3");
  // That was already the third update, so its notification brings nothing new.
  turn = next();
  advance(100);
  await settle();
  expect(turn).toEqual({});
  send(0, frame(4));
  advance(16);
  await settle();
  expect(bestBid(turn)).toBe("4");
  // A failure that is over by the time the loop looks does not matter any more.
  send(0, frame(9));
  advance(250);
  open(1);
  send(1, frame(1));
  advance(16);
  turn = next();
  await settle();
  expect(bestBid(turn)).toBe("1");
  await iterator.return!();
});

test("a slow loop hears about a loss even if the book is already connecting again", async () => {
  const { open, send, advance, next, iterator } = following();
  let turn = next();
  await settle();
  open(0);
  send(0, frame(1));
  advance(16);
  await settle();
  expect(bestBid(turn)).toBe("1");
  send(0, frame(9));
  advance(300);
  turn = next();
  await settle();
  expect(turn.value).toMatchObject({ value: { bids: [], error: { code: "gap" } } });
  await iterator.return!();
});

test("a loop runs at most once per interval, however fast it is", async () => {
  const { options, open, send, advance } = market(1000);
  let turns = 0;
  const controller = new AbortController();
  const loop = (async () => {
    for await (const { error } of streamOrderBook(options, controller)) if (!error) turns++;
  })();
  open(0);
  for (let seq = 1; seq <= 100; seq++) {
    send(0, frame(seq));
    advance(100);
    await settle();
  }
  expect(turns).toBeLessThanOrEqual(11);
  expect(turns).toBeGreaterThanOrEqual(10);
  controller.abort();
  expect(await outcomeOf(loop)).toMatchObject({ name: "AbortError" });
});

async function outcomeOf(promise: Promise<unknown>) {
  return promise.then(
    () => "done",
    (error: unknown) => error,
  );
}

test("a loop connects when it begins, and each loop has its own connection", async () => {
  const { options, sockets } = market();
  const stream = streamOrderBook(options);
  expect(sockets).toHaveLength(0);
  const loops = [stream[Symbol.asyncIterator](), stream[Symbol.asyncIterator]()];
  expect(sockets).toHaveLength(0);
  for (const loop of loops) void loop.next();
  expect(sockets).toHaveLength(2);
  await loops[0]!.return!();
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
  await loops[1]!.return!();
});

test("a loop that throws or was never begun leaves nothing behind", async () => {
  const { options, open, send, advance, expectNothingLeft } = market();
  const loop = (async () => {
    for await (const { bids } of streamOrderBook(options)) throw new Error(bids[0]?.size);
  })();
  open(0);
  send(0, frame(1));
  advance(16);
  expect(await outcomeOf(loop)).toMatchObject({ message: "1" });
  expectNothingLeft();

  const unused = following();
  await unused.iterator.return!();
  expect(await unused.iterator.next()).toEqual({ done: true, value: undefined });
  expect(unused.sockets).toHaveLength(0);
  unused.expectNothingLeft();
});

test("ending a loop also ends the wait for its next turn", async () => {
  const { next, iterator, expectNothingLeft } = following();
  const [first, second] = [next(), next()];
  await settle();
  const end = outcome(iterator.return!());
  await settle();
  for (const { value } of [first, second, end])
    expect(value).toEqual({ done: true, value: undefined });
  expectNothingLeft();
});

test("a loop throws the reason of its signal, at any time", async () => {
  const before = following({ signal: AbortSignal.abort("early") });
  expect(await outcomeOf(before.iterator.next())).toBe("early");
  expect(before.sockets).toHaveLength(0);

  const waiting = new AbortController();
  const during = following({ signal: waiting.signal });
  const turn = during.next();
  await settle();
  waiting.abort("enough");
  await settle();
  expect(turn).toEqual({ error: "enough" });
  during.expectNothingLeft();

  const working = new AbortController();
  const removed = spyOn(working.signal, "removeEventListener");
  const busy = following({ signal: working.signal });
  const last = busy.next();
  await settle();
  busy.open(0);
  busy.send(0, frame(1));
  busy.advance(16);
  await settle();
  expect(bestBid(last)).toBe("1");
  working.abort("enough");
  // The connection does not wait for the loop to come back, and the loop may never do.
  busy.expectNothingLeft();
  expect(removed).toHaveBeenCalledTimes(1);
  expect(await outcomeOf(busy.iterator.next())).toBe("enough");
  expect(await busy.iterator.next()).toEqual({ done: true, value: undefined });
});

test("a loop throws when the exchange refuses the market", async () => {
  const all = market();
  const refusing = {
    ...adapter,
    connect() {
      throw new BookError("rejected", "Unknown symbol");
    },
  };
  const { signal } = new AbortController();
  const removed = spyOn(signal, "removeEventListener");
  const loop = streamOrderBook({ ...all.options, adapter: refusing }, { signal });
  const iterator = loop[Symbol.asyncIterator]();
  const turn = outcome(iterator.next());
  await settle();
  all.advance(16);
  await settle();
  expect(turn.error).toMatchObject({ code: "rejected" });
  expect(removed).toHaveBeenCalledTimes(1);
  expect(await iterator.next()).toEqual({ done: true, value: undefined });
  all.expectNothingLeft();
});

test("both work with the simulated market", async () => {
  const feed = createDemoMarket({ random: () => 0.5 });
  feed.setRate(200);
  const { asks } = await readOrderBook(feed.options, { levels: 3 });
  expect(asks).toHaveLength(3);
  const seen: (string | null)[] = [];
  for await (const { error } of streamOrderBook(feed.options)) {
    seen.push(error && error.code);
    if (seen.length === 1) feed.dropUpdate();
    if (error) break;
  }
  expect(seen.at(-1)).toBe("gap");
  expect(seen[0]).toBeNull();
});

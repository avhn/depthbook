import { expect, test } from "bun:test";
import { createOrderBook, type Frame, type OrderBookOptions } from "depthbook";
import { binance } from "depthbook/binance";
import { coinbase } from "depthbook/coinbase";
import { okx } from "depthbook/okx";
import { adapter, clock, frame, network } from "./helper.js";

// Answers to pings show that the exchange is there. They say nothing about the market.
const answering = {
  ...adapter,
  connect: () => ({
    url: "test",
    ping: "ping",
    parse: (text: string) => (text === "pong" ? [] : [JSON.parse(text) as Frame | Frame[]].flat()),
  }),
};

// What Binance answers when it is asked for the subscriptions, and what it sends for a change.
const listed = { result: ["btcusdt@depth@100ms"], id: 1 };
function change(first: number, last = first) {
  return { e: "depthUpdate", s: "BTCUSDT", E: 1, U: first, u: last, b: [["20", "1"]], a: [] };
}

function session(options: Partial<OrderBookOptions> = {}, net = network(), time = clock()) {
  const errors: string[] = [];
  const states: string[] = [];
  const book = createOrderBook({
    adapter: answering,
    symbol: "X",
    staleMs: 100,
    scheduler: time.scheduler,
    transport: net.transport,
    ...options,
  });
  book.on("error", (error) => errors.push(`${error.code}: ${error.message}`));
  book.on("status", (status) => states.push(status.state));
  book.start();
  /** Let time pass while a connection keeps answering and nothing changes. */
  function pass(ms: number, answer: unknown = "pong", index = 0) {
    for (let elapsed = 0; elapsed < ms; elapsed += 10) {
      time.advance(Math.min(10, ms - elapsed));
      net.send(index, answer);
    }
  }
  return { ...time, ...net, book, errors, states, pass };
}

/** A live book whose market has been quiet for just long enough to start a check. */
function checking() {
  const all = session();
  all.open(0);
  all.send(0, frame(1));
  all.pass(99);
  expect(all.sockets).toHaveLength(1);
  all.advance(1);
  expect(all.sockets).toHaveLength(2);
  return all;
}

test("a check that fails has no say in a book that is started again meanwhile", () => {
  const { book, sockets, open, send, pass } = checking();
  sockets[1]!.close = () => {
    sockets[1]!.closed = true;
    // From here on, everything belongs to the next connection.
    book.close();
    book.start();
    open(2);
    send(2, frame(1));
    pass(60, "pong", 2);
  };
  sockets[1]!.onclose?.({ code: 1006 });
  expect(book.getSnapshot().status.state).toBe("live");
  pass(39, "pong", 2);
  expect(sockets).toHaveLength(3);
  pass(1, "pong", 2);
  expect(sockets).toHaveLength(4);
});

test("a second connection takes over from a quiet one without a visible break", () => {
  const { book, open, send, sockets, states, errors } = checking();
  const before = book.getSnapshot();
  open(1);
  expect(book.getSnapshot()).toBe(before);
  send(1, frame(1, { ts: 102, bids: [["8", "1"]] }));
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 1, updates: 2 });
  expect(book.getView().bids[0]?.price).toBe("8");
  send(0, frame(2));
  sockets[0]!.onclose?.();
  expect(book.getSnapshot().updates).toBe(2);
  send(1, frame(2));
  expect(book.getSnapshot()).toMatchObject({ seq: 2, updates: 3 });
  expect(states).toEqual(["connecting", "live"]);
  expect(errors).toEqual([]);
});

for (const [side, other] of [
  ["bids", { asks: [] }],
  ["asks", { bids: [] }],
] as const)
  test(`a change of the ${side} on the first connection ends the check and restarts the wait`, () => {
    const { book, open, send, pass, sockets } = checking();
    open(1);
    send(0, frame(2, other));
    expect(sockets.map((socket) => socket.closed)).toEqual([false, true]);
    send(1, frame(1));
    expect(book.getSnapshot().seq).toBe(2);
    // The check has doubled the wait to 200 ms, and the change has taken one percent off.
    pass(197);
    expect(sockets).toHaveLength(2);
    pass(1);
    expect(sockets).toHaveLength(3);
  });

test("a market without any orders can be checked too", () => {
  const { book, open, send, pass, sockets } = session();
  open(0);
  send(0, frame(1));
  send(0, frame(2, { bids: [["9", "0"]], asks: [["11", "0"]] }));
  pass(100);
  open(1);
  send(1, frame(1, { ts: 200, bids: [], asks: [] }));
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, ts: 200 });
});

test("a snapshot that empties the market counts as a change", () => {
  const { book, open, send, pass, sockets } = session();
  open(0);
  send(0, frame(1));
  pass(50);
  send(0, frame(1, { ts: 300, bids: [], asks: [] }));
  pass(100);
  expect(sockets).toHaveLength(2);
  open(1);
  // An older state, from a server that has not heard of it.
  send(1, frame(1, { ts: 200 }));
  expect(sockets.map((socket) => socket.closed)).toEqual([false, false]);
  expect(book.getView().bids).toEqual([]);
  send(1, frame(2, { ts: 301 }));
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
});

test("a second connection with the same time takes over only with the same levels", () => {
  const { book, open, send, pass, sockets } = session();
  open(0);
  send(0, frame(1));
  // Two changes in one millisecond, and the other server has only heard of the first.
  send(0, frame(2, { ts: 101, bids: [["9", "5"]] }));
  pass(100);
  open(1);
  send(1, frame(1));
  expect(sockets.map((socket) => socket.closed)).toEqual([false, false]);
  expect(book.getView().bids[0]?.size).toBe("5");
  send(1, frame(2, { ts: 101, bids: [["9", "5"]] }));
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
  expect(book.getView().bids[0]?.size).toBe("5");
});

test("the same levels are the same in other digits", () => {
  const { open, send, pass, sockets } = session();
  open(0);
  send(0, frame(1, { bids: [["9.0", "5"]] }));
  pass(100);
  open(1);
  send(1, frame(1, { bids: [["9", "5.00"]] }));
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
});

test("levels that a view leaves out count for that too", () => {
  const { book, open, send, pass, sockets } = session();
  const bids = (size: string): Frame["bids"] => [
    ["9", "1"],
    ["8", size],
  ];
  open(0);
  send(0, frame(1, { bids: bids("2") }));
  pass(100);
  open(1);
  send(1, frame(1, { bids: bids("1") }));
  expect(book.getView({ levels: 1 }).bids).toHaveLength(1);
  expect(sockets.map((socket) => socket.closed)).toEqual([false, false]);
  send(0, frame(2, { bids: [["9", "0"]] }));
  expect(book.getView({ levels: 1 }).bids[0]).toMatchObject({ price: "8", size: "2" });
});

test("a check from a server that lags does not take prices back", () => {
  const { book, open, send, pass, sockets } = session();
  open(0);
  send(0, frame(1));
  send(0, frame(2));
  pass(100);
  open(1);
  send(1, frame(1, { ts: 101 }));
  expect(sockets.map((socket) => socket.closed)).toEqual([false, false]);
  // A heartbeat has a newer time, but says nothing about the levels.
  send(1, frame(2, { ts: 500, bids: [], asks: [] }));
  expect(sockets.map((socket) => socket.closed)).toEqual([false, false]);
  send(1, frame(3, { ts: 103 }));
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 3, ts: 103 });
});

test("a market that stays quiet is checked less and less often", () => {
  const { book, open, send, advance, sockets, states, errors } = session();
  open(0);
  send(0, frame(1));
  const checks: number[] = [];
  for (let elapsed = 50; elapsed <= 5000; elapsed += 50) {
    const last = sockets.length - 1;
    advance(50);
    if (sockets.length - 1 === last) send(last, "pong");
    else {
      checks.push(elapsed);
      open(last + 1);
      send(last + 1, frame(1));
    }
  }
  expect(checks).toEqual([100, 300, 700, 1500, 3100, 4700]);
  expect(book.getSnapshot().updates).toBe(7);
  expect(states.filter((state) => state === "live")).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("a market that was busy is not checked before the deadline either", () => {
  const { open, send, pass, sockets } = session();
  open(0);
  for (let seq = 1; seq <= 50; seq++) send(0, frame(seq));
  pass(99);
  expect(sockets).toHaveLength(1);
  pass(1);
  expect(sockets).toHaveLength(2);
});

test("a market with long pauses between its changes is rarely checked", () => {
  const { open, send, pass, sockets, errors } = session();
  open(0);
  for (let seq = 1; seq <= 200; seq++) {
    send(0, frame(seq));
    pass(130);
  }
  // Every pause is longer than `staleMs`, so without a memory each one would cost a connection.
  expect(sockets).toHaveLength(5);
  expect(errors).toEqual([]);
});

test("a book that cannot be checked three times in a row starts over", () => {
  const { book, open, send, pass, sockets, states, errors } = checking();
  const fail = () => sockets.at(-1)!.onclose?.({ code: 1006 });
  const before = book.getSnapshot();
  fail();
  pass(200);
  fail();
  expect(sockets).toHaveLength(3);
  expect(book.getSnapshot()).toBe(before);

  // A change shows that the subscription works, so the count begins again. So does a check that
  // finds nothing wrong.
  send(0, frame(2));
  pass(396);
  fail();
  pass(792);
  open(4);
  send(4, frame(2, { kind: "snapshot" }));
  expect(sockets.map((socket) => socket.closed)).toEqual([true, true, true, true, false]);
  for (let check = 5; check < 7; check++) {
    pass(1600, "pong", 4);
    expect(sockets).toHaveLength(check + 1);
    fail();
  }
  expect(errors).toEqual([]);

  // A heartbeat that counts in the sequence is no change.
  send(4, frame(3, { bids: [], asks: [] }));
  pass(1600, "pong", 4);
  fail();
  expect(errors).toEqual(["transport: test X: Connection closed (1006)"]);
  expect(states).toEqual(["connecting", "live", "resyncing"]);
  expect(book.getView().bids).toEqual([]);
  expect(sockets.map((socket) => socket.closed)).not.toContain(false);
});

test("a change counts before anybody hears of it", () => {
  const { book, scheduler, send, pass, sockets, errors } = checking();
  // These listeners run after every single message, before anything else happens.
  Object.assign(scheduler, { frame: (run: () => void) => run() });
  const fail = () => sockets.at(-1)!.onclose?.({ code: 1006 });
  fail();
  pass(200);
  fail();
  pass(400);
  expect(sockets).toHaveLength(4);
  book.subscribe(fail);
  send(0, frame(2));
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 2 });
  expect(errors).toEqual([]);
});

test("a quiet market stays live in a hidden tab", () => {
  const time = clock();
  const { now } = time;
  const { after } = time.scheduler;
  let chain = 0;
  // Chrome runs a timer only once a minute if a chain of four others has led to it.
  Object.assign(time.scheduler, {
    after(ms: number, run: () => void) {
      const length = chain + 1;
      const due = now() + ms;
      const start = length < 5 ? due : 60000 * Math.ceil(due / 60000);
      return after(start - now(), () => {
        chain = length;
        run();
        chain = 0;
      });
    },
  });
  const { open, send, advance, sockets, errors } = session({ staleMs: 30000 }, network(), time);
  let connections = 0;
  let answers = 0;
  for (let second = 0; second < 3600; second++) {
    const last = sockets.length - 1;
    if (last === connections) {
      connections++;
      answers = 0;
      open(last);
      send(last, frame(1));
    }
    for (; answers < sockets[last]!.sent.length; answers++) send(last, "pong");
    advance(1000);
  }
  expect(errors).toEqual([]);
});

test("a restarted book is checked as early as a new one", () => {
  const { book, open, send, advance, sockets } = checking();
  book.close();
  book.start();
  open(2);
  send(2, frame(1));
  advance(50);
  send(2, "pong");
  advance(49);
  expect(sockets).toHaveLength(3);
  advance(1);
  expect(sockets).toHaveLength(4);
});

test("a slow check may finish even when the next one is due", async () => {
  let load!: (snapshot: unknown) => void;
  const { book, open, send, pass, sockets } = session(
    { adapter: binance, symbol: "BTCUSDT" },
    network(() => new Promise((resolve) => (load = resolve))),
  );
  const snapshot = { lastUpdateId: 10, bids: [], asks: [] };
  open(0);
  send(0, change(11));
  load(snapshot);
  await Promise.resolve();
  pass(190, listed);
  open(1);
  pass(90, listed);
  load({ ...snapshot, lastUpdateId: 11 });
  await Promise.resolve();
  // The first check began at 100 ms, so the second one was due at 300 ms.
  pass(70, listed);
  expect(sockets.map((socket) => socket.closed)).toEqual([false, false]);
  send(1, change(12));
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
  // A snapshot and a change on each connection.
  expect(book.getSnapshot()).toMatchObject({ seq: 12, updates: 4 });
  // There was one check, so the wait has doubled once. The change has taken off one percent.
  pass(197, listed, 1);
  expect(sockets).toHaveLength(2);
  pass(1, listed, 1);
  expect(sockets).toHaveLength(3);
});

for (const [name, message] of [
  ["a closed socket", undefined],
  ["unreadable data", "{"],
  ["a gap", frame(3)],
] as const)
  test(`${name} ends a check without touching the book`, () => {
    const { book, open, send, sockets, errors } = checking();
    const before = book.getSnapshot();
    open(1);
    if (message) send(1, message);
    else sockets[1]!.onclose?.({ code: 1006 });
    expect(sockets.map((socket) => socket.closed)).toEqual([false, true]);
    expect(book.getSnapshot()).toBe(before);
    expect(errors).toEqual([]);
    send(0, frame(2));
    expect(book.getSnapshot().seq).toBe(2);
  });

test("closing or losing the book during a check ends both connections", () => {
  const closed = checking();
  closed.book.close();
  closed.advance(16);
  expect(closed.sockets.map((socket) => socket.closed)).toEqual([true, true]);
  expect(closed.tasks.size).toBe(0);

  const lost = checking();
  lost.sockets[0]!.onclose?.({ code: 1001, reason: "going away" });
  expect(lost.sockets.map((socket) => socket.closed)).toEqual([true, true]);
  expect(lost.errors).toEqual(["transport: test X: Connection closed (1001 going away)"]);
  lost.advance(250);
  expect(lost.sockets).toHaveLength(3);

  // Closing a real socket can call back, and a listener may answer by closing the book.
  const nested = checking();
  nested.sockets[0]!.close = () => nested.book.close();
  nested.open(1);
  nested.send(1, frame(1));
  nested.advance(16);
  expect(nested.book.getSnapshot().status.state).toBe("closed");
  expect(nested.sockets[1]!.closed).toBe(true);
  expect(nested.tasks.size).toBe(0);

  // So may a scheduler, here when the first connection plans to look again. The second one has
  // not been opened by then, and it never is.
  const planned = session();
  planned.open(0);
  planned.send(0, frame(1));
  planned.advance(50);
  planned.send(0, "pong");
  const { after } = planned.scheduler;
  Object.assign(planned.scheduler, {
    after(ms: number, run: () => void) {
      if (planned.now() === 100) planned.book.close();
      return after(ms, run);
    },
  });
  planned.advance(66);
  expect(planned.book.getSnapshot().status.state).toBe("closed");
  expect(planned.sockets.map((socket) => socket.closed)).toEqual([true]);
  expect(planned.tasks.size).toBe(0);
});

test("the error says what a silent connection was waiting for", async () => {
  const connecting = session();
  connecting.advance(100);
  expect(connecting.errors).toEqual(["stale: test X: Waited 100 ms for a connection"]);

  const subscribed = session();
  subscribed.open(0);
  subscribed.advance(50);
  subscribed.send(0, "pong");
  subscribed.advance(50);
  expect(subscribed.errors).toEqual(["stale: test X: Waited 100 ms for a snapshot"]);

  const live = session();
  live.open(0);
  live.send(0, frame(1));
  live.advance(100);
  expect(live.errors).toEqual(["stale: test X: Waited 100 ms for any message"]);
  expect(live.sockets).toHaveLength(1);

  const unanswered = session(
    { adapter: binance, symbol: "BTCUSDT" },
    network(() => Promise.resolve({ lastUpdateId: 10, bids: [], asks: [] })),
  );
  unanswered.open(0);
  unanswered.advance(60);
  await Promise.resolve();
  unanswered.advance(99);
  expect(unanswered.errors).toEqual([]);
  unanswered.advance(1);
  expect(unanswered.errors).toEqual([
    "stale: Binance BTCUSDT: Waited 100 ms for an update after the snapshot",
  ]);
});

/** A Binance book that has its snapshot, up to update 10, and no update yet. Checks get the
 * later snapshots. */
async function quietStart(...later: number[]) {
  const ids = [10, ...later];
  const all = session(
    { adapter: binance, symbol: "BTCUSDT" },
    network(() => Promise.resolve({ lastUpdateId: ids.shift(), bids: [["19", "1"]], asks: [] })),
  );
  all.open(0);
  expect(all.sockets[0]!.sent).toEqual([]);
  await Promise.resolve();
  expect(all.sockets[0]!.sent).toEqual(['{"method":"LIST_SUBSCRIPTIONS","id":1}']);
  expect(all.book.getSnapshot().status.state).toBe("connecting");
  return all;
}

test("a quiet Binance pair is live once the exchange answers after the snapshot", async () => {
  const { book, send, errors } = await quietStart();
  // This one is in the snapshot already, so it does not answer the question.
  send(0, change(8, 9));
  expect(book.getSnapshot().status.state).toBe("connecting");
  send(0, listed);
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 10 });
  expect(book.getView().bids[0]?.price).toBe("19");
  // The first update still has to connect to the snapshot, like in a busy market.
  send(0, change(9, 10));
  expect(book.getSnapshot().seq).toBe(10);
  send(0, change(10, 12));
  expect(book.getSnapshot().seq).toBe(12);
  send(0, change(13));
  expect(book.getSnapshot().seq).toBe(13);
  expect(errors).toEqual([]);
});

test("a book asks nothing before it has its snapshot", async () => {
  let load!: (snapshot: unknown) => void;
  const { book, open, send, advance, sockets } = session(
    { adapter: binance, symbol: "BTCUSDT", staleMs: 30000 },
    network(() => new Promise((resolve) => (load = resolve))),
  );
  open(0);
  advance(20000);
  // The answer could arrive after the snapshot and would then say too little.
  expect(sockets[0]!.sent).toEqual([]);
  load({ lastUpdateId: 10, bids: [], asks: [] });
  await Promise.resolve();
  expect(sockets[0]!.sent).toHaveLength(1);
  send(0, listed);
  expect(book.getSnapshot().status.state).toBe("live");
  advance(14999);
  expect(sockets[0]!.sent).toHaveLength(1);
  advance(1);
  expect(sockets[0]!.sent).toHaveLength(2);
});

test("a book that goes live late gets the whole deadline again", async () => {
  const { book, send, advance } = await quietStart();
  advance(90);
  send(0, listed);
  advance(99);
  expect(book.getSnapshot().status.state).toBe("live");
  advance(1);
  expect(book.getSnapshot().status.state).toBe("resyncing");
});

test("a deadline that passes while a message is being read does not count", () => {
  const { book, open, send, advance, sockets } = session({
    adapter: {
      ...answering,
      connect: () => ({
        ...answering.connect(),
        parse(text) {
          if (text === "slow") advance(1);
          return text === "slow" ? [] : answering.connect().parse(text);
        },
      }),
    },
  });
  open(0);
  send(0, frame(1));
  advance(99);
  send(0, "slow");
  expect(book.getSnapshot().status.state).toBe("live");
  // The check of a quiet market was due at the same time, and nothing has replaced that.
  expect(sockets).toHaveLength(2);
  advance(99);
  expect(book.getSnapshot().status.state).toBe("live");
  advance(1);
  expect(book.getSnapshot().status.state).toBe("resyncing");
});

test("a live book pings every 15 seconds, or twice within a shorter deadline", () => {
  for (const [staleMs, interval] of [
    [100, 50],
    [30000, 15000],
    [120000, 15000],
  ] as const) {
    const { open, send, advance, sockets } = session({ staleMs });
    open(0);
    send(0, frame(1));
    for (let sent = 0; sent < 4; sent++) {
      advance(interval - 1);
      expect(sockets[0]!.sent).toHaveLength(sent);
      advance(1);
      expect(sockets[0]!.sent).toHaveLength(sent + 1);
      send(0, "pong");
    }
  }
});

test("a message that a listener brings forward waits for its turn", async () => {
  // These listeners run after every single message, before anything else happens.
  const immediate = { frame: (run: () => void) => run() };

  const gap = session(
    {
      adapter: {
        ...answering,
        connect: () => ({
          ...answering.connect(),
          snapshot: { url: "rest", parse: () => frame(1) },
        }),
      },
    },
    network(() => Promise.resolve({})),
  );
  Object.assign(gap.scheduler, immediate);
  gap.book.on("update", ({ seq }) => {
    if (seq === 2) gap.send(0, "pong");
  });
  gap.open(0);
  await Promise.resolve();
  gap.send(0, [frame(2), frame(4)]);
  expect(gap.states).not.toContain("live");
  expect(gap.errors).toEqual(["gap: test X: Update 4 does not follow 2"]);

  // The snapshot of this check is older than the change that has just ended the check.
  const check = checking();
  Object.assign(check.scheduler, immediate);
  check.open(1);
  check.book.on("update", ({ seq }) => {
    if (seq === 2) check.send(1, frame(1));
  });
  check.send(0, frame(2));
  expect(check.sockets.map((socket) => socket.closed)).toEqual([false, true]);
  expect(check.book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 2 });
});

test("a gap after a quiet start is found by the first update", async () => {
  const { book, send, errors } = await quietStart();
  send(0, listed);
  send(0, change(12));
  expect(errors).toEqual(["gap: Binance BTCUSDT: Update 12 does not follow 10"]);
  expect(book.getView().bids).toEqual([]);
});

test("a check never goes back to a snapshot that is older than the book", async () => {
  const { book, open, send, pass, sockets, errors } = await quietStart(9, 10);
  send(0, listed);
  const before = book.getSnapshot();
  pass(100, listed);
  open(1);
  await Promise.resolve();
  send(1, listed);
  // Nothing more will come, so this one never catches up. The next check follows 200 ms later.
  pass(100, listed);
  expect(sockets.map((socket) => socket.closed)).toEqual([false, true]);
  pass(200, listed);
  open(2);
  expect(book.getSnapshot()).toBe(before);
  await Promise.resolve();
  send(2, listed);
  expect(sockets.map((socket) => socket.closed)).toEqual([true, true, false]);
  expect(book.getSnapshot()).toMatchObject({ seq: 10, updates: 2 });
  expect(errors).toEqual([]);
});

test("a check that lags may catch up with the book", async () => {
  const { book, open, send, pass, sockets } = await quietStart(8);
  send(0, listed);
  pass(100, listed);
  open(1);
  await Promise.resolve();
  send(1, change(9));
  expect(sockets.map((socket) => socket.closed)).toEqual([false, false]);
  send(1, change(10));
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 10, updates: 4 });
});

/** A Binance book that got one update early, and receives another message during the replay. */
async function interrupted(early: number, message: unknown) {
  let isEarly = true;
  const eager: typeof binance = {
    ...binance,
    sequence(...values) {
      if (isEarly) {
        isEarly = false;
        all.send(0, message);
      }
      return binance.sequence(...values);
    },
  };
  const all = session(
    { adapter: eager, symbol: "BTCUSDT" },
    network(() => Promise.resolve({ lastUpdateId: 10, bids: [["19", "1"]], asks: [] })),
  );
  all.open(0);
  all.send(0, change(early));
  await Promise.resolve();
  return all;
}

test("a message in the middle of the replay waits until the replay is done", async () => {
  const { errors, states } = await interrupted(12, listed);
  expect(errors).toEqual(["gap: Binance BTCUSDT: Update 12 does not follow 10"]);
  expect(states).not.toContain("live");

  const { book } = await interrupted(11, change(12));
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 12, updates: 3 });
});

test("a book that is closed when its snapshot arrives asks nothing", async () => {
  const closing: typeof binance = {
    ...binance,
    connect(...values) {
      const feed = binance.connect(...values);
      const parse = (json: unknown) => {
        book.close();
        return feed.snapshot!.parse(json);
      };
      return { ...feed, snapshot: { ...feed.snapshot!, parse } };
    },
  };
  const { book, open, sockets } = session(
    { adapter: closing, symbol: "BTCUSDT" },
    network(() => Promise.resolve({ lastUpdateId: 10, bids: [], asks: [] })),
  );
  open(0);
  await Promise.resolve();
  expect(book.getSnapshot().status.state).toBe("closed");
  expect(sockets[0]).toMatchObject({ closed: true, sent: [] });
});

test("without a question to ask, a feed with a requested snapshot waits for an update", async () => {
  const silent = {
    ...adapter,
    connect: () => ({
      ...adapter.connect("X"),
      snapshot: { url: "rest", parse: () => frame(1) },
    }),
  };
  const { book, open, send, sockets } = session(
    { adapter: silent },
    network(() => Promise.resolve({})),
  );
  open(0);
  await Promise.resolve();
  expect(sockets[0]!.sent).toEqual([]);
  expect(book.getSnapshot().status.state).toBe("connecting");
  send(0, frame(2));
  expect(book.getSnapshot().status.state).toBe("live");
});

test("Binance stays live on a quiet pair as long as the subscription is listed", async () => {
  const replies: unknown[] = [10, 11].map((lastUpdateId) => ({ lastUpdateId, bids: [], asks: [] }));
  const { book, open, send, advance, sockets, errors } = session(
    { adapter: binance, symbol: "BTCUSDT", staleMs: 30000 },
    network(() => Promise.resolve(replies.shift())),
  );
  open(0);
  send(0, change(11));
  await Promise.resolve();
  advance(15000);
  expect(sockets[0]!.sent).toEqual(['{"method":"LIST_SUBSCRIPTIONS","id":1}']);
  send(0, listed);
  advance(15000);
  send(0, listed);
  // The check has its snapshot, but the exchange has yet to say that nothing changed since.
  open(1);
  await Promise.resolve();
  expect(sockets.map((socket) => socket.closed)).toEqual([false, false]);
  send(1, listed);
  expect(sockets.map((socket) => socket.closed)).toEqual([true, false]);
  // Two snapshots and the update on the first connection.
  expect(book.getSnapshot()).toMatchObject({ seq: 11, updates: 3 });
  expect(errors).toEqual([]);
  send(1, { result: [], id: 1 });
  expect(errors).toEqual(["transport: Binance BTCUSDT: The subscription is gone"]);
});

test("heartbeats that count in the sequence keep a book live but are no change", () => {
  const { book, open, send, advance, sockets } = session({
    adapter: coinbase,
    symbol: "BTC-USD",
    staleMs: 30000,
  });
  const timestamp = "2026-01-01T00:00:00Z";
  open(0);
  send(0, {
    channel: "l2_data",
    timestamp,
    sequence_num: 0,
    events: [{ type: "snapshot", product_id: "BTC-USD", updates: [] }],
  });
  for (let second = 1; second <= 30; second++) {
    advance(1000);
    send(0, { channel: "heartbeats", timestamp, sequence_num: second, events: [] });
  }
  expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: 30 });
  expect(sockets).toHaveLength(2);
});

test("a check that finds the market gone stops the book", () => {
  const { book, open, send, advance, sockets, tasks, errors } = session({
    adapter: okx,
    symbol: "OLD-USDT",
    staleMs: 30000,
  });
  open(0);
  send(0, {
    arg: { channel: "books", instId: "OLD-USDT" },
    action: "snapshot",
    data: [{ prevSeqId: -1, seqId: 1, ts: "1000", checksum: 0, bids: [["1", "1"]], asks: [] }],
  });
  advance(15000);
  send(0, "pong");
  advance(15000);
  open(1);
  send(1, { event: "error", code: "60018", msg: "channel:books,instId:OLD-USDT doesn't exist" });
  expect(errors).toEqual([
    "rejected: OKX OLD-USDT: 60018 channel:books,instId:OLD-USDT doesn't exist",
  ]);
  advance(16);
  expect(book.getSnapshot().status.state).toBe("error");
  expect(book.getView().bids).toEqual([]);
  expect(sockets.map((socket) => socket.closed)).toEqual([true, true]);
  expect(tasks.size).toBe(0);
});

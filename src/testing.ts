import {
  BookError,
  createOrderBook,
  defineAdapter,
  type ErrorCode,
  type Frame,
  type OrderBook,
  type Transport,
  type OrderBookOptions,
  type Socket,
  type Level,
} from "./index.js";
import { Book, positive } from "./book.js";
import { deadlines, defaults } from "./time.js";

/** The prices of a test market. A side that you leave out stays as it is.
 * @example
 * const prices: TestPrices = { bids: [["99", "2"]], asks: [["101", "1"], ["102", "4"]] };
 */
export interface TestPrices {
  /** All bids, each as its price and size in decimal text. They can be in any order. */
  readonly bids?: readonly Level[] | undefined;
  /** All asks. Pass `[]` for an empty side. */
  readonly asks?: readonly Level[] | undefined;
}
/** What can go wrong with a market. `rejected` is a refusal such as an unknown symbol, after which
 * the book stops. After any other failure it tries again.
 * @example
 * const failure: TestFailure = "gap";
 */
export type TestFailure = Exclude<ErrorCode, "listener" | "timeout">;
/** A market that does what your test says. When one of its functions returns, every book on it has
 * changed and all listeners have heard about it. In a test of a component, wrap the call in `act`.
 * If a listener calls one, that change comes after the current one, once everybody has heard it.
 * @example
 * const halve = ({ set }: TestMarket) => set({ bids: [["50", "2"]], asks: [["51", "1"]] });
 */
export interface TestMarket {
  /** Pass it to a component or function that opens a book of its own. Any number can use it. */
  readonly options: OrderBookOptions<"TEST">;
  /** Pass it to a component or function that expects a book. It is opened when you first ask. */
  readonly book: OrderBook;
  /** Change the prices. Throws a `BookError` if one is not decimal text. After `fail`, books get
   * the new prices when the market recovers. */
  readonly set: (prices: TestPrices) => void;
  /** Break every connection until you call `recover`. Books hide their prices, and their status
   * has a `BookError` with this code. Each further call is another failed attempt, except after
   * `rejected`, when the book has stopped. A book that starts while the market fails tells its
   * `error` listeners before `start` returns, so add them first. A component adds its own only
   * once it has mounted, so render it before you call this. Do not start the book again in an
   * `error` listener: it would fail at once, without end. */
  readonly fail: (code: TestFailure, reason?: string) => void;
  /** Let books connect again, without the wait between two attempts. After `rejected`, a book also
   * needs `start()`. */
  readonly recover: () => void;
}
/** Create a market for the tests of your app, without a network and without waiting. Books on it
 * have their prices as soon as `start` returns. Without `prices`, they wait until the first `set`.
 *
 * The market ignores `staleMs` and `intervalMs`, so a test never waits for them. `fail("stale")`
 * acts as if the exchange had been silent for `staleMs`. Only `timeoutMs` of `readOrderBook` is
 * real time.
 * @example
 * const market = createTestMarket({ bids: [["99", "2"]], asks: [["101", "1"]] });
 * console.log(market.book.getView().mid); // 100
 * market.fail("gap");
 * console.log(market.book.getSnapshot().status.state); // "resyncing"
 */
export function createTestMarket(prices?: TestPrices): TestMarket {
  let latest: Pick<Frame, "bids" | "asks"> | undefined;
  let failure: BookError | undefined;
  let own: OrderBook | undefined;
  let seq = 0;
  let time = 0;
  const sockets = new Set<Socket>();
  // What books wait for: the next attempt, or the end of an `intervalMs`.
  const waiting = new Set<() => void>();
  // The only other timer of a book looks after its connection. It is set while that opens.
  let isOpening = false;
  const changes: (() => void)[] = [];

  /** Run all of them, and then throw what the first one threw. A book throws if `console.error`
   * does, and that must not keep the change from the other books. */
  function runAll(tasks: Iterable<() => void>) {
    const errors: unknown[] = [];
    for (const task of tasks) {
      try {
        task();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw errors[0];
  }
  /** Make one change at a time. One that a listener asks for comes when all have heard this one. */
  function change(run: () => void) {
    if (changes.push(run) > 1) return;
    try {
      runAll(changes);
    } finally {
      changes.length = 0;
    }
  }

  const options: OrderBookOptions<"TEST"> = {
    adapter: defineAdapter<"TEST">({
      name: "Test",
      connect: () => ({
        url: "test:",
        parse() {
          if (failure) throw failure;
          return [{ kind: "snapshot", seq: ++seq, ts: Date.now(), bids: [], asks: [], ...latest }];
        },
      }),
      sequence: () => "gap",
    }),
    symbol: "TEST",
    scheduler: {
      now: () => time,
      random: () => 0,
      frame: (run) => run(),
      after(ms, run) {
        if (isOpening) return () => {};
        if (deadlines.has(run)) return defaults.after(ms, run);
        const task = () => run();
        waiting.add(task);
        // Every change ends this wait, except one that a listener makes while a book is starting.
        queueMicrotask(() => failure ?? stopWaiting());
        return () => waiting.delete(task);
      },
    },
    transport: {
      socket() {
        isOpening = true;
        let onmessage: Socket["onmessage"] = null;
        const socket: Socket = {
          onopen: null,
          onerror: null,
          onclose: null,
          get onmessage() {
            return onmessage;
          },
          // A book sets this handler last. What it gets now counts before `start` returns.
          set onmessage(handler: Socket["onmessage"]) {
            isOpening = false;
            onmessage = handler;
            socket.onopen?.();
            deliver(socket);
          },
          send() {},
          close: () => sockets.delete(socket),
        };
        sockets.add(socket);
        return socket;
      },
    },
  };

  function deliver(socket: Socket) {
    // The adapter knows what it says.
    if (failure || latest) socket.onmessage?.({ data: "" });
  }
  function connected() {
    return [...sockets].map((socket) => () => deliver(socket));
  }
  function stopWaiting() {
    // Longer than any delay between two attempts.
    time += 60000;
    runAll([...waiting].map((run) => () => waiting.delete(run) && run()));
  }
  function set(prices: TestPrices) {
    const copy = (levels?: readonly Level[]) =>
      levels?.map(([price, size]): Level => [price, size]);
    const [bids, asks] = [copy(prices.bids), copy(prices.asks)];
    // A mistake in the test has to show up there and not in the book.
    new Book().apply({ kind: "snapshot", seq: 0, ts: 0, bids: bids ?? [], asks: asks ?? [] });
    change(() => {
      latest = { bids: bids ?? latest?.bids ?? [], asks: asks ?? latest?.asks ?? [] };
      if (failure) return;
      runAll([...connected(), stopWaiting]);
    });
  }
  if (prices) set(prices);

  return {
    options,
    get book() {
      if (!own) {
        own = createOrderBook(options);
        own.start();
      }
      return own;
    },
    set,
    fail(code, reason = `Simulated ${code}`) {
      change(() => {
        failure = new BookError(code, reason);
        runAll([stopWaiting, ...connected()]);
      });
    },
    recover() {
      change(() => {
        failure = undefined;
        stopWaiting();
      });
    },
  };
}

function local(): Socket {
  return { onopen: null, onerror: null, onclose: null, onmessage: null, send() {}, close() {} };
}
/** A connection that you play by hand. Everything acts on the newest one the book has opened.
 * @example
 * book.start();
 * replay.open();
 * replay.send(message);
 * replay.disconnect();
 */
export interface Replay {
  /** Pass it to `createOrderBook`. Use one replay per book. */
  readonly transport: Transport;
  /** Open the connection. The book now subscribes and asks for its REST snapshot, if any. */
  readonly open: () => void;
  /** Deliver one message: recorded text, or an object that is sent as JSON. Kraken needs the
   * text, because its checksum counts the zeros in it. */
  readonly send: (message: unknown) => void;
  /** Break the connection. The book opens a new one after its retry delay. */
  readonly disconnect: () => void;
}
/** Options of `createReplay`.
 * @example
 * const options: ReplayOptions = { snapshot: { lastUpdateId: 1, bids: [], asks: [] } };
 */
export interface ReplayOptions {
  /** The answer to every request for a snapshot, as an object and not as text. It arrives one
   * microtask later. Of the built-in adapters, only Binance needs it. */
  readonly snapshot: unknown;
}
/** Replay recorded messages to test an adapter. For the tests of an app, `createTestMarket` is
 * easier.
 * @example
 * const replay = createReplay();
 * const book = createOrderBook({
 *   adapter: okx,
 *   symbol: "BTC-USDT",
 *   transport: replay.transport,
 * });
 */
export function createReplay(options?: ReplayOptions): Replay {
  let socket = local();
  return {
    transport: {
      socket: () => {
        socket = local();
        return socket;
      },
      fetch: () => Promise.resolve(options?.snapshot),
    },
    open: () => socket.onopen?.(),
    send: (message) =>
      socket.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) }),
    disconnect: () => socket.onclose?.(),
  };
}
/** A simulated market and its controls.
 * @example
 * demo.setRate(30);
 * demo.dropUpdate();
 */
export interface DemoMarket {
  /** Pass it to `createOrderBook` or to a hook. */
  readonly options: OrderBookOptions<"DEMO">;
  /** Updates per second, a positive integer. 12 at first. */
  readonly setRate: (rate: number) => void;
  /** Largest price move per update, a positive integer. 2 at first. */
  readonly setVolatility: (ticks: number) => void;
  /** Milliseconds that every connection takes to open, 0 at first. Without it the simulated
   * market connects too fast to see how your app looks while it waits. */
  readonly setLatency: (milliseconds: number) => void;
  /** Lose the next update. The book notices, hides its prices and recovers. */
  readonly dropUpdate: () => void;
}
/** Options of `createDemoMarket`.
 * @example
 * const options: DemoMarketOptions = { random: () => 0.5 };
 */
export interface DemoMarketOptions {
  /** Numbers from 0 up to but not including 1, `Math.random` by default. With numbers of your own,
   * the market is the same every time. */
  readonly random?: (() => number) | undefined;
}
/** Simulate a market without a network: 240 levels per side that drift at random. It is for demos
 * and for development. In a test, `createTestMarket` has the prices that you choose.
 * @example
 * const demo = createDemoMarket();
 * const book = createOrderBook(demo.options);
 * book.start();
 */
export function createDemoMarket({ random = Math.random }: DemoMarketOptions = {}): DemoMarket {
  let rate = 12,
    volatility = 2,
    latency = 0,
    skip = false;
  const adapter = defineAdapter<"DEMO">({
    name: "Simulated",
    connect: () => ({ url: "demo:", parse: (text) => [JSON.parse(text) as Frame] }),
    sequence: (prev, d) => (d.seq === prev + 1 ? "apply" : "gap"),
  });
  const transport: Transport = {
    socket() {
      const ws = local();
      let seq = 0,
        mid = 47000,
        active = true,
        timer: ReturnType<typeof setTimeout>;
      // Little is on offer near the midpoint and more further away, with a few large orders.
      function size(distance: number) {
        const share = random();
        return ((0.02 + share) * (share > 0.97 ? 9 : 1) * (0.4 + distance / 50)).toFixed(4);
      }
      const depth = 240;
      function tick() {
        const initial = seq === 0,
          previous = mid;
        if (!initial) mid = Math.max(depth + 1, mid + Math.round((random() * 2 - 1) * volatility));
        function side(direction: number) {
          const rows: Level[] = [];
          for (let i = 1; i <= depth; i++) {
            const before = previous + i * direction,
              after = mid + i * direction;
            if (!initial && ((before - mid) * direction <= 0 || (before - mid) * direction > depth))
              rows.push([before.toFixed(2), "0"]);
            if (
              initial ||
              i === 1 ||
              (after - previous) * direction <= 0 ||
              (after - previous) * direction > depth ||
              random() < 0.025
            )
              rows.push([after.toFixed(2), size(i)]);
          }
          return rows;
        }
        seq += !initial && skip ? 2 : 1;
        if (!initial) skip = false;
        const frame: Frame = {
          seq,
          kind: initial ? "snapshot" : "delta",
          ts: Date.now(),
          bids: side(-1),
          asks: side(1),
        };
        ws.onmessage?.({ data: JSON.stringify(frame) });
      }
      // Timers can be coarser than an update. Catch up in small bursts, yielding
      // between messages for subscribers and dropping backlog on a slow consumer.
      let next = 0;
      function pump() {
        const deadline = performance.now() + 8;
        let remaining = 32;
        function step() {
          if (!active) return;
          const now = performance.now();
          if (now < next || now >= deadline || remaining === 0) {
            next = Math.max(now, next);
            timer = setTimeout(pump, Math.ceil(next - now));
            return;
          }
          remaining--;
          next += 1000 / rate;
          tick();
          queueMicrotask(step);
        }
        step();
      }
      ws.close = () => {
        active = false;
        clearTimeout(timer);
      };
      function open() {
        if (!active) return;
        ws.onopen?.();
        next = performance.now();
        pump();
      }
      if (latency) timer = setTimeout(open, latency);
      else queueMicrotask(open);
      return ws;
    },
  };
  return {
    options: { adapter, symbol: "DEMO", transport },
    setRate(value) {
      rate = positive(value, "rate");
    },
    setVolatility(value) {
      volatility = positive(value, "volatility");
    },
    setLatency(value) {
      // A longer timer than this would run at once.
      latency = value === 0 ? 0 : Math.min(positive(value, "latency"), 2 ** 31 - 1);
    },
    dropUpdate() {
      skip = true;
    },
  };
}
/** The simulated market under its name before 0.9.0.
 * @deprecated Use `DemoMarket`. Goes in 1.0.0. */
export interface MockFeed extends DemoMarket {
  /** @deprecated Use `dropUpdate`. Goes in 1.0.0. */
  readonly injectGap: () => void;
}
/** @deprecated Use `DemoMarketOptions`. Goes in 1.0.0. */
export type MockFeedOptions = DemoMarketOptions;
/** @deprecated Use `createDemoMarket`. Goes in 1.0.0. */
export function createMockFeed(options?: MockFeedOptions): MockFeed {
  const demo = createDemoMarket(options);
  return { ...demo, injectGap: demo.dropUpdate };
}

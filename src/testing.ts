import {
  defineAdapter,
  type Frame,
  type Transport,
  type OrderBookOptions,
  type Socket,
  type Level,
} from "./index.js";
import { positive } from "./book.js";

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
/** Replay recorded messages through any adapter. `rest` answers every snapshot request, one
 * microtask later. Of the built-in adapters only Binance needs it.
 * @example
 * const replay = createReplay();
 * const book = createOrderBook({
 *   adapter: okx,
 *   symbol: "BTC-USDT",
 *   transport: replay.transport,
 * });
 */
export function createReplay(rest?: unknown): Replay {
  let socket = local();
  return {
    transport: {
      socket: () => {
        socket = local();
        return socket;
      },
      fetch: () => Promise.resolve(rest),
    },
    open: () => socket.onopen?.(),
    send: (message) =>
      socket.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) }),
    disconnect: () => socket.onclose?.(),
  };
}
/** A simulated market and its controls.
 * @example
 * feed.setRate(30);
 * feed.injectGap();
 */
export interface MockFeed {
  /** Pass it to `createOrderBook` or to a hook. */
  readonly options: OrderBookOptions<"MOCK">;
  /** Updates per second, a positive integer. 12 at first. */
  readonly setRate: (rate: number) => void;
  /** Largest price move per update, a positive integer. 2 at first. */
  readonly setVolatility: (ticks: number) => void;
  /** Milliseconds that every connection takes to open, 0 at first. Without it the simulated
   * market connects too fast to see how your app looks while it waits. */
  readonly setLatency: (milliseconds: number) => void;
  /** Lose the next update. The book notices, hides its prices and recovers. */
  readonly injectGap: () => void;
}
/** Simulate a market without a network: 240 levels per side that drift at random. Pass your
 * own random numbers, from 0 up to but not including 1, to get the same market every time. It
 * can look different in another version of depthbook, so do not write its prices into a test.
 * @example
 * const feed = createMockFeed();
 * const book = createOrderBook(feed.options);
 * book.start();
 */
export function createMockFeed(random: () => number = Math.random): MockFeed {
  let rate = 12,
    volatility = 2,
    latency = 0,
    skip = false;
  const adapter = defineAdapter<"MOCK">({
    name: "Simulated",
    connect: () => ({ url: "mock:", parse: (text) => [JSON.parse(text) as Frame] }),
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
    options: { adapter, symbol: "MOCK", transport },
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
    injectGap() {
      skip = true;
    },
  };
}

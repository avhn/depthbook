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
/** Manual single-connection socket. Send recorded JSON objects after opening.
 * @example const replay = createReplay(); book.start(); replay.open(); replay.send(frame);
 */
export interface Replay {
  readonly transport: Transport;
  readonly open: () => void;
  readonly send: (message: unknown) => void;
  readonly disconnect: () => void;
}
/** Build a deterministic transport for any public adapter, optionally with decoded REST data.
 * @example const { transport, open, send } = createReplay(fixture.rest);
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
/** Mutable simulation controls. Rate targets updates per second; volatility is ticks per step.
 * @example feed.setRate(30); feed.injectGap();
 */
export interface MockFeed {
  readonly options: OrderBookOptions<"MOCK">;
  readonly setRate: (rate: number) => void;
  readonly setVolatility: (ticks: number) => void;
  readonly injectGap: () => void;
}
/** Create an offline two-sided random walk with optional seeded randomness.
 * @example const feed=createMockFeed();const book=createOrderBook(feed.options);
 */
export function createMockFeed(random: () => number = Math.random): MockFeed {
  let rate = 12,
    volatility = 2,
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
      const size = () => (0.02 + random() * 1.5).toFixed(4);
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
              rows.push([after.toFixed(2), size()]);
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
      queueMicrotask(() => {
        if (active) {
          ws.onopen?.();
          next = performance.now();
          pump();
        }
      });
      return ws;
    },
  };
  return {
    options: { adapter, symbol: "MOCK", transport },
    setRate(value) {
      rate = positive(value);
    },
    setVolatility(value) {
      volatility = positive(value);
    },
    injectGap() {
      skip = true;
    },
  };
}

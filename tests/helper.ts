import {
  createOrderBook,
  defineAdapter,
  type Feed,
  type Frame,
  type Scheduler,
  type Socket,
  type Transport,
  type OrderBook,
  type OrderBookOptions,
} from "depthbook";
import { createReplay } from "depthbook/testing";

export function clock() {
  let now = 0;
  const tasks = new Set<{ time: number; run: () => void }>();
  function after(ms: number, run: () => void) {
    const task = { time: now + ms, run };
    tasks.add(task);
    return () => {
      tasks.delete(task);
    };
  }
  const scheduler: Scheduler = {
    now: () => now,
    after,
    frame: (run) => after(16, run),
    random: () => 0,
  };
  function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      const next = [...tasks].sort((a, b) => a.time - b.time)[0];
      if (!next || next.time > end) break;
      now = next.time;
      tasks.delete(next);
      next.run();
    }
    // What runs here can let more time pass.
    now = Math.max(now, end);
  }
  return { scheduler, advance, tasks, now: () => now };
}

/** A transport that keeps every socket it opens, because a quiet book has two at a time. */
export function network(fetch: Transport["fetch"] = () => new Promise(() => {})) {
  const sockets: (Socket & { url: string; sent: string[]; closed: boolean })[] = [];
  const transport: Transport = {
    fetch,
    socket(url) {
      const socket = {
        url,
        sent: [] as string[],
        closed: false,
        onopen: null,
        onmessage: null,
        onerror: null,
        onclose: null,
        send(text: string) {
          socket.sent.push(text);
        },
        close() {
          socket.closed = true;
        },
      };
      sockets.push(socket);
      return socket;
    },
  };
  function send(index: number, message: unknown) {
    const data = typeof message === "string" ? message : JSON.stringify(message);
    sockets[index]!.onmessage?.({ data });
  }
  return { transport, sockets, open: (index: number) => sockets[index]!.onopen?.(), send };
}
/** The frames in one message. */
export function read(feed: Feed, text: string) {
  const frames = feed.parse(text);
  if (typeof frames === "string") throw new Error("Expected frames");
  return frames;
}
export const adapter = defineAdapter({
  name: "test",
  connect: () => ({ url: "test", parse: (text: string) => [JSON.parse(text) as Frame] }),
  sequence: (previous, d) => (d.seq === previous + 1 ? "apply" : "gap"),
});
export function frame(seq: number, overrides: Partial<Frame> = {}): Frame {
  return {
    seq,
    ts: 100 + seq,
    kind: seq === 1 ? "snapshot" : "delta",
    bids: [["9", String(seq)]],
    asks: [["11", "1"]],
    ...overrides,
  };
}
/** How long the book waits before every new attempt from now on. */
export function delaysOf(book: OrderBook) {
  const delays: number[] = [];
  book.on("status", (status) => {
    if (status.state === "resyncing") delays.push(status.delayMs);
  });
  return delays;
}

export function setup(options: Partial<OrderBookOptions> = {}) {
  const time = clock(),
    replay = createReplay();
  // Say the type, because TypeScript infers either adapter here, depending on what it saw first.
  const market: OrderBookOptions = {
    adapter,
    symbol: "X",
    scheduler: time.scheduler,
    transport: replay.transport,
    ...options,
  };
  const book = createOrderBook(market);
  function start() {
    book.start();
    replay.open();
  }
  return { ...time, ...replay, book, start };
}

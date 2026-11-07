import {
  createOrderBook,
  defineAdapter,
  type Frame,
  type Scheduler,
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
  const scheduler: Scheduler = { after, frame: (fn) => after(16, fn), random: () => 0 };
  function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      const next = [...tasks].sort((a, b) => a.time - b.time)[0];
      if (!next || next.time > end) break;
      now = next.time;
      tasks.delete(next);
      next.run();
    }
    now = end;
  }
  return { scheduler, advance, tasks };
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
export function setup(options: Partial<OrderBookOptions> = {}) {
  const time = clock(),
    replay = createReplay();
  const book = createOrderBook({
    adapter,
    symbol: "X",
    scheduler: time.scheduler,
    transport: replay.transport,
    ...options,
  });
  function start() {
    book.start();
    replay.open();
  }
  return { ...time, ...replay, book, start };
}

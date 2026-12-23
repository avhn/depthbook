import { expect, jest, test } from "bun:test";
import { createOrderBook } from "depthbook";
import { createDemoMarket } from "depthbook/testing";
import { clock } from "./helper.js";

test("a simulated connection can take a while to open", async () => {
  jest.useFakeTimers();
  const demo = createDemoMarket({ random: () => 0.5 });
  const book = createOrderBook({ ...demo.options, scheduler: clock().scheduler });
  const state = () => book.getSnapshot().status.state;
  try {
    demo.setLatency(500);
    book.start();
    jest.advanceTimersByTime(499);
    expect(state()).toBe("connecting");
    jest.advanceTimersByTime(1);
    expect(state()).toBe("live");
    book.close();
    book.start();
    book.close();
    expect(jest.getTimerCount()).toBe(0);
    demo.setLatency(0);
    book.start();
    await Promise.resolve();
    expect(state()).toBe("live");
    book.close();
    // A timer that is too long for the runtime would fire at once.
    demo.setLatency(2 ** 31);
    book.start();
    jest.advanceTimersByTime(1000);
    expect(state()).toBe("connecting");
    expect(() => demo.setLatency(-1)).toThrow("latency must be a positive integer, got -1");
  } finally {
    book.close();
    jest.useRealTimers();
  }
});

test("the simulated market delivers individual sub-millisecond updates and stops mid-burst", async () => {
  jest.useFakeTimers();
  const demo = createDemoMarket({ random: () => 0.5 });
  demo.setRate(2000);
  const book = createOrderBook({ ...demo.options, scheduler: clock().scheduler });
  try {
    book.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(book.getSnapshot().updates).toBe(1);
    jest.advanceTimersByTime(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(book.getSnapshot()).toMatchObject({ updates: 3, seq: 3 });
    jest.advanceTimersByTime(1);
    book.close();
    await Promise.resolve();
    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(10);
    expect(book.getSnapshot().updates).toBe(4);
  } finally {
    book.close();
    jest.useRealTimers();
  }
});

import { expect, jest, test } from "bun:test";
import { createOrderBook } from "depthbook";
import { createMockFeed } from "depthbook/testing";
import { clock } from "./helper.js";

test("mock feed delivers individual sub-millisecond updates and stops mid-burst", async () => {
  jest.useFakeTimers();
  const feed = createMockFeed(() => 0.5);
  feed.setRate(2000);
  const book = createOrderBook({ ...feed.options, scheduler: clock().scheduler });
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

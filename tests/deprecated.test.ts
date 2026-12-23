// The names from before 0.9.0. They work until 1.0.0, and this file goes with them.
import { expect, jest, test } from "bun:test";
import { createOrderBook } from "depthbook";
import { binance } from "depthbook/binance";
import type { LadderProps, OrderBookLadderProps } from "depthbook/react";
import { createMockFeed, type DemoMarketOptions, type MockFeedOptions } from "depthbook/testing";
import { clock, frame, setup } from "./helper.js";

test("the simulated market still has its old name", async () => {
  jest.useFakeTimers();
  const options: MockFeedOptions = { random: () => 0.5 } satisfies DemoMarketOptions;
  const { options: market, setRate, injectGap } = createMockFeed(options);
  const book = createOrderBook({ ...market, scheduler: clock().scheduler });
  try {
    setRate(1000);
    book.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(book.getSnapshot().status.state).toBe("live");
    injectGap();
    jest.advanceTimersByTime(1);
    expect(book.getSnapshot().status).toMatchObject({ error: { code: "gap" } });
  } finally {
    book.close();
    jest.useRealTimers();
  }
});

test("a delayed attempt is still an event of its own", () => {
  const { book, start, send, disconnect } = setup();
  const heard: string[] = [];
  book.on("status", ({ state }) => heard.push(`status ${state}`));
  book.on("error", ({ code }) => heard.push(`error ${code}`));
  book.on("resync", ({ attempt, delay }) => heard.push(`resync ${attempt} ${delay}`));
  start();
  send(frame(1));
  disconnect();
  expect(heard).toEqual([
    "status connecting",
    "status live",
    "status resyncing",
    "error transport",
    "resync 1 250",
  ]);
});

test("Binance still understands the old name of its pace", () => {
  const pathOf = (options?: Parameters<typeof binance.connect>[1]) =>
    new URL(binance.connect("BTCUSDT", options).url).pathname;
  expect(pathOf()).toBe("/ws/btcusdt@depth@100ms");
  expect(pathOf({ speed: 100 })).toBe("/ws/btcusdt@depth@100ms");
  expect(pathOf({ speed: 1000 })).toBe("/ws/btcusdt@depth");
  expect(pathOf({ updateMs: 1000 })).toBe("/ws/btcusdt@depth");
  expect(pathOf({ speed: 1000, updateMs: 100 })).toBe("/ws/btcusdt@depth@100ms");
});

test("the props of the ladder still have their old name", () => {
  const props: LadderProps = { view: setup().book.getView() } satisfies OrderBookLadderProps;
  expect(props.view.bids).toEqual([]);
});

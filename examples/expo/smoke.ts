import { expect, test } from "bun:test";
import { createRequire } from "node:module";
import { createOrderBook } from "depthbook";
import { useOrderBookConnection, useOrderBookLadder } from "depthbook/react";
import { markets } from "./markets";

test("the headless entry loads without a DOM and shares the app's React", () => {
  expect(typeof document).toBe("undefined");
  expect(typeof useOrderBookConnection).toBe("function");
  expect(typeof useOrderBookLadder).toBe("function");
  const fromHooks = createRequire(import.meta.resolve("depthbook/react"));
  expect(fromHooks.resolve("react")).toBe(createRequire(import.meta.url).resolve("react"));
});

test("the initial market is offline, clears on close and can restart", async () => {
  expect(markets[0].name).toBe("Mock");
  const book = createOrderBook(markets[0].options);
  for (let cycle = 0; cycle < 2; cycle++) {
    try {
      book.start();
      await Promise.resolve();
      expect(book.getSnapshot().status.state).toBe("live");
      const view = book.getView({ levels: 20 });
      expect(view.bids).toHaveLength(20);
      expect(view.asks).toHaveLength(20);
      expect(view.mid).not.toBeNull();
      expect(view.spread).toBeGreaterThan(0);
    } finally {
      book.close();
    }
    expect(book.getView().bids).toHaveLength(0);
    expect(book.getView().mid).toBeNull();
  }
});

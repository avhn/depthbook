import { afterEach, expect, spyOn, test } from "bun:test";
import { act, cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import type { ManualPrices } from "depthbook";
import { OwnMarket, type Follow } from "../examples/recipes/manual.js";

afterEach(cleanup);
const prices: ManualPrices = { bids: [["99", "2"]], asks: [["101", "1"]] };

/** The connection of an app, with one feed per symbol. */
function connection() {
  const feeds = new Map<string, (prices: ManualPrices | null) => void>();
  const follow: Follow = (symbol, onPrices) => {
    feeds.set(symbol, onPrices);
    return () => {
      feeds.delete(symbol);
    };
  };
  const send = (symbol: string, next: ManualPrices | null) => act(() => feeds.get(symbol)!(next));
  return { feeds, follow, send };
}

test("shows prices from a connection of the app, and none when it breaks", () => {
  const { follow, send } = connection();
  render(<OwnMarket symbol="ONE" follow={follow} />);
  expect(screen.getByText("No prices")).toBeDefined();
  send("ONE", {
    bids: [[99, 2]],
    asks: [
      [101, 1],
      [104, 2],
    ],
  });
  expect(screen.getByText("99")).toBeDefined();
  expect(screen.getByText("3 for 309")).toBeDefined();
  send("ONE", null);
  expect(screen.getByText("No prices")).toBeDefined();
});

test("shows no prices after a message that cannot be read, until the next one", () => {
  const { follow, send } = connection();
  render(<OwnMarket symbol="ONE" follow={follow} />);
  send("ONE", prices);
  const log = spyOn(console, "warn").mockImplementation(() => {});
  try {
    send("ONE", { ...prices, bids: [["99", "?"]] });
    expect(log).toHaveBeenCalledTimes(1);
  } finally {
    log.mockRestore();
  }
  expect(screen.getByText("No prices")).toBeDefined();
  send("ONE", prices);
  expect(screen.getByText("99")).toBeDefined();
});

test("shows what tiny prices cost", () => {
  const { follow, send } = connection();
  render(<OwnMarket symbol="ONE" follow={follow} />);
  send("ONE", { bids: [], asks: [[0.00000123, 100]] });
  expect(screen.getByText("100 for 0.000123")).toBeDefined();
});

test("never shows the prices of one symbol or connection under another", () => {
  const { feeds, follow, send } = connection();
  // An effect calls this, so it finds what the first render has put on the page.
  const onPage: boolean[] = [];
  const look: Follow = (symbol, onPrices) => {
    onPage.push(screen.queryByText("99") !== null);
    return follow(symbol, onPrices);
  };
  const { rerender, unmount } = render(<OwnMarket symbol="ONE" follow={look} />);
  send("ONE", prices);
  expect(screen.getByText("99")).toBeDefined();
  rerender(<OwnMarket symbol="TWO" follow={look} />);
  expect(onPage).toEqual([false, false]);
  expect(screen.getByText("No prices")).toBeDefined();
  expect([...feeds.keys()]).toEqual(["TWO"]);
  send("TWO", { bids: [["7", "1"]], asks: [] });
  expect(screen.getByText("7")).toBeDefined();
  const lookAgain: Follow = (symbol, onPrices) => {
    onPage.push(screen.queryByText("7") !== null);
    return follow(symbol, onPrices);
  };
  rerender(<OwnMarket symbol="TWO" follow={lookAgain} />);
  expect(onPage).toEqual([false, false, false]);
  expect(screen.getByText("No prices")).toBeDefined();
  unmount();
  expect(feeds.size).toBe(0);
});

test("a server renders no prices", () => {
  const { follow } = connection();
  expect(renderToString(<OwnMarket symbol="ONE" follow={follow} />)).toContain("No prices");
});

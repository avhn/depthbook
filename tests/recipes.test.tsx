import { afterEach, expect, test } from "bun:test";
import { act, cleanup, render, screen } from "@testing-library/react";
import { createTestMarket } from "depthbook/testing";
import { BestAsk } from "../examples/recipes/price.js";
import { Health } from "../examples/recipes/recovery.js";

afterEach(cleanup);
const prices = { bids: [["99", "2"]], asks: [["101", "1"]] } as const;

test("follows the best ask", () => {
  const market = createTestMarket(prices);
  render(<BestAsk market={market.options} />);
  expect(screen.getByText("101")).toBeDefined();
  act(() => market.set({ asks: [["100", "5"]] }));
  expect(screen.getByText("100")).toBeDefined();
});

test("shows no price while an update is missing", () => {
  const market = createTestMarket(prices);
  render(<BestAsk market={market.options} />);
  act(() => market.fail("gap"));
  expect(screen.getByText("No price")).toBeDefined();
  expect(screen.getByText("Connection lost. Reconnecting, attempt 1.")).toBeDefined();
  act(() => market.recover());
  expect(screen.getByText("101")).toBeDefined();
});

test("explains a refusal, and tries again when asked to", () => {
  const market = createTestMarket(prices);
  // A refusal that nobody listens to is logged.
  market.book.on("error", () => {});
  render(<Health book={market.book} />);
  act(() => market.fail("rejected", "Unknown symbol"));
  expect(screen.getByText("Test TEST: Unknown symbol")).toBeDefined();
  market.recover();
  act(() => screen.getByRole("button").click());
  expect(screen.getByText("Live")).toBeDefined();
});

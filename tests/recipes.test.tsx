import { afterEach, expect, test } from "bun:test";
import { act, cleanup, render } from "@testing-library/react";
import { createOrderBook } from "depthbook";
import { createMockFeed, createReplay } from "depthbook/testing";
import { quotes } from "../examples/recipes/adapter.js";
import { GroupedBid } from "../examples/recipes/selection.js";
import { Health } from "../examples/recipes/recovery.js";
import { clock } from "./helper.js";

afterEach(cleanup);

test("shows a simulated market", async () => {
  const time = clock();
  const feed = createMockFeed(() => 0.5);
  const book = createOrderBook({ ...feed.options, scheduler: time.scheduler });
  const screen = render(<GroupedBid book={book} />);
  await act(async () => {
    book.start();
    await Promise.resolve();
    time.advance(16);
  });
  expect(screen.queryByText("No bids")).toBeNull();
  book.close();
});

function open() {
  const time = clock();
  const replay = createReplay();
  const book = createOrderBook({
    adapter: quotes,
    symbol: "ABC-USD",
    transport: replay.transport,
    scheduler: time.scheduler,
    staleMs: 100,
  });
  const screen = render(
    <>
      <GroupedBid book={book} />
      <Health book={book} />
    </>,
  );
  // The component shows errors. Without a listener, a refusal is also logged.
  book.on("error", () => {});
  book.start();
  replay.open();
  return { time, replay, screen };
}

test("hides the price of a silent feed and says when it tries again", () => {
  const { time, replay, screen } = open();
  act(() => {
    replay.send("snapshot|1|10.02|2");
    replay.send("update|2|10.03|3");
    time.advance(16);
  });
  expect(screen.getByText("5")).toBeDefined();
  act(() => time.advance(100));
  expect(screen.getByText("No bids")).toBeDefined();
  expect(screen.getByText("Connection lost. Next attempt in 1 s.")).toBeDefined();
});

test("explains why a market does not open, and tries again when asked to", () => {
  const { replay, screen } = open();
  act(() => replay.send("error|Unknown symbol"));
  expect(screen.getByText("Example ABC-USD: Unknown symbol")).toBeDefined();
  act(() => screen.getByRole("button").click());
  expect(screen.getByText("Waiting for prices.")).toBeDefined();
});

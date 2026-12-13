import { expect, test } from "bun:test";
import { act, render } from "@testing-library/react";
import { createOrderBook } from "depthbook";
import { createMockFeed, createReplay } from "depthbook/testing";
import { quotes } from "../examples/recipes/adapter.js";
import { GroupedBid } from "../examples/recipes/selection.js";
import { Health } from "../examples/recipes/recovery.js";
import { clock } from "./helper.js";

test("mock quote without a network connection", async () => {
  const time = clock();
  const mock = createMockFeed(() => 0.5);
  const book = createOrderBook({ ...mock.options, scheduler: time.scheduler });
  const ui = render(<GroupedBid book={book} />);
  try {
    await act(async () => {
      book.start();
      await Promise.resolve();
      time.advance(16);
    });
    expect(ui.getByText("0.7700")).toBeDefined();
  } finally {
    ui.unmount();
    book.close();
  }
});

test("manual replay clears the quote on timeout and reports the retry", () => {
  const time = clock();
  const replay = createReplay();
  const book = createOrderBook({
    adapter: quotes,
    symbol: "ABC-USD",
    transport: replay.transport,
    scheduler: time.scheduler,
    staleMs: 100,
  });
  const ui = render(
    <>
      <GroupedBid book={book} />
      <Health book={book} />
    </>,
  );
  try {
    act(() => {
      book.start();
      replay.open();
      replay.send("snapshot|1|10.02|2");
      replay.send("update|2|10.03|3");
      time.advance(16);
    });
    expect(ui.getByText("5")).toBeDefined();
    act(() => time.advance(100));
    expect(ui.getByText("No bids")).toBeDefined();
    expect(ui.getByText("stale: retry in 250 ms")).toBeDefined();
  } finally {
    ui.unmount();
    book.close();
  }
});

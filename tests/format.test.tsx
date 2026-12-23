import { expect, test, afterEach } from "bun:test";
import { render, renderHook, cleanup, act } from "@testing-library/react";
import {
  createLadderFormat,
  OrderBookLadder,
  useOrderBook,
  useOrderBookLadder,
} from "depthbook/react";
import { createReplay } from "depthbook/testing";
import { binance } from "depthbook/binance";
import { setup, clock, frame, adapter } from "./helper.js";

afterEach(cleanup);
test("inline socket factories do not schedule renders or reconnect on every notification", () => {
  const replay = createReplay(),
    time = clock();
  let connections = 0;
  function factory(url: string) {
    connections++;
    return replay.transport.socket!(url);
  }
  const hook = renderHook(() =>
    useOrderBook({
      adapter,
      symbol: "X",
      scheduler: time.scheduler,
      transport: { socket: (url) => factory(url) },
    }),
  );
  hook.rerender();
  act(() => {
    replay.open();
    replay.send(frame(1));
    time.advance(16);
  });
  act(() => {
    replay.send(frame(2));
    time.advance(16);
  });
  expect(hook.result.current.bids[0]?.size).toBe("2");
  expect(connections).toBe(1);
});
test("a connection that is still opening keeps its REST loader when the component renders again", async () => {
  const time = clock(),
    replay = createReplay();
  const calls: number[] = [];
  const hook = renderHook(
    (id: number) =>
      useOrderBook({
        adapter: binance,
        symbol: "BTCUSDT",
        scheduler: time.scheduler,
        transport: {
          socket: (url) => replay.transport.socket!(url),
          fetch: () => {
            calls.push(id);
            return Promise.resolve({ lastUpdateId: id, bids: [["10", "2"]], asks: [] });
          },
        },
      }),
    { initialProps: 1 },
  );
  hook.rerender(2);
  await act(async () => {
    replay.open();
    replay.send({ e: "depthUpdate", s: "BTCUSDT", E: 1, U: 2, u: 2, b: [], a: [] });
    await Promise.resolve();
    time.advance(16);
  });
  expect(calls).toEqual([1]);
  expect(hook.result.current.bids[0]?.price).toBe("10");
});
test("fixed columns infer scale from both sides without mutating prices, quantities or keys", () => {
  const { book, start, send } = setup();
  start();
  send(
    frame(1, {
      bids: [
        ["47184.3", "0.787"],
        ["47184.18", "0.796"],
      ],
      asks: [["47185", "2.0210"]],
    }),
  );
  const view = book.getView(),
    format = createLadderFormat(view);
  const { result } = renderHook(() => useOrderBookLadder(book, format));
  expect(
    result.current.bids.map((row) => [row.displayPrice, row.displaySize, row.displayTotal]),
  ).toEqual([
    ["47184.30", "0.787", "0.787"],
    ["47184.18", "0.796", "1.583"],
  ]);
  expect(result.current.asks[0]?.displayPrice).toBe("47185.00");
  expect(result.current.bids[0]?.key).toBe("bid:47184.3");
  expect(view.bids[0]?.price).toBe("47184.3");
  const root = render(<OrderBookLadder view={view} {...format} />);
  expect(root.getByText("47184.30").title).toBe("47184.3");
  expect(root.getByText("1.583")).toBeDefined();
  root.rerender(
    <OrderBookLadder view={view} formatPrice={(p) => `$${p}`} formatSize={(v) => `${v} BTC`} />,
  );
  expect(root.getByText("$47184.3")).toBeDefined();
  expect(root.getAllByText("0.787 BTC")).toHaveLength(2);
});
test("zeros that an exchange appends to every number are left out", () => {
  const { book, start, send } = setup();
  start();
  send(
    frame(1, {
      bids: [["97000.10000000", "0.50000000"]],
      asks: [
        ["97000.25000000", "1.00000000"],
        ["97001", "20.00000000"],
      ],
    }),
  );
  const format = createLadderFormat(book.getView());
  expect(["97000.10000000", "97001"].map(format.formatPrice)).toEqual(["97000.10", "97001.00"]);
  expect(["20.00000000", 1.5].map(format.formatSize)).toEqual(["20.0", "1.5"]);
});
test("a spread keeps its decimals when the rows need none", () => {
  const view = setup().book.getView();
  const spread = "0.010";
  expect(createLadderFormat(view).formatPrice(spread)).toBe("0.01");
  expect(createLadderFormat(view, { price: 0 }).formatPrice(spread)).toBe("0");
});
test("a size and a total of the same amount are rounded the same way", () => {
  const view = { bids: [], asks: [], mid: null, spread: null, maxTotal: 0, imbalance: 0 };
  const { formatSize } = createLadderFormat(view, { size: 2 });
  // As a binary number, 1.005 is a little less than that.
  for (const [size, total, text] of [
    ["1.005", 1.005, "1.01"],
    ["0.0000001", 1e-7, "0.00"],
    ["1000000000000000000000", 1e21, "1000000000000000000000.00"],
  ] as const) {
    expect([formatSize(size), formatSize(total)]).toEqual([text, text]);
  }
  expect(formatSize(Infinity)).toBe("Infinity");
});

test("explicit decimal rounding handles carry and exact large wire values", () => {
  const view = setup().book.getView();
  const fmt = createLadderFormat(view, { price: 2, size: 0 });
  expect(fmt.formatPrice("9007199254740993.105")).toBe("9007199254740993.11");
  expect(fmt.formatPrice("9.999")).toBe("10.00");
  expect(fmt.formatSize("0.5")).toBe("1");
  // When a bid is above an ask, the spread is negative.
  const spreads = ["-0.015", "-1.235", "-0.054", "-12.3"].map(fmt.formatPrice);
  expect(spreads).toEqual(["-0.02", "-1.24", "-0.05", "-12.30"]);
  for (const size of [1.1, -1, 101, NaN])
    expect(() => createLadderFormat(view, { size })).toThrow(RangeError);
});

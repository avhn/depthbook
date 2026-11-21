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
test("a pending open uses the latest committed inline REST loader without reconnecting", async () => {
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
    replay.send({ e: "depthUpdate", s: "BTCUSDT", E: 1, U: 3, u: 3, b: [], a: [] });
    await Promise.resolve();
    time.advance(16);
  });
  expect(calls).toEqual([2]);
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
    ["47184.30", "0.7870", "0.7870"],
    ["47184.18", "0.7960", "1.5830"],
  ]);
  expect(result.current.asks[0]?.displayPrice).toBe("47185.00");
  expect(result.current.bids[0]?.key).toBe("bid:47184.3");
  expect(view.bids[0]?.price).toBe("47184.3");
  const root = render(<OrderBookLadder view={view} {...format} />);
  expect(root.getByText("47184.30").title).toBe("47184.3");
  expect(root.getByText("1.5830")).toBeDefined();
  root.rerender(
    <OrderBookLadder view={view} formatPrice={(p) => `$${p}`} formatSize={(v) => `${v} BTC`} />,
  );
  expect(root.getByText("$47184.3")).toBeDefined();
  expect(root.getAllByText("0.787 BTC")).toHaveLength(2);
});
test("explicit decimal rounding handles carry and exact large wire values", () => {
  const view = setup().book.getView();
  const fmt = createLadderFormat(view, { price: 2, size: 0 });
  expect(fmt.formatPrice("9007199254740993.105")).toBe("9007199254740993.11");
  expect(fmt.formatPrice("9.999")).toBe("10.00");
  expect(fmt.formatSize("0.5")).toBe("1");
  for (const size of [1.1, -1, 101, NaN])
    expect(() => createLadderFormat(view, { size })).toThrow(RangeError);
});

import { afterEach, expect, test } from "bun:test";
import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import {
  DepthChart,
  OrderBookLadder,
  SyncStatusBadge,
  useOrderBook,
  useOrderBookLadder,
} from "depthbook/react";
import { createReplay } from "depthbook/testing";
import { Market } from "../examples/ladder.js";
import { adapter, clock, frame, setup } from "./helper.js";

afterEach(cleanup);
test("selector suppresses renders while mid stays unchanged and leaves borrowed books open", () => {
  const { start, book, send, advance } = setup();
  start();
  send(frame(1));
  advance(16);
  let renders = 0;
  const hook = renderHook(() => {
    renders++;
    return useOrderBook(book, {}, (view) => view.mid);
  });
  expect(hook.result.current).toBe(10);
  act(() => {
    send(frame(2));
    advance(16);
  });
  expect(renders).toBe(1);
  act(() => {
    send(frame(3, { bids: [["10", "3"]] }));
    advance(16);
  });
  expect(hook.result.current).toBe(10.5);
  expect(renders).toBe(2);
  hook.unmount();
  expect(book.getSnapshot().status.state).toBe("live");
});
test("options hook owns its socket, reuses inline literals and disposes on symbol changes", async () => {
  const time = clock(),
    replay = createReplay();
  let sockets = 0,
    closed = 0;
  const socket = (url: string) => {
    sockets++;
    const ws = replay.transport.socket!(url);
    ws.close = () => closed++;
    return ws;
  };
  const hook = renderHook(
    (symbol: string) =>
      useOrderBook(
        { adapter, symbol, scheduler: time.scheduler, transport: { socket }, adapterOptions: {} },
        { levels: 2 },
      ),
    { initialProps: "X" },
  );
  act(() => {
    replay.open();
    replay.send(frame(1));
    time.advance(16);
  });
  expect(hook.result.current.bids[0]?.price).toBe("9");
  hook.rerender("X");
  expect(sockets).toBe(1);
  hook.rerender("Y");
  expect(closed).toBe(1);
  expect(sockets).toBe(2);
  hook.unmount();
  await act(async () => {});
  expect(closed).toBe(2);
});
test("headless rows expose stable price identities and prop getters", () => {
  const { book, start, send } = setup();
  start();
  send(frame(1));
  const { result } = renderHook(() => useOrderBookLadder(book));
  const row = result.current.bids[0]!;
  expect(row.key).toBe("bid:9");
  expect(row.fraction).toBe(1);
  expect(result.current.getRowProps(row)).toEqual({
    role: "row",
    "data-side": "bid",
    "data-price": "9",
  });
});
test("virtualized tables expose full row counts, keyboard navigation and change flash", () => {
  const { book, start, send } = setup();
  start();
  send(frame(1, { bids: Array.from({ length: 200 }, (_, i) => [String(i + 1), "1"]) }));
  const ui = () => (
    <OrderBookLadder view={book.getView({ levels: 200 })} height={100} rowHeight={20} />
  );
  const root = render(ui());
  const table = root.getByRole("table", { name: "Bids" });
  expect(table.getAttribute("aria-rowcount")).toBe("201");
  expect(table.querySelectorAll("[role=row]").length).toBeLessThan(16);
  const group = root.getByRole("rowgroup", { name: "Bids levels" });
  group.focus();
  expect(document.activeElement).toBe(group);
  fireEvent.keyDown(group, { key: "End" });
  expect(group.querySelector('[data-price="1"]')).not.toBeNull();
  fireEvent.keyDown(group, { key: "Home" });
  const row = group.querySelector('[data-price="200"]');
  send(frame(2, { bids: [["200", "2"]] }));
  root.rerender(ui());
  expect(group.querySelector('[data-price="200"]')).toBe(row);
  expect(row?.classList.contains("db-changed")).toBe(true);
});
test("server rendering is inert for owned options, chart and badge include text alternatives", () => {
  const html = renderToString(<Market />);
  expect(html).toContain('aria-label="Bids"');
  const { book, start, send } = setup();
  start();
  send(frame(1));
  const output = renderToString(
    <>
      <DepthChart view={book.getView()} />
      <SyncStatusBadge status={book.getSnapshot().status} />
    </>,
  );
  expect(output).toContain("1 bids totaling 1");
  expect(output).toContain("live");
});
test("chart repaints on resize, scales for pixel density and removes its window listener", () => {
  const { book, start, send } = setup();
  start();
  send(frame(1));
  const proto = HTMLCanvasElement.prototype,
    original = Object.getOwnPropertyDescriptor(proto, "getContext");
  let draws = 0;
  const noop = () => {};
  Object.defineProperty(proto, "getContext", {
    configurable: true,
    value: () => ({
      setTransform() {
        draws++;
      },
      clearRect: noop,
      beginPath: noop,
      lineTo: noop,
      moveTo: noop,
      stroke: noop,
      closePath: noop,
      fill: noop,
    }),
  });
  try {
    const root = render(<DepthChart view={book.getView()} height={120} />);
    const canvas = root.getByRole("img");
    expect(canvas.getAttribute("height")).toBe(String(120 * window.devicePixelRatio));
    window.dispatchEvent(new Event("resize"));
    expect(draws).toBe(2);
    root.unmount();
    window.dispatchEvent(new Event("resize"));
    expect(draws).toBe(2);
  } finally {
    if (original) Object.defineProperty(proto, "getContext", original);
    else Reflect.deleteProperty(proto, "getContext");
  }
});

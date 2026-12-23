import { afterEach, expect, spyOn, test } from "bun:test";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { lazy, StrictMode, Suspense, useEffect, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { BookError, createOrderBook, type OrderBook, type OrderBookOptions } from "depthbook";
import { binance } from "depthbook/binance";
import {
  type BookInput,
  OrderBookLadder,
  SyncStatusBadge,
  useOrderBook,
  useOrderBookConnection,
  useOrderBookLadder,
  useOrderBookStatus,
} from "depthbook/react";
import { adapter, clock, frame, network, setup } from "./helper.js";

afterEach(cleanup);

/** Everything a component needs to open a connection, and a way to look at it. */
function market(options: Partial<Pick<OrderBookOptions, "adapter" | "symbol">> = {}) {
  const time = clock();
  const net = network();
  /** The functions are new every time, like those that somebody writes inline. */
  const settings = (symbol = "X"): OrderBookOptions => ({
    adapter,
    symbol,
    adapterOptions: {},
    scheduler: time.scheduler,
    transport: { socket: (url) => net.transport.socket!(url) },
    ...options,
  });
  const closed = () => net.sockets.map((socket) => socket.closed);
  return { ...time, ...net, settings, closed };
}

/** Closing waits for a moment, in case the same component mounts again. */
const settle = () => act(async () => {});

function Price({ book }: { book: OrderBook }) {
  const price = useOrderBook(book, {}, (view) => view.bids[0]?.price);
  return <p>{price ?? "No price"}</p>;
}

test("one connection feeds several components, and its owner does not render with the prices", async () => {
  const { settings, sockets, open, send, advance, closed } = market();
  let renders = 0;
  function Status({ book }: { book: OrderBook }) {
    return <SyncStatusBadge status={useOrderBookStatus(book)} />;
  }
  function Market() {
    renders++;
    const book = useOrderBookConnection(settings());
    return (
      <>
        <Price book={book} />
        <Price book={book} />
        <Status book={book} />
      </>
    );
  }
  const screen = render(<Market />);
  expect(sockets).toHaveLength(1);
  expect(screen.getByRole("status").textContent).toBe("connecting");
  act(() => {
    open(0);
    send(0, frame(1));
    advance(16);
  });
  expect(screen.getByRole("status").textContent).toBe("live");
  expect(screen.getAllByText("9")).toHaveLength(2);
  act(() => {
    send(0, frame(2, { bids: [["10", "1"]] }));
    advance(16);
  });
  expect(screen.getAllByText("10")).toHaveLength(2);
  expect(renders).toBe(1);
  screen.unmount();
  await settle();
  expect(closed()).toEqual([true]);
});

test("a component that only shows the status does not render with the prices", () => {
  const { book, start, send, advance, disconnect } = setup();
  let renders = 0;
  const hook = renderHook(() => {
    renders++;
    return useOrderBookStatus(book);
  });
  expect(hook.result.current).toBe(book.getSnapshot().status);
  act(() => {
    start();
    send(frame(1));
    advance(16);
  });
  expect(hook.result.current.state).toBe("live");
  const before = renders;
  act(() => {
    send(frame(2));
    advance(16);
  });
  expect(renders).toBe(before);
  // The end of the prices is known at once, without waiting for the next frame.
  act(() => disconnect());
  expect(hook.result.current).toMatchObject({ state: "resyncing", error: { code: "transport" } });
});

test("equal options keep the connection, however often a component renders", async () => {
  const { settings, sockets } = market();
  const hook = renderHook(() => useOrderBookConnection(settings()));
  const book = hook.result.current;
  for (let count = 0; count < 3; count++) hook.rerender();
  await settle();
  expect(hook.result.current).toBe(book);
  expect(sockets).toHaveLength(1);
  expect(book.start).toBeInstanceOf(Function);
});

test("lists and objects in the adapter options count by their values", async () => {
  const { settings, sockets } = market();
  const nested = (channel: string) => ({
    ...settings(),
    adapterOptions: { channels: [channel, "trades"], range: { from: 0, to: undefined } },
  });
  const hook = renderHook(({ channel }) => useOrderBookConnection(nested(channel)), {
    initialProps: { channel: "books" },
  });
  const book = hook.result.current;
  hook.rerender({ channel: "books" });
  expect(hook.result.current).toBe(book);
  hook.rerender({ channel: "books5" });
  expect(hook.result.current).not.toBe(book);
  await settle();
  expect(sockets).toHaveLength(2);
});

test("an adapter option can have the name of something that every object inherits", () => {
  const { settings } = market();
  const initialProps: object = { constructor: Object };
  const hook = renderHook(
    (adapterOptions) => useOrderBookConnection({ ...settings(), adapterOptions }),
    { initialProps },
  );
  const book = hook.result.current;
  hook.rerender({ depth: 25 });
  expect(hook.result.current).not.toBe(book);
});

test("an adapter option named by a symbol is a setting, too", () => {
  const channel = Symbol("channel");
  const { settings } = market();
  const hook = renderHook(
    ({ name }) => useOrderBookConnection({ ...settings(), adapterOptions: { [channel]: name } }),
    { initialProps: { name: "spot" } },
  );
  const book = hook.result.current;
  hook.rerender({ name: "spot" });
  expect(hook.result.current).toBe(book);
  hook.rerender({ name: "futures" });
  expect(hook.result.current).not.toBe(book);
});

test("an adapter option of another kind is another setting", () => {
  const { settings } = market();
  const hook = renderHook(
    ({ channels }: { channels: object }) =>
      useOrderBookConnection({ ...settings(), adapterOptions: { channels } }),
    { initialProps: { channels: [] as object } },
  );
  const book = hook.result.current;
  hook.rerender({ channels: {} });
  const other = hook.result.current;
  expect(other).not.toBe(book);
  hook.rerender({ channels: [undefined] });
  expect(hook.result.current).not.toBe(other);
  hook.rerender({ channels: [] });
  const list = hook.result.current;
  hook.rerender({ channels: [undefined] });
  expect(hook.result.current).not.toBe(list);
  hook.rerender({ channels: { spot: undefined } });
  const named = hook.result.current;
  hook.rerender({ channels: { futures: undefined } });
  const renamed = hook.result.current;
  expect(renamed).not.toBe(named);
  hook.rerender({ channels: {} });
  expect(hook.result.current).not.toBe(renamed);
  // Nobody can tell what is inside of any other object, so two of them are never the same.
  const books = new Set([other]);
  for (const channels of [new Set(["books"]), new Set(["trades"])]) {
    hook.rerender({ channels });
    books.add(hook.result.current);
  }
  expect(books.size).toBe(3);
});

test("the component that opens a connection can also log its errors", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  const errors: string[] = [];
  const { settings } = market({ adapter: binance, symbol: "btcusdt" });
  renderHook(() => {
    const book = useOrderBookConnection(settings("btcusdt"));
    // This effect runs after the one that starts the book.
    useEffect(() => book.on("error", ({ message }) => errors.push(message)), [book]);
  });
  await settle();
  expect(errors).toEqual(["Binance btcusdt: Expected a symbol such as BTCUSDT"]);
  expect(log).not.toHaveBeenCalled();
  log.mockRestore();
});

test("StrictMode does not repeat a request that was refused at once", async () => {
  const { settings } = market();
  let attempts = 0;
  function socket(): never {
    attempts++;
    throw new BookError("rejected", "No sockets here");
  }
  const log = spyOn(console, "error").mockImplementation(() => {});
  const hook = renderHook(() => useOrderBookConnection({ ...settings(), transport: { socket } }), {
    wrapper: StrictMode,
  });
  await settle();
  expect(hook.result.current.getSnapshot().status.state).toBe("error");
  expect(attempts).toBe(1);
  hook.result.current.start();
  expect(attempts).toBe(2);
  log.mockRestore();
});

test("a setting that is undefined is the same as one that is missing", async () => {
  const { settings, sockets } = market();
  const unset = { staleMs: undefined, depthLimit: undefined, intervalMs: undefined };
  const hook = renderHook((options: OrderBookOptions) => useOrderBookConnection(options), {
    initialProps: settings(),
  });
  const book = hook.result.current;
  hook.rerender({ ...settings(), ...unset, adapterOptions: undefined });
  await settle();
  expect(hook.result.current).toBe(book);
  expect(sockets).toHaveLength(1);
});

for (const [name, change] of [
  ["symbol", { symbol: "Y" }],
  ["adapter", { adapter: { ...adapter } }],
  ["adapter option", { adapterOptions: { depth: 5 } }],
  ["deadline", { staleMs: 5 }],
  ["interval", { intervalMs: 5 }],
  ["depth", { depthLimit: 5 }],
] as [string, Partial<OrderBookOptions>][])
  test(`another ${name} is another connection`, async () => {
    const { settings, sockets, closed } = market();
    const hook = renderHook((options: OrderBookOptions) => useOrderBookConnection(options), {
      initialProps: settings(),
    });
    const book = hook.result.current;
    hook.rerender({ ...settings(), ...change });
    expect(hook.result.current).not.toBe(book);
    // The old connection does not have to wait, because its book cannot come back.
    expect(closed()).toEqual([true, false]);
    await settle();
    expect(sockets).toHaveLength(2);
    expect(closed()).toEqual([true, false]);
  });

test("taking a setting away is another connection", async () => {
  const { settings, sockets } = market();
  const impatient: OrderBookOptions = { ...settings(), staleMs: 5000 };
  const hook = renderHook((options: OrderBookOptions) => useOrderBookConnection(options), {
    initialProps: impatient,
  });
  const book = hook.result.current;
  hook.rerender(settings());
  expect(hook.result.current).not.toBe(book);
  await settle();
  expect(sockets).toHaveLength(2);
});

test("a transport for something else is another connection", async () => {
  const { settings, sockets } = market();
  const { socket } = settings().transport!;
  const fetch = () => Promise.resolve();
  const transports = [{ socket }, { socket, fetch }, { socket: undefined, fetch }];
  // Without a socket of its own the last one would use the real network.
  const log = spyOn(console, "error").mockImplementation(() => {});
  const { WebSocket } = globalThis;
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: undefined });
  try {
    const hook = renderHook(
      (transport: OrderBookOptions["transport"]) =>
        useOrderBookConnection({ ...settings(), transport }),
      { initialProps: transports[0] },
    );
    const books = new Set([hook.result.current]);
    for (const transport of transports) {
      hook.rerender(transport);
      hook.rerender({ ...transport });
      books.add(hook.result.current);
    }
    await settle();
    expect(books.size).toBe(3);
    expect(sockets).toHaveLength(2);
    expect(hook.result.current.getSnapshot().status.state).toBe("error");
  } finally {
    Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: WebSocket });
    log.mockRestore();
  }
});

test("a book that carries its market along is still a book", () => {
  const { settings, sockets, open, send, advance } = market();
  const book = createOrderBook(settings());
  book.start();
  open(0);
  send(0, frame(1));
  advance(16);
  const { result } = renderHook(() => useOrderBook({ ...settings(), ...book }));
  expect(result.current.bids[0]?.price).toBe("9");
  expect(sockets).toHaveLength(1);
  book.close();
});

test("a component that switches from options to a book closes its connection", async () => {
  const { settings, sockets, closed } = market();
  const { book } = setup();
  const hook = renderHook((input: BookInput) => useOrderBook(input), {
    initialProps: settings() as BookInput,
  });
  hook.rerender(book);
  expect(closed()).toEqual([true]);
  hook.rerender(settings());
  expect(closed()).toEqual([true, false]);
  hook.unmount();
  await settle();
  expect(sockets).toHaveLength(2);
  expect(closed()).toEqual([true, true]);
  expect(book.getSnapshot().status.state).toBe("idle");
});

test("the prices of one market are never shown under the name of another", () => {
  const { settings, open, send, advance } = market();
  const seen: string[] = [];
  function Market({ symbol }: { symbol: string }) {
    const view = useOrderBook(settings(symbol));
    seen.push(`${symbol} ${view.bids[0]?.price ?? "empty"}`);
    return null;
  }
  const screen = render(<Market symbol="X" />);
  act(() => {
    open(0);
    send(0, frame(1));
    advance(16);
  });
  screen.rerender(<Market symbol="Y" />);
  expect(new Set(seen)).toEqual(new Set(["X empty", "X 9", "Y empty"]));
});

test("StrictMode mounts twice and connects once", async () => {
  const { settings, sockets, closed } = market();
  const screen = render(<Owner settings={settings} />, { wrapper: StrictMode });
  await settle();
  expect(sockets).toHaveLength(1);
  expect(closed()).toEqual([false]);
  screen.unmount();
  await settle();
  expect(closed()).toEqual([true]);
});

function Owner({
  settings,
  symbol = "X",
}: {
  settings: (symbol: string) => OrderBookOptions;
  symbol?: string;
}) {
  return <Price book={useOrderBookConnection(settings(symbol))} />;
}

test("a component that never mounts opens nothing", async () => {
  const { settings, sockets } = market();
  const Never = lazy(() => new Promise<never>(() => {}));
  function Blocked() {
    useOrderBookConnection(settings());
    return <Never />;
  }
  const screen = render(
    <Suspense fallback="Loading">
      <Blocked />
    </Suspense>,
  );
  await settle();
  expect(screen.getByText("Loading")).toBeDefined();
  expect(sockets).toEqual([]);
});

test("a refused market stays refused until somebody starts it again", async () => {
  const { settings, sockets } = market({
    adapter: {
      ...adapter,
      connect: (symbol) => ({
        ...adapter.connect(symbol),
        parse() {
          throw new BookError("rejected", "Unknown symbol");
        },
      }),
    },
  });
  const log = spyOn(console, "error").mockImplementation(() => {});
  function Market() {
    const [, render] = useState(0);
    const book = useOrderBookConnection(settings());
    const status = useOrderBookStatus(book);
    return (
      <>
        <button onClick={() => render((count) => count + 1)}>Render</button>
        {status.state === "error" && <button onClick={book.start}>{status.error.message}</button>}
      </>
    );
  }
  try {
    const screen = render(<Market />);
    act(() => {
      sockets[0]!.onopen?.();
      sockets[0]!.onmessage?.({ data: "?" });
    });
    act(() => screen.getByText("Render").click());
    await settle();
    expect(sockets).toHaveLength(1);
    act(() => screen.getByText("test X: Unknown symbol").click());
    expect(sockets).toHaveLength(2);
    expect(screen.queryByText("test X: Unknown symbol")).toBeNull();
  } finally {
    log.mockRestore();
  }
});

test("the next connection uses the functions of the latest render", () => {
  const { settings, sockets, open, advance } = market({ adapter: binance });
  const used: string[] = [];
  const from = (render: string): OrderBookOptions => ({
    ...settings("BTCUSDT"),
    transport: {
      socket(url) {
        used.push(`${render} socket`);
        return settings().transport!.socket!(url);
      },
      fetch() {
        used.push(`${render} snapshot`);
        return new Promise(() => {});
      },
    },
  });
  const hook = renderHook((options: OrderBookOptions) => useOrderBookConnection(options), {
    initialProps: from("first"),
  });
  hook.rerender(from("second"));
  // Two sources can disagree, so one connection does not mix them.
  open(0);
  expect(used).toEqual(["first socket", "first snapshot"]);
  act(() => {
    sockets[0]!.onclose?.();
    advance(1000);
  });
  open(1);
  expect(used.slice(2)).toEqual(["second socket", "second snapshot"]);
});

test("a request without a socket of its own uses the functions of the latest render", () => {
  const native = globalThis.WebSocket;
  const sockets: { onopen?: () => void; close: () => void }[] = [];
  // The type of the browser's class says more than this test needs.
  globalThis.WebSocket = class {
    constructor() {
      const socket = { close() {} };
      sockets.push(socket);
      return socket;
    }
  } as unknown as typeof WebSocket;
  try {
    const used: string[] = [];
    const from = (render: string): OrderBookOptions => ({
      adapter: binance,
      symbol: "BTCUSDT",
      scheduler,
      transport: {
        fetch() {
          used.push(render);
          return new Promise(() => {});
        },
      },
    });
    const { scheduler } = clock();
    const hook = renderHook((options: OrderBookOptions) => useOrderBookConnection(options), {
      initialProps: from("first"),
    });
    hook.rerender(from("second"));
    sockets[0]!.onopen?.();
    expect(used).toEqual(["second"]);
  } finally {
    globalThis.WebSocket = native;
  }
});

test("a page that was rendered on a server takes over a live book without a mismatch", async () => {
  const { book, start, send, advance } = setup();
  start();
  send(frame(1));
  advance(16);
  function Page() {
    const status = useOrderBookStatus(book);
    const model = useOrderBookLadder(book);
    // A selector may return a new object each time.
    const best = useOrderBook(book, {}, (view) => ({ price: view.bids[0]?.price }));
    return (
      <>
        <SyncStatusBadge status={status} />
        <OrderBookLadder view={useOrderBook(book)} />
        <p>
          {model.bids.length} bids, best {best.price ?? "unknown"}
        </p>
      </>
    );
  }
  const html = renderToString(<Page />);
  expect(html).toContain("idle");
  expect(html).not.toContain("live");
  const container = document.createElement("div");
  container.innerHTML = html;
  const problems: unknown[] = [];
  const log = spyOn(console, "error").mockImplementation((...values) => {
    problems.push(values);
  });
  try {
    const root = await act(() =>
      hydrateRoot(container, <Page />, { onRecoverableError: (error) => problems.push(error) }),
    );
    expect(problems).toEqual([]);
    expect(container.querySelector("[role=status]")?.textContent).toBe("live");
    expect(container.querySelector("p")?.textContent).toBe("1 bids, best 9");
    act(() => root.unmount());
  } finally {
    log.mockRestore();
  }
});

test("a server refuses the same view options as a browser", () => {
  const { book } = setup();
  function Page() {
    return <OrderBookLadder view={useOrderBook(book, { levels: 0 })} />;
  }
  expect(() => renderToString(<Page />)).toThrow("levels");
});

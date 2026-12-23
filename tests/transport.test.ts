import { afterEach, expect, test } from "bun:test";
import { BookError, createOrderBook, type Socket } from "depthbook";
import { binance } from "depthbook/binance";
import { okx } from "depthbook/okx";
import { clock, network } from "./helper.js";

const natives = ["WebSocket", "fetch"].map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)!] as const,
);
afterEach(() => {
  for (const [name, descriptor] of natives) Object.defineProperty(globalThis, name, descriptor);
});

/** Only the host, because the rest of an address can hold a key. */
function requestFailed(reason: string) {
  return `Binance BTCUSDT: Snapshot request to data-api.binance.vision failed: ${reason}`;
}

/** Stand in for the browser's own WebSocket and fetch until the test ends. */
function stubBrowser() {
  const browser = {
    sockets: [] as Socket[],
    sent: [] as string[],
    closed: 0,
    requests: [] as RequestInit[],
    answer: () => Promise.resolve(Response.json({ lastUpdateId: 10, bids: [], asks: [] })),
  };
  class StubSocket implements Socket {
    onopen = null;
    onerror = null;
    onclose = null;
    onmessage = null;
    constructor() {
      browser.sockets.push(this);
    }
    send(text: string) {
      browser.sent.push(text);
    }
    close() {
      browser.closed++;
    }
  }
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: StubSocket });
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    value: (_url: string, init: RequestInit) => {
      browser.requests.push(init);
      return browser.answer();
    },
  });
  return browser;
}
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("the default network sends no credentials, aborts old requests and closes native sockets", async () => {
  const browser = stubBrowser();
  const { sockets, requests } = browser;
  const time = clock();
  const book = createOrderBook({ adapter: binance, symbol: "BTCUSDT", scheduler: time.scheduler });
  const other = createOrderBook({ adapter: okx, symbol: "BTC-USDT", scheduler: time.scheduler });
  book.start();
  sockets[0]!.onopen?.();
  sockets[0]!.onmessage?.({
    data: JSON.stringify({ e: "depthUpdate", s: "BTCUSDT", E: 1, U: 11, u: 11, b: [], a: [] }),
  });
  await settle();
  expect(book.getSnapshot().status.state).toBe("live");
  expect(requests[0]?.credentials).toBe("omit");
  sockets[0]!.onclose?.();
  expect(requests[0]?.signal?.aborted).toBe(true);
  time.advance(250);
  other.start();
  sockets[2]!.onopen?.();
  expect(browser.sent).toEqual([...okx.connect("BTC-USDT").subscribe!]);
  sockets[2]!.onerror?.();
  expect(browser.closed).toBe(2);
  book.close();
  other.close();
  expect(browser.closed).toBe(3);
});

for (const [name, answer, state, code, message] of [
  [
    "an unknown symbol",
    () => new Response('{"code":-1121,"msg":"Invalid symbol."}', { status: 400 }),
    "error",
    "rejected",
    'HTTP 400 {"code":-1121,"msg":"Invalid symbol."}',
  ],
  ["a missing page", () => new Response("", { status: 404 }), "error", "rejected", "HTTP 404"],
  [
    "a rate limit",
    () => new Response('{"code":-1003,"msg":"Too much request weight"}', { status: 429 }),
    "resyncing",
    "transport",
    "HTTP 429",
  ],
  [
    "a simulated answer without headers",
    () => ({ ok: false, status: 404, text: () => Promise.resolve("Not here") }) as Response,
    "error",
    "rejected",
    "HTTP 404 Not here",
  ],
  [
    "a request the browser blocked",
    () => {
      throw new TypeError("Failed to fetch");
    },
    "resyncing",
    "transport",
    "Failed to fetch (in a browser, an unknown symbol looks like this too)",
  ],
] as const)
  test(`the snapshot request reports ${name}`, async () => {
    const browser = stubBrowser();
    browser.answer = () => new Promise((resolve) => resolve(answer()));
    const book = createOrderBook({
      adapter: binance,
      symbol: "BTCUSDT",
      scheduler: clock().scheduler,
    });
    const errors: BookError[] = [];
    book.on("error", (error) => errors.push(error));
    book.start();
    browser.sockets[0]!.onopen?.();
    await settle();
    expect(errors).toHaveLength(1);
    // The original error stays within reach, stack and all.
    if (message.startsWith("Failed")) expect(errors[0]?.cause).toBeInstanceOf(TypeError);
    expect(book.getSnapshot().status).toMatchObject({
      state,
      error: { code, message: requestFailed(message) },
    });
    book.close();
  });

test("an error that a request of your own throws stays the cause", async () => {
  class ProxyError extends BookError {
    readonly status = 502;
  }
  const { sockets, transport } = network(() =>
    Promise.reject(new ProxyError("transport", "Bad gateway", { retryAfterMs: 5000 })),
  );
  const { scheduler } = clock();
  const book = createOrderBook({ adapter: binance, symbol: "BTCUSDT", scheduler, transport });
  const errors: BookError[] = [];
  book.on("error", (error) => errors.push(error));
  book.start();
  sockets[0]!.onopen?.();
  await settle();
  expect(errors).toHaveLength(1);
  expect(errors[0]).toMatchObject({ code: "transport", retryAfterMs: 5000 });
  expect(errors[0]?.message).toBe(requestFailed("Bad gateway"));
  expect(errors[0]?.cause).toBeInstanceOf(ProxyError);
  book.close();
});

test("the reason of a native close event reaches the error", () => {
  for (const [event, detail] of [
    [{ code: 1008, reason: "Invalid request" }, " (1008 Invalid request)"],
    [{ code: 1006, reason: "" }, " (1006)"],
    [undefined, ""],
  ] as const) {
    const { sockets } = stubBrowser();
    const book = createOrderBook({
      adapter: okx,
      symbol: "BTC-USDT",
      scheduler: clock().scheduler,
    });
    book.start();
    sockets[0]!.onclose?.(event);
    expect(book.getSnapshot().status).toMatchObject({
      state: "resyncing",
      error: {
        code: "transport",
        message: `OKX BTC-USDT: Connection to ws.okx.com closed${detail}`,
      },
    });
    book.close();
  }
});

test("a deadline beyond the longest possible timer does not run out at once", async () => {
  stubBrowser();
  const book = createOrderBook({ adapter: okx, symbol: "BTC-USDT", staleMs: 2 ** 31 });
  book.start();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(book.getSnapshot().status.state).toBe("connecting");
  book.close();
});

test("a runtime without WebSocket is told what to do, once", async () => {
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: undefined });
  const time = clock();
  const book = createOrderBook({ adapter: okx, symbol: "BTC-USDT", scheduler: time.scheduler });
  const errors: string[] = [];
  book.on("error", ({ code, message }) => errors.push(`${code} ${message}`));
  book.start();
  await Promise.resolve();
  time.advance(60000);
  expect(errors).toEqual([
    "rejected OKX BTC-USDT: This runtime has no WebSocket. Pass one as transport.socket",
  ]);
  expect(book.getSnapshot().status.state).toBe("error");
});

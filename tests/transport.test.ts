import { expect, test } from "bun:test";
import { createOrderBook, type Socket } from "depthbook";
import { binance } from "depthbook/binance";
import { okx } from "depthbook/okx";
import { clock } from "./helper.js";

test("default browser bridge omits credentials, propagates HTTP failures and cancels native sockets", async () => {
  const nativeSocket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket")!;
  const nativeFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch")!;
  const sockets: Socket[] = [];
  const commands: string[] = [];
  let closed = 0,
    status = 200;
  const requests: RequestInit[] = [];
  class StubSocket implements Socket {
    onopen = null;
    onerror = null;
    onclose = null;
    onmessage = null;
    constructor() {
      sockets.push(this);
    }
    send(text: string) {
      commands.push(text);
    }
    close() {
      closed++;
    }
  }
  const time = clock();
  const book = createOrderBook({ adapter: binance, symbol: "BTCUSDT", scheduler: time.scheduler });
  const other = createOrderBook({ adapter: okx, symbol: "BTC-USDT", scheduler: time.scheduler });
  try {
    Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: StubSocket });
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      value: (_url: string, init: RequestInit) => {
        requests.push(init);
        return Promise.resolve(Response.json({ lastUpdateId: 10, bids: [], asks: [] }, { status }));
      },
    });
    book.start();
    sockets[0]!.onopen?.();
    sockets[0]!.onmessage?.({
      data: JSON.stringify({ e: "depthUpdate", s: "BTCUSDT", E: 1, U: 11, u: 11, b: [], a: [] }),
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(book.getSnapshot().status.state).toBe("live");
    expect(requests[0]?.credentials).toBe("omit");
    sockets[0]!.onclose?.();
    expect(requests[0]?.signal?.aborted).toBe(true);
    time.advance(250);
    status = 429;
    sockets[1]!.onopen?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(book.getSnapshot().status).toMatchObject({
      state: "resyncing",
      error: { code: "transport", message: "Snapshot HTTP 429" },
    });
    other.start();
    sockets[2]!.onopen?.();
    expect(commands).toEqual([...okx.connect("BTC-USDT").subscribe!]);
    sockets[2]!.onerror?.();
    expect(closed).toBe(3);
  } finally {
    book.close();
    other.close();
    Object.defineProperty(globalThis, "WebSocket", nativeSocket);
    Object.defineProperty(globalThis, "fetch", nativeFetch);
  }
});

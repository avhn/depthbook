import { expect, test } from "bun:test";
import { createOrderBook, type Socket, type SyncStatus } from "depthbook";
import { okx, okxChecksum } from "depthbook/okx";
import { binance } from "depthbook/binance";
import { coinbase } from "depthbook/coinbase";
import { adapter, clock, frame, setup } from "./helper.js";

function envelope(ts: unknown, initial = true) {
  return JSON.stringify({
    arg: { channel: "books", instId: "BTC-USDT" },
    action: initial ? "snapshot" : "update",
    data: [
      {
        ts,
        bids: [["10", initial ? "2" : "99"]],
        asks: [],
        seqId: initial ? 1 : 2,
        prevSeqId: initial ? -1 : 1,
        checksum: initial ? 0 : 123,
      },
    ],
  });
}
function socket(): Socket {
  return { onopen: null, onclose: null, onerror: null, onmessage: null, send() {}, close() {} };
}
test("checksum code sees only committed depth and cancellation sees an invalidated book", () => {
  const ws = socket(),
    observed: unknown[] = [];
  const book = createOrderBook({
    adapter: {
      ...okx,
      checksum: (bids, asks) => {
        observed.push(["verify", book.getSnapshot().status.state, book.getView().bids[0]?.size]);
        return okxChecksum(bids, asks);
      },
    },
    symbol: "BTC-USDT",
    transport: { socket: () => ws },
    scheduler: clock().scheduler,
  });
  ws.close = () =>
    observed.push([
      "close",
      book.getSnapshot().status.state,
      book.getSnapshot().seq,
      book.getView().bids.length,
    ]);
  book.start();
  ws.onopen?.();
  ws.onmessage?.({ data: envelope("100") });
  ws.onmessage?.({ data: envelope("101", false) });
  expect(observed).toEqual([
    ["verify", "live", "2"],
    ["close", "error", null, 0],
  ]);
  expect(book.getSnapshot().status).toMatchObject({
    state: "resyncing",
    error: { code: "checksum" },
  });
});
test("throwing cancellation reports an error without restoring live data", () => {
  const ws = socket();
  ws.close = () => {
    throw new Error("close failed");
  };
  const { book } = setup({ transport: { socket: () => ws } });
  const errors: string[] = [];
  book.on("error", (error) =>
    errors.push(`${error.code}:${book.getSnapshot().status.state}:${book.getView().bids.length}`),
  );
  book.start();
  ws.onopen?.();
  ws.onmessage?.({ data: JSON.stringify(frame(1)) });
  book.close();
  expect(errors).toEqual(["transport:closed:0"]);
});

test("a nested close supersedes resyncing for remaining listeners", () => {
  const { book, start, send } = setup();
  const received: SyncStatus["state"][] = [];
  const mismatches: SyncStatus[] = [];
  book.on("status", (s) => {
    if (s.state === "resyncing") book.close();
  });
  book.on("status", (s) => {
    received.push(s.state);
    if (book.getSnapshot().status !== s) mismatches.push(s);
  });
  start();
  send(frame(1));
  send(frame(3));
  expect(mismatches).toEqual([]);
  expect(received.slice(-2)).toEqual(["error", "closed"]);
});
for (const failOn of ["subscribe", "ping"])
  test(`synchronous error in ${failOn} cannot leave sends or heartbeats running`, () => {
    const ws = socket(),
      sent: string[] = [];
    ws.send = (text) => {
      sent.push(text);
      if (text === failOn) ws.onerror?.();
    };
    const { book, advance, tasks } = setup({
      adapter: {
        ...adapter,
        connect: () => ({
          ...adapter.connect("X"),
          subscribe: ["subscribe", "extra"],
          ping: "ping",
        }),
      },
      transport: { socket: () => ws },
    });
    book.start();
    ws.onopen?.();
    if (failOn === "ping") advance(15000);
    expect(book.getSnapshot().status.state).toBe("resyncing");
    book.close();
    advance(16);
    expect(sent).toEqual(failOn === "subscribe" ? ["subscribe"] : ["subscribe", "extra", "ping"]);
    expect(tasks.size).toBe(0);
  });
test("timestamps reject coercion across exchange wire formats", () => {
  const o = okx.connect("BTC-USDT"),
    b = binance.connect("BTCUSDT"),
    c = coinbase.connect("BTC-USD");
  for (const value of ["", " ", " 1", "1.0", "0x10", "1e3", "-1", "9007199254740992", null, 42]) {
    expect(() => o.parse(envelope(value))).toThrow();
    expect(() =>
      c.parse(JSON.stringify({ channel: "subscriptions", timestamp: value, sequence_num: 0 })),
    ).toThrow();
    if (value !== 42)
      expect(() =>
        b.parse(
          JSON.stringify({ e: "depthUpdate", s: "BTCUSDT", E: value, U: 1, u: 1, b: [], a: [] }),
        ),
      ).toThrow();
  }
  expect(() =>
    c.parse(JSON.stringify({ channel: "subscriptions", timestamp: "2026", sequence_num: 0 })),
  ).toThrow();
  expect(o.parse(envelope("123"))[0]?.ts).toBe(123);
});

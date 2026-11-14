import { test, expect } from "bun:test";
import fc from "fast-check";
import { createOrderBook, type Level } from "depthbook";
import { binance } from "depthbook/binance";
import { createReplay } from "depthbook/testing";
import { clock } from "./helper.js";

const change = fc.record({
  bid: fc.boolean(),
  price: fc.integer({ min: 1, max: 16 }),
  size: fc.integer({ min: 0, max: 5 }),
});
const streams = fc.array(fc.array(change, { minLength: 1, maxLength: 6 }), {
  minLength: 4,
  maxLength: 45,
});

test("random streams converge to independent map + sort or surface a resync, including replay faults", async () => {
  await fc.assert(
    fc.asyncProperty(
      streams,
      fc.nat(500),
      fc.constantFrom("none", "gap", "duplicate", "reorder", "stale", "covered"),
      async (stream, seed, fault) => {
        const replay = createReplay({
          lastUpdateId: fault === "stale" ? 8 : 10,
          bids: [],
          asks: [],
        });
        const book = createOrderBook({
          adapter: binance,
          symbol: "BTCUSDT",
          scheduler: clock().scheduler,
          transport: replay.transport,
          depthLimit: 10,
        });
        const bids = new Map<number, number>(),
          asks = new Map<number, number>();
        const wire = stream.map((changes, i) => {
          const b: Level[] = [],
            a: Level[] = [];
          for (const { bid, price, size } of changes) {
            const key = price + (bid ? 0 : 20),
              side = bid ? bids : asks;
            if (size === 0) side.delete(key);
            else side.set(key, size);
            (bid ? b : a).push([String(key), String(size)]);
          }
          return { e: "depthUpdate", s: "BTCUSDT", E: i, U: 11 + i, u: 11 + i, b, a };
        });
        const index = 1 + (seed % (wire.length - 2));
        if (fault === "covered") wire.unshift({ ...wire[0]!, U: 8, u: 10, b: [["19", "10"]] });
        if (fault === "gap") wire.splice(index, 1);
        if (fault === "duplicate") wire.splice(index, 0, wire[index]!);
        if (fault === "reorder") [wire[index], wire[index + 1]] = [wire[index + 1]!, wire[index]!];
        let retries = 0;
        book.on("resync", () => retries++);
        book.start();
        replay.open();
        const pivot = seed % (wire.length + 1);
        wire.slice(0, pivot).forEach(replay.send);
        await Promise.resolve();
        wire.slice(pivot).forEach(replay.send);
        if (fault === "none" || fault === "covered") {
          expect(retries).toBe(0);
          expect(book.getSnapshot().status.state).toBe("live");
          for (const [side, model, sign] of [
            ["bids", bids, -1],
            ["asks", asks, 1],
          ] as const) {
            const expected = [...model].sort(([x], [y]) => sign * (x - y)).slice(0, 10);
            expect(
              book.getView()[side].map((row) => [Number(row.price), Number(row.size)]),
            ).toEqual(expected);
          }
        } else {
          expect(retries).toBe(1);
          expect(book.getSnapshot().status).toMatchObject({
            state: "resyncing",
            error: { code: "gap" },
          });
          expect(book.getView().bids).toEqual([]);
        }
        book.close();
      },
    ),
    { numRuns: 400 },
  );
});

import { test, expect } from "bun:test";
import fc from "fast-check";
import { createOrderBook, type Level } from "depthbook";
import { binance } from "depthbook/binance";
import { createReplay } from "depthbook/testing";
import { Book } from "../src/book.js";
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
          snapshot: { lastUpdateId: fault === "stale" ? 8 : 10, bids: [], asks: [] },
        });
        const book = createOrderBook({
          adapter: binance,
          symbol: "BTCUSDT",
          scheduler: clock().scheduler,
          transport: replay.transport,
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
        book.on("status", ({ state }) => {
          if (state === "resyncing") retries++;
        });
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
            const rows = book.getView({ levels: 10 })[side];
            expect(rows.map((row) => [Number(row.price), Number(row.size)])).toEqual(expected);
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

/** Decimal text, and the same number as an integer with 20 places. */
const decimals = (max: bigint) =>
  fc
    .record({ units: fc.bigInt(1n, max), places: fc.nat(20), padding: fc.nat(8) })
    .map(({ units, places, padding }) => {
      const all = units.toString().padStart(places + 1, "0");
      const split = all.length - places;
      const fraction = all.slice(split).padEnd(places + padding, "0");
      const text = fraction ? `${all.slice(0, split)}.${fraction}` : all;
      return { text, exact: units * 10n ** BigInt(20 - places) };
    });

test("totals, spread and midpoint are the numbers next to the exact results", () => {
  const sizes = fc.array(fc.oneof(decimals(10n ** 6n), decimals(10n ** 15n)), {
    minLength: 1,
    maxLength: 40,
  });
  fc.assert(
    fc.property(sizes, decimals(10n ** 12n), decimals(10n ** 12n), (list, best, ask) => {
      const book = new Book();
      const bids = list.map(({ text }, index) => [String(1000 - index), text] as const);
      book.apply({ kind: "snapshot", seq: 1, bids, asks: [], ts: 0 });
      let sum = 0n;
      // The last decimal of all sizes so far, as such an integer.
      let last = 10n ** 20n;
      for (const [index, { total }] of book.view({ levels: 100 }).bids.entries()) {
        const size = list[index]!;
        sum += size.exact;
        while (size.exact % last) last /= 10n;
        const exact = Number(`${sum}e-20`);
        // Fifteen digits, down to the last decimal. Zeros at the end do not count.
        if (sum / last < 10n ** 15n) expect(total).toBe(exact);
        else expect(Math.abs(total / exact - 1)).toBeLessThan((index + 1) * 2 ** -52);
      }
      const quotes = new Book();
      const [bidRow, askRow] = [best, ask].map(({ text }) => [[text, "1"]] as const);
      quotes.apply({ kind: "snapshot", seq: 1, bids: bidRow!, asks: askRow!, ts: 0 });
      expect(quotes.view()).toMatchObject({
        spread: Number(`${ask.exact - best.exact}e-20`),
        mid: Number(`${(ask.exact + best.exact) * 5n}e-21`),
      });
    }),
    { numRuns: 1000 },
  );
});

test("a total goes on growing when its digits no longer fit into a number", () => {
  const book = new Book();
  const sizes = ["100000000.00000001", ...Array<string>(999).fill("0.00000001")];
  const asks = sizes.map((size, index) => [String(index + 1), size] as const);
  book.apply({ kind: "snapshot", seq: 1, bids: [], asks, ts: 0 });
  // The digits of a number end in the eighth place, so each step can be off by half of one.
  expect(book.view({ levels: 1000 }).maxTotal).toBeCloseTo(100000000.00001, 4);
  expect(book.view({ levels: 1000 }).maxTotal).toBeGreaterThan(100000000.000005);
});

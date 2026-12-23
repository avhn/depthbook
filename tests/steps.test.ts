import { expect, test } from "bun:test";
import { groupingSteps } from "depthbook";
import { Book } from "../src/book.js";

/** A book with one level per tick on both sides of a price. */
function bookOf(mid: number, tick: number, places: number, levels = 500) {
  const book = new Book();
  const side = (direction: number) =>
    Array.from(
      { length: levels },
      (_, index) => [(mid + direction * tick * (index + 1)).toFixed(places), "1"] as const,
    );
  book.apply({ kind: "snapshot", seq: 1, ts: 1, bids: side(-1), asks: side(1) });
  return book;
}

test("steps suit the prices of a market, from cheap coins to expensive ones", () => {
  for (const [mid, tick, places, steps] of [
    [64_000, 0.01, 2, ["0.05", "0.1", "0.5"]],
    [64_000, 0.1, 1, ["0.5", "1", "5"]],
    [100_000, 1, 0, ["5", "10", "50"]],
    [1.0002, 0.0001, 4, ["0.0005", "0.001", "0.005"]],
    [0.00001229, 1e-8, 8, ["0.00000005", "0.0000001", "0.0000005"]],
    // Wide gaps leave room for more steps, and the five largest of them are the useful ones.
    [64_000, 25, 0, ["10", "50", "100", "500", "1000"]],
  ] as const) {
    const book = bookOf(mid, tick, places);
    const levels = 500;
    expect(groupingSteps(book.view({ levels }))).toEqual([...steps]);
    for (const grouping of steps) {
      const { bids, asks } = book.view({ levels, grouping });
      expect(Math.min(bids.length, asks.length)).toBeGreaterThanOrEqual(6);
    }
  }
});

test("equal steps are the same array, and there are none without room or prices", () => {
  const book = bookOf(64_000, 0.1, 1);
  const steps = groupingSteps(book.view({ levels: 500 }));
  expect(groupingSteps(book.view({ levels: 499 }))).toBe(steps);
  expect(groupingSteps(book.view({ levels: 20 }))).toEqual([]);
  expect(groupingSteps(new Book().view())).toBe(groupingSteps(book.view({ levels: 1 })));
  const view = book.view({ levels: 500 });
  expect(groupingSteps({ ...view, asks: [] })).toEqual([]);
  expect(groupingSteps({ ...view, bids: [] })).toEqual([]);
});

test("the side with less room and the finest price decide", () => {
  const view = bookOf(64_000, 1, 0).view({ levels: 500 });
  const { bids, asks } = view;
  expect(groupingSteps(view)).toEqual(["5", "10", "50"]);
  // 60 has room for six steps of 10, and 59 has not.
  expect(groupingSteps({ ...view, asks: asks.slice(0, 61) })).toEqual(["5", "10"]);
  expect(groupingSteps({ ...view, bids: bids.slice(0, 60) })).toEqual(["5"]);
  // 0.3 is a little less than six times 0.05 for a computer.
  expect(groupingSteps(bookOf(100, 0.01, 2, 31).view({ levels: 31 }))).toEqual(["0.05"]);
  expect(groupingSteps(bookOf(100, 0.01, 2, 30).view({ levels: 30 }))).toEqual([]);
  const finer = [{ price: "63999.9", size: "1", total: 1 }];
  expect(groupingSteps({ ...view, bids: [...finer, ...bids] })[0]).toBe("0.5");
  expect(groupingSteps({ ...view, asks: [...finer, ...asks] })[0]).toBe("0.5");
});

test("padded prices have the same steps as plain ones", () => {
  const levels = 500;
  expect(groupingSteps(bookOf(64_000, 0.1, 8).view({ levels }))).toEqual(["0.5", "1", "5"]);
});

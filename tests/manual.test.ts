import { expect, spyOn, test } from "bun:test";
import fc from "fast-check";
import {
  BookError,
  createManualBook,
  type ManualLevel,
  type ManualPrices,
  type ViewOptions,
} from "depthbook";
import { Book } from "../src/book.js";
import { frame, setup } from "./helper.js";

const prices: ManualPrices = {
  bids: [
    ["98", "1"],
    ["99.50", "2"],
  ],
  asks: [
    ["102", "4"],
    ["101", "1"],
  ],
};

/** What `replace` throws. The types do not matter here, because JavaScript has none. */
function refusal(book: ReturnType<typeof createManualBook>, input: unknown) {
  try {
    book.replace(input as ManualPrices);
  } catch (error) {
    return error;
  }
  return undefined;
}

test("no prices yet is not the same as a market without orders", () => {
  const book = createManualBook();
  expect(book.getView()).toBeNull();
  book.replace({ bids: [], asks: [] });
  expect(book.getView()).toMatchObject({ bids: [], asks: [], mid: null, spread: null });
  book.clear();
  expect(book.getView()).toBeNull();
});

test("shows what a connected book would show", () => {
  const connected = setup();
  connected.start();
  connected.send(frame(1, prices as { bids: []; asks: [] }));
  const book = createManualBook();
  book.replace(prices);
  for (const options of [{}, { levels: 1 }, { grouping: "2" }, { grouping: "5", quote: true }]) {
    expect(book.getView(options)).toEqual(connected.book.getView(options));
  }
  expect(book.getView()?.bids.map(({ price }) => price)).toEqual(["99.50", "98"]);
  expect(book.getView()?.asks.map(({ price }) => price)).toEqual(["101", "102"]);
});

test("another book replaces all levels of both sides", () => {
  const book = createManualBook();
  book.replace(prices);
  const before = book.getView();
  book.replace({ bids: [["97", "1"]], asks: [] });
  expect(book.getView()?.bids).toEqual([{ price: "97", size: "1", total: 1 }]);
  expect(book.getView()?.asks).toEqual([]);
  expect(before?.asks).toHaveLength(2);
});

test("numbers are written out, and text keeps its digits", () => {
  const book = createManualBook();
  book.replace({
    bids: [
      [1e-7, 2.5e21],
      ["0.00000005", "1.50"],
    ],
    asks: [[0.1 + 0.2, 1]],
  });
  expect(book.getView()?.bids).toEqual([
    { price: "0.0000001", size: "2500000000000000000000", total: 2.5e21 },
    { price: "0.00000005", size: "1.50", total: 2.5e21 },
  ]);
  expect(book.getView()?.asks[0]?.price).toBe("0.30000000000000004");
});

test("the last size of a price counts, and zero is no level", () => {
  const book = createManualBook();
  book.replace({
    bids: [
      ["1", "5"],
      ["1.00", 2],
      [3, 1],
      ["3", "0"],
      ["4", 0],
    ],
    asks: [],
  });
  expect(book.getView()?.bids).toEqual([{ price: "1.00", size: "2", total: 2 }]);
});

const asks = [["101", "1"]];
const unreadable: [name: string, input: unknown][] = [
  ["nothing", undefined],
  ["null", null],
  ["one side", { asks }],
  ["a side that is null", { bids: null, asks }],
  ["a side as an object", { bids: { "99": "1" }, asks }],
  ["a side as text", { bids: "99", asks }],
  ["something that only looks like a list", { bids: { length: 0, map: () => [] }, asks }],
  ["a level as text", { bids: ["99"], asks }],
  ["a level as an object", { bids: [{ price: "99", size: "1" }], asks }],
  ["a level that is null", { bids: [null], asks }],
  ["a level without a size", { bids: [["99"]], asks }],
  ["a gap in a list", { bids: Object.assign([], { 1: ["99", "1"] }), asks }],
  ["a bigint", { bids: [[99n, "1"]], asks }],
  ["a size below zero", { bids: [["99", -1]], asks }],
  ["a price of zero", { bids: [[0, 1]], asks }],
  ["no number", { bids: [[Number.NaN, 1]], asks }],
  ["no end", { bids: [["99", Infinity]], asks }],
  ["an exponent in text", { bids: [["1e-7", "1"]], asks }],
  ["a comma", { bids: [["99,5", "1"]], asks }],
  ["a second side that is wrong", { bids: [["99", "1"]], asks: [["101", "x"]] }],
  [
    "two prices that are one number",
    {
      bids: [
        ["1.00000000000000001", "1"],
        ["1.00000000000000002", "1"],
      ],
      asks,
    },
  ],
];
test.each(unreadable)("takes the prices away when it cannot read the next ones: %s", (_, input) => {
  const book = createManualBook();
  book.replace(prices);
  const seen: unknown[] = [];
  book.subscribe(() => seen.push(book.getView()));
  const error = refusal(book, input);
  expect(error).toBeInstanceOf(BookError);
  expect(error).toMatchObject({ code: "invalid" });
  expect(book.getView()).toBeNull();
  expect(seen).toEqual([null]);
  book.replace(prices);
  expect(book.getView()?.bids).toHaveLength(2);
});

test("says what is wrong with a level", () => {
  const book = createManualBook();
  expect(() => book.replace({ bids: [["1e-7", "1"]], asks: [] })).toThrow('Invalid price "1e-7"');
  expect(refusal(book, { bids: [{ price: 1 }], asks: [] })).toMatchObject({
    message: 'Invalid level {"price":1}, use [price, size]',
  });
  const error = refusal(book, {}) as BookError;
  expect(error.cause).toBeInstanceOf(TypeError);
  expect(error).toMatchObject({
    message: "Expected bids and asks, each a list of [price, size]",
  });
});

test("keeps nothing of the lists that it was given", () => {
  const bid: [string, string] = ["99", "1"];
  const bids = [bid];
  const book = createManualBook();
  book.replace({ bids, asks: [] });
  bid[1] = "7";
  bids.pop();
  expect(book.getView()?.bids).toEqual([{ price: "99", size: "1", total: 1 }]);
});

test("a view stays the same object until the book changes", () => {
  const book = createManualBook();
  book.replace(prices);
  const view = book.getView({ levels: 5, grouping: "1" });
  expect(book.getView({ grouping: "1", levels: 5 })).toBe(view);
  expect(refusal(book, prices)).toBeUndefined();
  expect(book.getView({ levels: 5, grouping: "1" })).not.toBe(view);
});

test("a wrong option throws with and without prices, and changes nothing", () => {
  const book = createManualBook();
  const wrong: ViewOptions[] = [{ levels: 0 }, { grouping: "0" }, { grouping: "1e-2" }];
  for (const fill of [() => {}, () => book.replace(prices)]) {
    fill();
    const before = book.getView();
    for (const options of wrong) expect(() => book.getView(options)).toThrow();
    expect(book.getView()).toBe(before);
  }
});

test("listeners hear of every change at once, and of nothing else", () => {
  const book = createManualBook();
  const seen: (string | undefined)[] = [];
  const cancel = book.subscribe(() => seen.push(book.getView()?.bids[0]?.price));
  book.clear();
  expect(seen).toEqual([]);
  book.replace(prices);
  book.replace(prices);
  book.clear();
  book.clear();
  expect(seen).toEqual(["99.50", "99.50", undefined]);
  cancel();
  cancel();
  book.replace(prices);
  expect(seen).toHaveLength(3);
});

test("a listener that was added twice has to be removed twice", () => {
  const book = createManualBook();
  let calls = 0;
  const listener = () => calls++;
  const cancel = book.subscribe(listener);
  book.subscribe(listener);
  cancel();
  cancel();
  book.replace(prices);
  expect(calls).toBe(1);
});

test("a list with methods of its own is read like any other", () => {
  class Odd extends Array<unknown> {
    override map() {
      return [];
    }
    override [Symbol.iterator]() {
      return [this[0]][Symbol.iterator]();
    }
  }
  const book = createManualBook();
  expect(refusal(book, { bids: Odd.from([["99", "1"]]), asks: [] })).toBeUndefined();
  expect(book.getView()?.bids).toHaveLength(1);
  expect(refusal(book, { bids: Odd.from([["99", "1"], ["98"]]), asks: [] })).toMatchObject({
    code: "invalid",
  });
});

test("prices that throw an error of their own are invalid too", () => {
  const cause = new BookError("gap", "mine");
  const input = {
    asks: [],
    get bids() {
      throw cause;
    },
  };
  expect(refusal(createManualBook(), input)).toMatchObject({ code: "invalid", cause });
});

test("a listener that throws stops neither the others nor the book", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const book = createManualBook();
    const failure = new Error("mine");
    let calls = 0;
    book.subscribe(() => {
      throw failure;
    });
    book.subscribe(() => calls++);
    book.replace(prices);
    expect(calls).toBe(1);
    // Nor does it hide what was wrong with the prices.
    expect(refusal(book, { bids: [["x", "1"]], asks: [] })).toMatchObject({ code: "invalid" });
    expect(calls).toBe(2);
    await Promise.resolve();
    expect(log.mock.calls).toEqual([[failure], [failure]]);
  } finally {
    log.mockRestore();
  }
});

test("listeners can change the book and each other", () => {
  const book = createManualBook();
  const seen: string[] = [];
  const see = (name: string) => seen.push(`${name} ${book.getView()?.bids[0]?.price ?? "none"}`);
  let cancelLast = () => {};
  book.subscribe(() => {
    see("first");
    if (book.getView()) book.clear();
    cancelLast();
    if (seen.length < 5) book.subscribe(() => see("new"));
  });
  book.subscribe(() => see("second"));
  cancelLast = book.subscribe(() => see("last"));
  book.replace(prices);
  // The second one never hears of prices that are gone. The new ones begin with the next change.
  expect(seen).toEqual(["first 99.50", "first none", "second none"]);
  expect(book.getView()).toBeNull();
});

test("nobody hears twice of a state that a listener has brought back", () => {
  const book = createManualBook();
  book.replace(prices);
  const seen: unknown[] = [];
  let isFirst = true;
  book.subscribe(() => {
    if (!isFirst) return;
    isFirst = false;
    book.replace(prices);
    book.clear();
  });
  book.subscribe(() => seen.push(book.getView()?.bids[0]?.price));
  book.clear();
  expect(seen).toEqual(["99.50", undefined]);
});

test("a feed that is refused and filled again by a listener keeps the new prices", () => {
  const book = createManualBook();
  book.replace(prices);
  book.subscribe(() => {
    if (!book.getView()) book.replace({ bids: [["1", "1"]], asks: [] });
  });
  expect(refusal(book, {})).toMatchObject({ code: "invalid" });
  expect(book.getView()?.bids[0]?.price).toBe("1");
});

test("random books equal a model that sorts them", () => {
  const side = fc.uniqueArray(fc.tuple(fc.integer({ min: 1, max: 500 }), fc.nat(9)), {
    selector: ([price]) => price,
    maxLength: 40,
  });
  fc.assert(
    fc.property(fc.array(fc.tuple(side, side), { minLength: 1, maxLength: 5 }), (books) => {
      const book = createManualBook();
      for (const [bids, offers] of books) {
        book.replace({ bids, asks: offers });
        const model = (levels: readonly (readonly [number, number])[], sign: number) =>
          levels
            .filter(([, size]) => size)
            .sort(([one], [other]) => sign * (one - other))
            .map(([price, size]) => [String(price), String(size)]);
        const view = book.getView({ levels: 100 })!;
        expect(view.bids.map(({ price, size }) => [price, size])).toEqual(model(bids, -1));
        expect(view.asks.map(({ price, size }) => [price, size])).toEqual(model(offers, 1));
      }
    }),
  );
});

test("quote totals use the prices of the levels and not the edge of their group", () => {
  const book = createManualBook();
  book.replace({
    bids: [
      ["10.09", "2"],
      ["10.01", "3.0"],
      ["9.50", "0.10"],
    ],
    asks: [
      ["10.10", "1"],
      ["10.9", "2"],
      ["11.5", "1"],
    ],
  });
  const view = book.getView({ grouping: "1", quote: true });
  expect(view?.bids).toEqual([
    { price: "10", size: "5.0", total: 5, quoteSize: "50.21", quoteTotal: 50.21 },
    { price: "9", size: "0.10", total: 5.1, quoteSize: "0.95", quoteTotal: 51.16 },
  ]);
  expect(view?.asks).toEqual([
    { price: "11", size: "3", total: 3, quoteSize: "31.9", quoteTotal: 31.9 },
    { price: "12", size: "1", total: 4, quoteSize: "11.5", quoteTotal: 43.4 },
  ]);
  expect(book.getView({ quote: true, levels: 1 })?.bids).toEqual([
    { price: "10.09", size: "2", total: 2, quoteSize: "20.18", quoteTotal: 20.18 },
  ]);
});

test("rows have quote totals only for those who ask", () => {
  const book = createManualBook();
  book.replace(prices);
  const row = { price: "99.50", size: "2", total: 2 };
  const withQuote = book.getView({ levels: 1, quote: true });
  expect(Object.keys(withQuote!.bids[0]!)).toContain("quoteSize");
  for (const quote of [false, undefined]) {
    // Not toEqual, which overlooks a property that is undefined.
    expect(book.getView({ levels: 1, quote })?.bids).toStrictEqual([row]);
    expect(book.getView({ levels: 1, quote })).toBe(book.getView({ levels: 1 }));
  }
  expect(book.getView({ levels: 1, quote: true })).toBe(withQuote);
  // JavaScript lets everything pass, but that may not change what others see.
  const text = { levels: 1, quote: "false" } as unknown as ViewOptions;
  book.replace(prices);
  expect(book.getView(text)?.bids).toEqual(withQuote!.bids);
  expect(book.getView({ levels: 1 })?.bids).toStrictEqual([row]);
});

test("a group that is left out does not count towards the quote total", () => {
  const book = new Book(3);
  book.apply(
    frame(1, {
      bids: [],
      asks: [
        ["1", "1"],
        ["2", "1"],
        ["2.5", "1"],
        ["2.6", "1"],
      ],
    }),
  );
  expect(book.view({ grouping: "1", quote: true }).asks).toEqual([
    { price: "1", size: "1", total: 1, quoteSize: "1", quoteTotal: 1 },
    { price: "2", size: "1", total: 2, quoteSize: "2", quoteTotal: 3 },
  ]);
});

test("quote totals are exact, whatever the digits and the group", () => {
  // An integer and where its decimal point goes.
  const decimal = fc
    .tuple(fc.bigInt({ min: 1n, max: 10n ** 12n }), fc.nat(10))
    .map(([units, places]) => {
      const digits = units.toString().padStart(places + 1, "0");
      const split = digits.length - places;
      return {
        text: places ? `${digits.slice(0, split)}.${digits.slice(split)}` : digits,
        exact: units * 10n ** BigInt(10 - places),
      };
    });
  const level = fc.record({ price: decimal, size: decimal });
  const levels = fc.uniqueArray(level, {
    selector: ({ price }) => price.exact,
    minLength: 1,
    maxLength: 25,
  });
  const steps = fc.constantFrom(undefined, "0.0005", "0.3", "1", "25", "1000000");
  fc.assert(
    fc.property(levels, steps, fc.boolean(), (list, grouping, isAsk) => {
      const side = list.map(({ price, size }): ManualLevel => [price.text, size.text]);
      const book = createManualBook();
      book.replace(isAsk ? { bids: [], asks: side } : { bids: side, asks: [] });
      const view = book.getView({ levels: 30, grouping, quote: true })!;
      const step = grouping === undefined ? 1n : BigInt(Number(grouping) * 1e4) * 10n ** 6n;
      // Group and add up with integers of ten decimals, and compare products of twenty.
      const groups = new Map<bigint, bigint>();
      for (const { price, size } of list) {
        const index = (price.exact + (isAsk ? step - 1n : 0n)) / step;
        groups.set(index, (groups.get(index) ?? 0n) + price.exact * size.exact);
      }
      const expected = [...groups].sort(([one], [other]) => (one < other === isAsk ? -1 : 1));
      const rows = isAsk ? view.asks : view.bids;
      expect(rows).toHaveLength(expected.length);
      let sum = 0n;
      for (const [index, row] of rows.entries()) {
        const worth = expected[index]![1];
        const [whole = "", fraction = ""] = row.quoteSize!.split(".");
        expect(BigInt(whole + fraction.padEnd(20, "0"))).toBe(worth);
        expect(row.quoteSize).not.toMatch(/\.\d*0$|^0\d/);
        sum += worth;
        expect(row.quoteTotal).toBe(Number(`${sum}e-20`));
      }
      // Everything else is what it is without them.
      const plain = book.getView({ levels: 30, grouping })!;
      const strip = ({ price, size, total }: (typeof rows)[number]) => ({ price, size, total });
      expect(rows.map(strip)).toEqual([...(isAsk ? plain.asks : plain.bids)]);
      expect({ ...view, bids: [], asks: [] }).toEqual({ ...plain, bids: [], asks: [] });
    }),
    { numRuns: 500 },
  );
});

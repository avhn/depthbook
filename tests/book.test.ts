import { test, expect } from "bun:test";
import { Book } from "../src/book.js";
import { frame, setup } from "./helper.js";

test("orders both sides, replaces quantities, removes zero and promotes reserved depth", () => {
  const { book, start, send } = setup();
  start();
  send(
    frame(1, {
      bids: [
        ["8", "4"],
        ["9", "2"],
        ["5", "1"],
      ],
      asks: [
        ["11", "3"],
        ["10", "2"],
        ["15", "1"],
      ],
    }),
  );
  const old = book.getView({ levels: 2 });
  expect(old.bids.map((row) => row.price)).toEqual(["9", "8"]);
  expect(old.asks.map((row) => row.price)).toEqual(["10", "11"]);
  expect(old).toMatchObject({ spread: 1, mid: 9.5, maxTotal: 6, imbalance: 1 / 11 });
  expect(book.getView({ levels: 2 })).toBe(old);
  send(
    frame(2, {
      bids: [
        ["9.00", "0.00"],
        ["8.0", "2.0"],
      ],
      asks: [
        ["9.5", "1"],
        ["15", "0"],
        ["20", "0"],
      ],
    }),
  );
  expect(book.getView().bids).toEqual([
    { price: "8.0", size: "2.0", total: 2 },
    { price: "5", size: "1", total: 3 },
  ]);
  expect(book.getView({ levels: 2 }).asks.map((row) => row.price)).toEqual(["9.5", "10"]);
  expect(old.bids[0]?.price).toBe("9");
});
test("non-power-of-ten ticks, exact boundaries, exact decimal sums, top N after grouping", () => {
  const data = new Book();
  data.apply(
    frame(1, {
      bids: [
        ["0.34", "0.100"],
        ["0.30", "0.2"],
        ["0.29", "30"],
      ],
      asks: [
        ["0.36", "0.10"],
        ["0.40", "0.2"],
        ["0.41", "3"],
      ],
    }),
  );
  const grouped = data.view({ levels: 1, grouping: "0.05" });
  expect(grouped.bids).toEqual([{ price: "0.30", size: "0.300", total: 0.3 }]);
  expect(grouped.asks).toEqual([{ price: "0.40", size: "0.30", total: 0.3 }]);
  expect(grouped.spread).toBe(0.02);
  expect(grouped.imbalance).toBe(0);
  expect(data.view({ grouping: "1" }).bids[0]?.price).toBe("0");
  expect(data.view().asks[0]?.size).toBe("0.10");
});
test("a price that a number cannot tell from the border of a group stays on its side", () => {
  const data = new Book();
  data.apply(
    frame(1, {
      bids: [
        ["900.5", "1"],
        ["899.99999999999999999", "1"],
      ],
      asks: [
        ["900.6", "1"],
        ["901.00000000000000001", "1"],
      ],
    }),
  );
  const { bids, asks } = data.view({ grouping: "1" });
  expect(bids.map((row) => row.price)).toEqual(["900", "899"]);
  expect(asks.map((row) => row.price)).toEqual(["901", "902"]);
});
test("a group beyond the last known level is left out, also if only its digits tell", () => {
  // As numbers, the last price of each side is the same as the border of its group.
  const levels = frame(1, {
    bids: [
      ["9007199254740998", "1"],
      ["9007199254740996.5", "1"],
    ],
    asks: [
      ["9007199254740990", "1"],
      ["9007199254740992.5", "1"],
    ],
  });
  // Cut off by the snapshot, and by the feed.
  for (const data of [new Book(Infinity, 2), new Book(2)]) {
    data.apply(levels);
    const { bids, asks } = data.view({ grouping: "1" });
    expect(bids.map((row) => row.price)).toEqual(["9007199254740998"]);
    expect(asks.map((row) => row.price)).toEqual(["9007199254740990"]);
  }
  // Nothing is missing here, so every group is complete.
  const whole = new Book();
  whole.apply(levels);
  expect(whole.view({ grouping: "1" }).asks.at(-1)?.price).toBe("9007199254740993");
});

test("a price beyond the end of a snapshot stays unknown, also if only its digits tell", () => {
  const data = new Book(Infinity, 2);
  const prices = () => data.view().asks.map((row) => row.price);
  data.apply(
    frame(1, {
      bids: [],
      asks: [
        ["9007199254740990", "1"],
        ["9007199254740992", "1"],
      ],
    }),
  );
  // While the end is there, the two cannot be told apart, and that is still an error.
  const beyond = frame(3, { bids: [], asks: [["9007199254740993", "1"]] });
  expect(() => data.apply(beyond)).toThrow("more digits than a number can tell apart");
  data.apply(frame(2, { bids: [], asks: [["9007199254740992", "0"]] }));
  data.apply(beyond);
  expect(prices()).toEqual(["9007199254740990"]);
  // The end itself was known, and so is everything before it.
  data.apply(frame(4, { bids: [], asks: [["9007199254740992.0", "2"]] }));
  expect(prices()).toEqual(["9007199254740990", "9007199254740992.0"]);
});

test("a message without levels does not make anybody render again", () => {
  const { book, start, send } = setup();
  start();
  send(frame(1));
  const view = book.getView();
  send(frame(2, { bids: [], asks: [] }));
  expect(book.getSnapshot().seq).toBe(2);
  expect(book.getView()).toBe(view);
  send(frame(3, { bids: [], asks: [["12", "1"]] }));
  expect(book.getView()).not.toBe(view);
});
test("feed depth truncates after a batch and snapshot replaces old levels", () => {
  const data = new Book(2);
  data.apply(
    frame(1, {
      bids: [
        ["2", "1"],
        ["1", "1"],
        ["3", "1"],
      ],
    }),
  );
  data.apply(frame(2, { bids: [["3", "0"]] }));
  expect(data.view().bids.map((r) => r.price)).toEqual(["2"]);
  data.apply(frame(1, { bids: [], asks: [] }));
  expect(data.view()).toEqual({
    mid: null,
    spread: null,
    bids: [],
    asks: [],
    imbalance: 0,
    maxTotal: 0,
  });
});
test("rejects unsafe decimal collisions, malformed sizes and invalid projections", () => {
  const data = new Book();
  expect(() =>
    data.apply(
      frame(1, {
        asks: [
          ["9007199254740992", "1"],
          ["9007199254740993", "3"],
        ],
      }),
    ),
  ).toThrow("Price 9007199254740993 has more digits than a number can tell apart");
  for (const value of ["-1", "a", "1e-4", "0", "", "1."])
    expect(() => data.view({ grouping: value })).toThrow(
      `Invalid grouping "${value}", use decimal text such as "0.5"`,
    );
  // @ts-expect-error a number is an easy mistake here
  expect(() => data.view({ grouping: 0.5 })).toThrow("Invalid grouping 0.5, use decimal text");
  expect(() => data.apply(frame(2, { bids: [["1e5", "1"]] }))).toThrow('Invalid price "1e5"');
  expect(() => data.apply(frame(2, { bids: [["1", "+1"]] }))).toThrow('Invalid size "+1"');
  for (const n of [0, -2, NaN, 1.1])
    expect(() => data.view({ levels: n })).toThrow(`levels must be a positive integer, got ${n}`);
  expect(() => setup({ intervalMs: 0 })).toThrow("intervalMs must be a positive integer, got 0");
  expect(() => setup({ staleMs: 0 })).toThrow("staleMs must be a positive integer, got 0");
  const { book, start, send } = setup();
  start();
  send(frame(1));
  send(frame(2, { asks: [["1", "-2"]] }));
  expect(book.getSnapshot().status).toMatchObject({
    state: "resyncing",
    error: { code: "invalid" },
  });
  expect(book.getView().bids).toEqual([]);
});

test("the finer of the two best prices decides about the digits of spread and midpoint", () => {
  for (const [bid, ask] of [
    ["1", "1.25"],
    ["0.75", "1"],
  ] as const) {
    const book = new Book();
    book.apply(frame(1, { bids: [[bid, "1"]], asks: [[ask, "1"]] }));
    expect(book.view()).toMatchObject({ spread: 0.25, mid: Number(bid) + 0.125 });
  }
});

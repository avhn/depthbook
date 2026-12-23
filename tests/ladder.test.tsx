import { afterEach, expect, test } from "bun:test";
import { act, cleanup, fireEvent, render, type RenderOptions } from "@testing-library/react";
import { flushSync } from "react-dom";
import { renderToString } from "react-dom/server";
import { createOrderBook, type OrderBookView, type PriceLevel } from "depthbook";
import { OrderBookLadder, type LadderLevel, type OrderBookLadderProps } from "depthbook/react";
import { createDemoMarket } from "depthbook/testing";
import { AlertForm } from "../examples/recipes/alert.js";
import { clock } from "./helper.js";

afterEach(cleanup);

/** A view with one level per price. Every size is 1 if nobody says otherwise. */
function viewOf(bids: number[], asks: number[], sizes: Record<number, string> = {}): OrderBookView {
  const side = (prices: number[]) => {
    let total = 0;
    return prices.map((price): PriceLevel => {
      const size = sizes[price] ?? "1";
      total += Number(size);
      return { price: String(price), size, total };
    });
  };
  const view = { bids: side(bids), asks: side(asks) };
  const [bid = NaN, ask = NaN] = [bids[0], asks[0]];
  return {
    ...view,
    maxTotal: Math.max(view.bids.at(-1)?.total ?? 0, view.asks.at(-1)?.total ?? 0),
    mid: (bid + ask) / 2 || null,
    spread: Number((ask - bid).toFixed(9)) || null,
    imbalance: 0,
  };
}
const range = (first: number, count: number, step: number) =>
  Array.from({ length: count }, (_, index) => first + index * step);
const few = viewOf([99, 98, 97], [101, 102, 103]);
const many = viewOf(range(1000, 200, -1), range(1001, 200, 1));
const blank = viewOf([], []);

/** A ladder whose rows can be selected, and what has been selected so far. */
function selecting(
  view = few,
  props: Partial<OrderBookLadderProps> = {},
  options: RenderOptions = {},
) {
  const selected: LadderLevel[] = [];
  const ui = (next: OrderBookView) => (
    <OrderBookLadder view={next} onSelectLevel={(level) => selected.push(level)} {...props} />
  );
  const root = render(ui(view), options);
  const show = (next: OrderBookView) => root.rerender(ui(next));
  const list = (name: "Bids" | "Asks") => root.getByRole("listbox", { name });
  const row = (price: number) => root.container.querySelector(`[data-price="${price}"]`)!;
  return { ...root, selected, show, list, row };
}
const mouse = { pointerType: "mouse", isPrimary: true, button: 0, clientX: 50, clientY: 50 };
const finger = { ...mouse, pointerType: "touch" };

/** What a browser sends when a pointer goes up. The target is whatever is there by then. */
function lift(target: Element, pointer: typeof mouse, isClicked = true) {
  fireEvent.pointerUp(target, pointer);
  if (isClicked)
    fireEvent(target, new PointerEvent("click", { ...pointer, detail: 1, bubbles: true }));
}

for (const [name, pointer] of [
  ["a mouse", mouse],
  ["a finger", finger],
] as const) {
  test(`${name} selects the level that was there when the press began, once`, () => {
    const { selected, show, list, row } = selecting();
    fireEvent.pointerDown(row(98), pointer);
    // A better bid moves the row down, its size changes, and another price is under the pointer.
    show(viewOf([100, 99, 98, 97], [101], { 98: "7" }));
    lift(row(99), pointer);
    expect(selected).toEqual([{ side: "bid", price: "98", size: "1", total: 2 }]);
    fireEvent.pointerDown(row(98), pointer);
    // Now the row disappears.
    show(viewOf([99, 97], [101]));
    lift(list("Bids"), pointer);
    expect(selected[1]).toEqual({ side: "bid", price: "98", size: "7", total: 9 });
    expect(selected).toHaveLength(2);
  });

  test(`${name} selects nothing if the prices were gone in between`, () => {
    const { selected, show, list, row } = selecting();
    fireEvent.pointerDown(row(98), pointer);
    show(blank);
    show(few);
    lift(row(98), pointer);
    fireEvent.pointerDown(row(98), pointer);
    show(blank);
    lift(list("Bids"), pointer);
    expect(selected).toEqual([]);
    // The next press counts again.
    show(few);
    fireEvent.pointerDown(row(98), pointer);
    lift(row(98), pointer);
    expect(selected).toHaveLength(1);
  });

  test(`${name} that moves, scrolls or opens a menu selects nothing`, () => {
    const { selected, list, row } = selecting();
    for (const moved of [{ clientY: 60 }, { clientX: 60 }]) {
      fireEvent.pointerDown(row(98), pointer);
      lift(row(97), { ...pointer, ...moved });
    }
    fireEvent.pointerDown(row(98), pointer);
    list("Bids").scrollTop = 1;
    fireEvent.scroll(list("Bids"));
    lift(row(98), pointer);
    fireEvent.pointerDown(row(98), pointer);
    fireEvent.contextMenu(row(98));
    lift(row(98), pointer);
    // This one scrolls the page.
    fireEvent.pointerDown(row(98), pointer);
    fireEvent.wheel(row(98));
    lift(row(98), pointer);
    fireEvent.pointerDown(row(98), { ...pointer, button: 2 });
    lift(row(98), { ...pointer, button: 2 }, false);
    // The browser takes a gesture over. No click follows.
    fireEvent.pointerDown(row(98), pointer);
    fireEvent.pointerCancel(row(98), pointer);
    expect(selected).toEqual([]);
    // A small movement is no gesture.
    fireEvent.pointerDown(row(98), pointer);
    lift(row(98), { ...pointer, clientX: 59 });
    expect(selected).toHaveLength(1);
  });

  test(`the keyboard goes on from the price that ${name} has selected`, () => {
    const { selected, list, row } = selecting();
    fireEvent.pointerDown(row(98), pointer);
    lift(row(98), pointer);
    expect(row(98).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(list("Bids"), { key: "ArrowDown" });
    fireEvent.keyDown(list("Bids"), { key: "Enter" });
    expect(selected.map(({ price }) => price)).toEqual(["98", "97"]);
  });
}

test("a mouse needs no click, because browsers send none if the row was replaced", () => {
  const { selected, row } = selecting();
  fireEvent.pointerDown(row(101), mouse);
  lift(row(101), mouse, false);
  expect(selected).toEqual([{ side: "ask", price: "101", size: "1", total: 1 }]);
  // This one went down somewhere else on the page.
  lift(row(101), mouse);
  expect(selected).toHaveLength(1);
});

test("a finger selects with its click, or it could reach what is behind a closed ladder", () => {
  const { selected, row } = selecting();
  fireEvent.pointerDown(row(101), finger);
  fireEvent.pointerUp(row(101), finger);
  expect(selected).toHaveLength(0);
  fireEvent.click(row(101), { ...finger, detail: 1 });
  expect(selected).toHaveLength(1);
});

test("a finger selects in Safari, where its click has the id of the mouse", () => {
  const { selected, row } = selecting();
  fireEvent.pointerDown(row(98), { ...finger, pointerId: 2 });
  fireEvent.pointerUp(row(98), { ...finger, pointerId: 2 });
  fireEvent(
    row(98),
    new PointerEvent("click", { ...mouse, pointerId: 1, detail: 1, bubbles: true }),
  );
  expect(selected.map(({ price }) => price)).toEqual(["98"]);
});

test("a mouse and a finger that are down at the same time do not mix up their prices", () => {
  const { selected, row } = selecting();
  const [first, second] = [
    { ...mouse, pointerId: 1 },
    { ...finger, pointerId: 2 },
  ];
  fireEvent.pointerDown(row(98), first);
  fireEvent.pointerDown(row(97), second);
  lift(row(98), first);
  fireEvent.pointerCancel(row(98), first);
  expect(selected).toEqual([]);
  lift(row(97), second);
  expect(selected.map(({ price }) => price)).toEqual(["97"]);
});

test("a second finger and the space between the rows select nothing", () => {
  const { selected, list, row } = selecting();
  fireEvent.pointerDown(row(98), finger);
  fireEvent.pointerDown(row(97), { ...finger, isPrimary: false });
  lift(row(98), finger);
  expect(selected.map(({ price }) => price)).toEqual(["98"]);
  fireEvent.pointerDown(list("Bids"), finger);
  lift(row(98), finger);
  expect(selected).toHaveLength(1);
});

test("a pen selects a price that is gone when it leaves the screen, because no click follows", () => {
  const { selected, show, row } = selecting();
  const pen = { ...mouse, pointerType: "pen" };
  fireEvent.pointerDown(row(98), pen);
  show(viewOf([99, 97], [101]));
  fireEvent.pointerUp(row(97), pen);
  expect(selected).toEqual([{ side: "bid", price: "98", size: "1", total: 2 }]);
  // With its row still there, it waits for the click, like a finger.
  fireEvent.pointerDown(row(99), pen);
  fireEvent.pointerUp(row(99), pen);
  expect(selected).toHaveLength(1);
  fireEvent.click(row(99), { ...pen, detail: 1 });
  expect(selected).toHaveLength(2);
});

test("a click without a press comes from assistive technology and counts", () => {
  const { selected, row } = selecting();
  fireEvent.click(row(98), { detail: 0 });
  fireEvent.click(row(97).lastElementChild!, { detail: 1 });
  // Nor does it matter how the last press ended.
  fireEvent.pointerDown(row(98), mouse);
  lift(row(98), mouse, false);
  fireEvent.click(row(99), { detail: 0 });
  fireEvent.pointerDown(row(98), finger);
  lift(row(98), finger);
  fireEvent.click(row(99), { detail: 1 });
  fireEvent.pointerDown(row(98), finger);
  fireEvent.pointerCancel(row(98), finger);
  fireEvent.click(row(97), { detail: 1 });
  const prices = selected.map(({ price }) => price);
  expect(prices).toEqual(["98", "97", "98", "99", "98", "99", "97"]);
});

/** What a screen reader is told about the list: the row that the keyboard has reached. */
const reached = (list: HTMLElement) => {
  const id = list.getAttribute("aria-activedescendant");
  const row = id && list.querySelector(`[id="${id}"]`);
  return row ? row.getAttribute("data-price") : null;
};

test("the keyboard moves along the prices and selects what is there now", () => {
  const { selected, show, list, row } = selecting();
  const bids = list("Bids");
  const press = (key: string, more = {}) => fireEvent.keyDown(bids, { key, ...more });
  press("Enter");
  expect([reached(bids), selected.length]).toEqual([null, 0]);
  press("ArrowDown");
  expect(reached(bids)).toBe("99");
  press("ArrowDown");
  press("ArrowDown");
  press("ArrowDown");
  expect(reached(bids)).toBe("97");
  press("ArrowUp");
  expect(reached(bids)).toBe("98");
  expect(row(98).getAttribute("aria-selected")).toBe("true");
  expect(row(98).getAttribute("aria-label")).toBe("98, Size 1, Total 2");
  // It stays with its price, whatever moves.
  show(viewOf([100, 99, 98], [101], { 98: "5" }));
  expect(reached(bids)).toBe("98");
  press("Enter");
  press("Enter", { repeat: true });
  press(" ");
  const level = { side: "bid", price: "98", size: "5", total: 7 } as const;
  expect(selected).toEqual([level, level]);
  // The price is gone. Its neighbor is another one.
  show(viewOf([100, 99, 97, 96], [101]));
  expect(reached(bids)).toBeNull();
  press("Enter");
  expect(selected).toHaveLength(2);
  press("End");
  expect(reached(bids)).toBe("96");
  press("Home");
  expect(reached(bids)).toBe("100");
  show(blank);
  for (const key of ["ArrowDown", "Enter", " "]) press(key);
  expect([reached(bids), selected.length]).toEqual([null, 2]);
});

test("the keyboard goes on from the old place when its price is gone", () => {
  const { show, list } = selecting(viewOf(range(100, 50, -1), [103]), { height: 280 });
  const bids = list("Bids");
  for (let step = 0; step < 6; step++) fireEvent.keyDown(bids, { key: "ArrowDown" });
  expect(reached(bids)).toBe("95");
  // Two better bids move it down before it goes.
  show(viewOf(range(102, 50, -1), [103]));
  expect(reached(bids)).toBe("95");
  show(viewOf([...range(102, 7, -1), ...range(94, 40, -1)], [103]));
  expect(reached(bids)).toBeNull();
  fireEvent.keyDown(bids, { key: "ArrowUp" });
  expect(reached(bids)).toBe("96");
});

test("a price that has been scrolled away is not selected until the keyboard is back at it", () => {
  const { selected, list } = selecting(many, { height: 100, rowHeight: 20 });
  const bids = list("Bids");
  // The page does not scroll along with the list.
  expect(fireEvent.keyDown(bids, { key: "ArrowDown" })).toBe(false);
  expect(fireEvent.keyDown(bids, { key: "Tab" })).toBe(true);
  const scrollTo = (distance: number) => {
    bids.scrollTop = distance;
    fireEvent.scroll(bids);
  };
  // One pixel of it is enough, but none is not, even if the row is still mounted.
  scrollTo(19);
  expect(reached(bids)).toBe("1000");
  scrollTo(20);
  expect(bids.getAttribute("aria-activedescendant")).toBeNull();
  fireEvent.keyDown(bids, { key: "Enter" });
  expect(selected).toEqual([]);
  fireEvent.keyDown(bids, { key: "ArrowDown" });
  expect(reached(bids)).toBe("999");
  scrollTo(2000);
  fireEvent.keyDown(bids, { key: "ArrowDown" });
  expect([reached(bids), bids.scrollTop]).toEqual(["998", 40]);
  fireEvent.keyDown(bids, { key: "PageDown" });
  expect([reached(bids), bids.scrollTop]).toEqual(["993", 60]);
  scrollTo(40);
  expect(bids.getAttribute("aria-activedescendant")).toBeNull();
  scrollTo(41);
  expect(reached(bids)).toBe("993");
});

/** The same market with the best bid at another price. */
const bidding = (best: number, without?: number) =>
  viewOf(
    range(best, 200, -1).filter((price) => price !== without),
    range(best + 1, 200, 1),
  );

/** Five of 200 bids are in view, and the keyboard has reached the first one below them. */
function following(options?: RenderOptions) {
  const all = selecting(bidding(1000), { height: 100, rowHeight: 20 }, options);
  const bids = all.list("Bids");
  act(() => bids.focus());
  fireEvent.keyDown(bids, { key: "Home" });
  fireEvent.keyDown(bids, { key: "PageDown" });
  expect([reached(bids), bids.scrollTop]).toEqual(["995", 20]);
  return { ...all, bids };
}

test("the list follows the price that the keyboard has reached, and comes back with it", () => {
  const { bids, show, selected } = following();
  show(bidding(1010));
  expect([reached(bids), bids.scrollTop]).toEqual(["995", 220]);
  // The browser reports that too, and it must not look like somebody who scrolls.
  fireEvent.scroll(bids);
  show(bidding(1020));
  expect([reached(bids), bids.scrollTop]).toEqual(["995", 420]);
  show(bidding(1000));
  expect([reached(bids), bids.scrollTop]).toEqual(["995", 20]);
  show(bidding(995));
  expect([reached(bids), bids.scrollTop]).toEqual(["995", 0]);

  // Without the price, the list stands still.
  show(bidding(1010));
  show(bidding(1010, 995));
  expect([reached(bids), bids.scrollTop]).toEqual([null, 220]);
  show(bidding(1030, 995));
  expect([reached(bids), bids.scrollTop]).toEqual([null, 220]);
  fireEvent.keyDown(bids, { key: "Enter" });
  expect(selected).toEqual([]);
  show(blank);
  show(bidding(1020));
  expect([reached(bids), bids.scrollTop]).toEqual(["995", 420]);
});

for (const [name, interrupt] of [
  ["a wheel", (bids: HTMLElement) => fireEvent.wheel(bids)],
  ["a pointer", (bids: HTMLElement) => fireEvent.pointerDown(bids, mouse)],
  ["another element with the focus", (bids: HTMLElement) => act(() => bids.blur())],
  ["a scrollbar", (bids: HTMLElement) => fireEvent.scroll(bids, { target: { scrollTop: 222 } })],
  [
    "a scroll to the start",
    (bids: HTMLElement) => fireEvent.scroll(bids, { target: { scrollTop: 0 } }),
  ],
] as const)
  test(`${name} ends that, and the next key begins it again`, () => {
    const { bids, show } = following();
    show(bidding(1010));
    interrupt(bids);
    const { scrollTop } = bids;
    show(bidding(1015));
    fireEvent.scroll(bids);
    expect(bids.scrollTop).toBe(scrollTop);
    act(() => bids.focus());
    fireEvent.keyDown(bids, { key: "ArrowDown" });
    expect([reached(bids), bids.scrollTop]).toEqual(["994", 340]);
    show(bidding(1020));
    expect([reached(bids), bids.scrollTop]).toEqual(["994", 440]);
  });

test("a key scrolls no further than it has to, from where the list is by now", () => {
  const { bids, show } = following();
  show(bidding(1010));
  // The row above is in view already.
  fireEvent.keyDown(bids, { key: "ArrowUp" });
  expect([reached(bids), bids.scrollTop]).toEqual(["996", 220]);
});

test("the keyboard brings the list back to its price, but only if there is one", () => {
  const { bids, show, list } = following();
  // Another window has the focus for a while. The list keeps it in this one.
  fireEvent.blur(bids);
  show(bidding(1010));
  expect(bids.scrollTop).toBe(220);
  const scrollTo = (distance: number, element = bids) => {
    element.scrollTop = distance;
    fireEvent.scroll(element);
  };
  fireEvent.scroll(bids);
  scrollTo(1000);
  act(() => bids.blur());
  act(() => bids.focus());
  expect([reached(bids), bids.scrollTop]).toEqual(["995", 300]);

  const asks = list("Asks");
  scrollTo(1000, asks);
  act(() => asks.focus());
  show(bidding(1020));
  expect(asks.scrollTop).toBe(1000);
  // Otherwise, a page that scrolls smoothly would be a scroll of somebody's own.
  expect(asks.style.scrollBehavior).toBe("auto");
});

test("Tab goes to a price that assistive technology has selected", () => {
  const { list, row } = selecting(bidding(1000), { height: 100, rowHeight: 20 });
  // A click like that leaves the focus where it was.
  fireEvent.click(row(998), { detail: 0 });
  fireEvent.scroll(list("Bids"), { target: { scrollTop: 1000 } });
  act(() => list("Bids").focus());
  expect([reached(list("Bids")), list("Bids").scrollTop]).toEqual(["998", 40]);
});

test("somebody can scroll to where the list has been by itself", () => {
  const { bids, show, row } = following();
  show(bidding(1010));
  fireEvent.scroll(bids);
  for (const distance of [2000, 220]) {
    fireEvent.wheel(bids);
    bids.scrollTop = distance;
    fireEvent.scroll(bids);
  }
  // The first row in view.
  expect(row(999)).not.toBeNull();
});

test("a press counts while the browser still reports how the list has scrolled by itself", () => {
  const { bids, show, row, selected } = following();
  show(bidding(1010));
  fireEvent.pointerDown(row(996), mouse);
  fireEvent.scroll(bids);
  lift(row(996), mouse);
  expect(selected.map(({ price }) => price)).toEqual(["996"]);
});

/** The first and the last price that somebody sees, or nothing where a row is missing. */
const inView = (list: HTMLElement, rowHeight = 20) => {
  const from = Math.abs(list.scrollTop);
  const count = Math.ceil((from + parseInt(list.style.height)) / rowHeight);
  const rows = [Math.floor(from / rowHeight) + 1, count];
  return rows.map((place) =>
    list.querySelector(`[aria-posinset="${place}"]`)?.getAttribute("data-price"),
  );
};

for (const [name, interrupt] of [
  ["a wheel", (bids: HTMLElement) => fireEvent.wheel(bids)],
  ["a pointer", (bids: HTMLElement) => fireEvent.pointerDown(bids, mouse)],
  ["a blur", (bids: HTMLElement) => bids.blur()],
] as const)
  test(`${name} right after a scroll leaves the rows where the list is`, () => {
    const { bids, show } = following();
    act(() => {
      bids.scrollTop = 2000;
      // React has not rendered this yet when the next event comes.
      fireEvent.scroll(bids);
      interrupt(bids);
    });
    expect(inView(bids)).toEqual(["900", "896"]);
    show(bidding(1010));
    expect(inView(bids)).toEqual(["910", "906"]);
  });

test("a scroll whose event has not come yet counts all the same", () => {
  const { bids, show, selected } = following();
  bids.scrollTop = 2000;
  fireEvent.keyDown(bids, { key: "Enter" });
  expect(selected).toEqual([]);
  bids.scrollTop = 60;
  fireEvent.keyDown(bids, { key: "ArrowDown" });
  expect([reached(bids), bids.scrollTop]).toEqual(["994", 60]);
  // Nor does the list go back to its row if the book changes first.
  displace(bids, 2000);
  show(bidding(1000));
  expect(bids.scrollTop).toBe(2000);
  expect(inView(bids)).toEqual(["900", "896"]);
});

test("Enter right after a scroll does not select what is out of sight by then", () => {
  const { bids, selected } = following();
  act(() => {
    fireEvent.scroll(bids, { target: { scrollTop: 2000 } });
    fireEvent.keyDown(bids, { key: "Enter" });
  });
  expect(selected).toEqual([]);
});

test("a press does not count if a key has scrolled the list since", () => {
  const { bids, selected, row } = following();
  fireEvent.pointerDown(row(996), mouse);
  fireEvent.keyDown(bids, { key: "End" });
  lift(bids, mouse);
  expect(selected).toEqual([]);
});

test("a press does not count if somebody has scrolled since, even before the event of that", () => {
  const { bids, selected, row } = following();
  fireEvent.pointerDown(row(997), mouse);
  bids.scrollTop = 40;
  lift(row(997), mouse);
  expect(selected).toEqual([]);
});

test("a press counts if the list has moved before it, even without an event of that", () => {
  const { bids, selected, row } = following();
  displace(bids, 0);
  fireEvent.pointerDown(row(998), mouse);
  lift(row(998), mouse);
  expect(selected.map(({ price }) => price)).toEqual(["998"]);
});

test("a key right after a scroll goes on from where the list is", () => {
  const { bids } = following();
  act(() => {
    bids.scrollTop = 60;
    fireEvent.scroll(bids);
    fireEvent.keyDown(bids, { key: "ArrowDown" });
  });
  expect([reached(bids), bids.scrollTop]).toEqual(["994", 60]);

  const { getByRole } = render(<OrderBookLadder view={many} height={100} rowHeight={20} />);
  const table = getByRole("rowgroup", { name: "Bids" });
  act(() => {
    table.scrollTop = 2000;
    fireEvent.scroll(table);
    fireEvent.keyDown(table, { key: "ArrowDown" });
  });
  expect(table.scrollTop).toBe(2020);
});

for (const [name, move, first] of [
  ["a scroll", (bids: HTMLElement) => fireEvent.scroll(bids, { target: { scrollTop: 2000 } }), 910],
  ["a wheel", (bids: HTMLElement) => fireEvent.wheel(bids), 1009],
] as const)
  test(`an update between ${name} and its render does not move the list`, () => {
    const { bids, show } = following();
    act(() => {
      move(bids);
      // React 18 renders this first, and only then what comes from the event.
      flushSync(() => show(bidding(1010)));
      expect(inView(bids)).toEqual([`${first}`, `${first - 4}`]);
    });
    fireEvent.scroll(bids);
    expect(inView(bids)).toEqual([`${first}`, `${first - 4}`]);
  });

/** Without a box, a list says that it is at its start and does not scroll. Later it is back where
 * it was. */
function hide(list: HTMLElement) {
  list.style.display = "none";
  Object.defineProperty(list, "scrollTop", { get: () => 0, set() {}, configurable: true });
  return () => {
    list.style.display = "";
    delete (list as { scrollTop?: number }).scrollTop;
  };
}

test("a list that was hidden comes back with its rows", () => {
  const { bids, show } = following();
  let unhide = hide(bids);
  show(bidding(1100));
  unhide();
  // Before an update could bring it to its price.
  fireEvent.wheel(bids);
  expect(inView(bids)).toEqual(["1099", "1095"]);

  fireEvent.keyDown(bids, { key: "End" });
  fireEvent.keyDown(bids, { key: "PageUp" });
  expect([reached(bids), bids.scrollTop]).toEqual(["906", 3880]);
  unhide = hide(bids);
  show(bidding(1090));
  unhide();
  show(bidding(1080));
  expect([reached(bids), bids.scrollTop]).toEqual(["906", 3480]);
});

test("the keyboard works where nothing is laid out, as in the tests of an app", () => {
  const { selected, list } = selecting(many, { height: 100, rowHeight: 20 });
  const bids = list("Bids");
  Object.defineProperty(bids, "clientHeight", { value: 0 });
  act(() => bids.focus());
  for (const key of ["Home", "PageDown", "PageDown", "Enter", "End", "Enter", "Home", "Enter"]) {
    fireEvent.keyDown(bids, { key });
  }
  expect(selected.map(({ price }) => price)).toEqual(["990", "801", "1000"]);
});

test("a list that a smaller book cuts short still follows the keyboard", () => {
  const { bids, show } = following();
  fireEvent.keyDown(bids, { key: "End" });
  expect([reached(bids), bids.scrollTop]).toEqual(["801", 3900]);
  // There are only 100 bids for a moment, so the browser moves the list to their end.
  displace(bids, 1900);
  show(viewOf(range(1000, 100, -1), [1001]));
  show(bidding(1000));
  expect([reached(bids), bids.scrollTop]).toEqual(["801", 3900]);
});

test("a hidden list says that it is at its start, but gets its place back", () => {
  const { list, show } = selecting(bidding(1000), { height: 100, rowHeight: 20 });
  const bids = list("Bids");
  bids.scrollTop = 2000;
  fireEvent.scroll(bids);
  const unhide = hide(bids);
  show(bidding(1001));
  unhide();
  expect(inView(bids)).toEqual(["901", "897"]);
});

/** Set where a list is, without an event. That is what a browser does when it moves in the page. */
function displace(list: HTMLElement, scrollTop: number) {
  list.scrollTop = scrollTop;
}

test("a list that has moved in the page has its rows where it is now", () => {
  const { list, show, row, selected } = selecting(bidding(1000), { height: 100, rowHeight: 20 });
  const bids = list("Bids");
  bids.scrollTop = 2000;
  fireEvent.scroll(bids);
  expect(inView(bids)).toEqual(["900", "896"]);
  fireEvent.pointerDown(row(900), mouse);
  displace(bids, 0);
  show(bidding(1001));
  expect(inView(bids)).toEqual(["1001", "997"]);
  // Another row is under the pointer now.
  lift(row(1001), mouse);
  expect(selected).toEqual([]);
});

test("a list that has moved in the page still follows the keyboard", () => {
  const { bids, show } = following();
  fireEvent.keyDown(bids, { key: "ArrowUp" });
  displace(bids, 0);
  show(bidding(1000));
  // As it was, and not only so far that the row is in view.
  expect([reached(bids), bids.scrollTop]).toEqual(["996", 20]);
  fireEvent.keyDown(bids, { key: "ArrowDown" });
  displace(bids, 0);
  show(bidding(1010));
  expect([reached(bids), bids.scrollTop]).toEqual(["995", 220]);
});

test("a list that somebody has scrolled before React was there keeps its place", () => {
  const ui = <OrderBookLadder view={many} height={100} rowHeight={20} />;
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(ui);
  const bids = container.querySelector<HTMLElement>(".db-levels")!;
  displace(bids, 2000);
  render(ui, { container, hydrate: true });
  expect(bids.scrollTop).toBe(2000);
  expect(bids.querySelector('[aria-rowindex="102"]')?.textContent).toStartWith("900");
});

test("a key with a modifier belongs to the browser or to the app", () => {
  const { bids, selected } = following();
  for (const modifier of ["ctrlKey", "metaKey", "altKey"]) {
    for (const key of ["PageDown", "ArrowUp", "End", "Enter", " "]) {
      const isLeftAlone = fireEvent.keyDown(bids, { key, [modifier]: true });
      expect([modifier, key, isLeftAlone]).toEqual([modifier, key, true]);
    }
  }
  expect([reached(bids), bids.scrollTop, selected]).toEqual(["995", 20, []]);
});

test("coming back to the window does not undo what somebody has scrolled", () => {
  const { bids, show } = following();
  const leave = () => fireEvent.blur(bids);
  const comeBack = () => fireEvent.focus(bids);
  bids.scrollTop = 2000;
  fireEvent.scroll(bids);
  leave();
  comeBack();
  show(bidding(1010));
  expect(bids.scrollTop).toBe(2000);
  // Without that, the list still follows.
  fireEvent.keyDown(bids, { key: "ArrowDown" });
  expect([reached(bids), bids.scrollTop]).toEqual(["994", 320]);
  leave();
  show(bidding(1020));
  comeBack();
  show(bidding(1030));
  expect([reached(bids), bids.scrollTop]).toEqual(["994", 640]);
});

test("the list keeps the focus of a shadow root while another window has it", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const container = host.attachShadow({ mode: "open" }).appendChild(document.createElement("div"));
  const { bids, show } = following({ container });
  expect(document.activeElement).toBe(host);
  fireEvent.blur(bids);
  show(bidding(1010));
  expect(bids.scrollTop).toBe(220);
  host.remove();
});

test("rows stay while Safari shows what is beyond the end of a list", () => {
  const { list } = selecting(many, { height: 400, rowHeight: 20 });
  const bids = list("Bids");
  bids.scrollTop = -200;
  fireEvent.scroll(bids);
  expect(bids.querySelector('[data-price="1000"]')).not.toBeNull();
});

test("the keyboard scrolls freely once prices can no longer be selected", () => {
  const { bids, rerender, getByRole } = following();
  rerender(<OrderBookLadder view={many} height={100} rowHeight={20} />);
  const table = getByRole("rowgroup", { name: "Bids" });
  expect(table).toBe(bids);
  fireEvent.keyDown(table, { key: "End" });
  expect(table.scrollTop).toBe(3900);
});

test("the list stands still once prices can no longer be selected", () => {
  const { bids, rerender, getByRole } = following();
  rerender(<OrderBookLadder view={bidding(1010)} height={100} rowHeight={20} />);
  expect(getByRole("rowgroup", { name: "Bids" })).toBe(bids);
  expect(bids.scrollTop).toBe(20);
  expect(bids.querySelector('[aria-rowindex="3"]')?.textContent).toStartWith("1009");
});

test("a page is at least one row", () => {
  const { list } = selecting(few, { height: 20, rowHeight: 28 });
  fireEvent.keyDown(list("Bids"), { key: "Home" });
  fireEvent.keyDown(list("Bids"), { key: "PageDown" });
  expect(reached(list("Bids"))).toBe("98");
});

test("rows are there when a book comes back with fewer levels than somebody has scrolled", () => {
  const { show, list, row } = selecting(many, { height: 100, rowHeight: 20 });
  list("Bids").scrollTop = 3000;
  fireEvent.scroll(list("Bids"));
  expect(row(1000)).toBeNull();
  show(few);
  expect(row(99)).not.toBeNull();
});

test("stacked asks grow upward, so every key moves the way it points", () => {
  const { container, list } = selecting(many, { layout: "stacked", height: 100, rowHeight: 20 });
  const names = [...container.querySelectorAll("[role=listbox], .db-middle")].map(
    (element) => element.getAttribute("aria-label") ?? element.textContent,
  );
  expect(names).toEqual(["Asks", "Spread 1", "Bids"]);
  const asks = list("Asks");
  const prices = () =>
    [...asks.querySelectorAll("[data-price]")].map((row) => Number(row.getAttribute("data-price")));
  // From the top to the bottom, the best ask last.
  expect(prices()).toEqual(range(1012, 12, -1));
  const best = asks.lastElementChild!.lastElementChild!;
  expect(best.getAttribute("aria-posinset")).toBe("200");
  expect(best.getAttribute("aria-setsize")).toBe("200");
  fireEvent.keyDown(asks, { key: "ArrowUp" });
  expect(reached(asks)).toBe("1001");
  fireEvent.keyDown(asks, { key: "ArrowUp" });
  expect(reached(asks)).toBe("1002");
  fireEvent.keyDown(asks, { key: "ArrowDown" });
  expect(reached(asks)).toBe("1001");
  fireEvent.keyDown(asks, { key: "PageUp" });
  expect(reached(asks)).toBe("1006");
  // Six rows from the bottom do not fit into five, so one is scrolled.
  expect(asks.scrollTop).toBe(-20);
  fireEvent.keyDown(asks, { key: "Home" });
  expect([reached(asks), asks.scrollTop]).toEqual(["1200", -3900]);
  expect(prices()).toHaveLength(8);
  fireEvent.keyDown(asks, { key: "End" });
  expect([reached(asks), Math.abs(asks.scrollTop)]).toEqual(["1001", 0]);
});

test("without a listener it is a table that the keyboard scrolls", () => {
  const { getByRole, queryByRole, getAllByRole } = render(
    <OrderBookLadder view={many} layout="stacked" height={100} rowHeight={20} />,
  );
  expect(queryByRole("listbox")).toBeNull();
  expect(getByRole("table", { name: "Asks" }).getAttribute("aria-rowcount")).toBe("201");
  // Hidden from sight above the bids, but not from a screen reader.
  expect(getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(
    ["Price", "Size", "Total", "Price", "Size", "Total"], // prettier-ignore
  );
  const asks = getByRole("rowgroup", { name: "Asks" });
  expect(asks.querySelector('[data-price="1001"]')!.getAttribute("aria-rowindex")).toBe("201");
  fireEvent.keyDown(asks, { key: "ArrowUp" });
  expect(asks.scrollTop).toBe(-20);
  fireEvent.keyDown(asks, { key: "PageUp" });
  expect(asks.scrollTop).toBe(-120);
  fireEvent.keyDown(asks, { key: "Home" });
  expect(asks.scrollTop).toBe(-3900);
  fireEvent.scroll(asks);
  expect(asks.querySelector('[data-price="1200"]')).not.toBeNull();
  fireEvent.keyDown(asks, { key: "Enter" });
  expect(asks.getAttribute("aria-activedescendant")).toBeNull();
});

test("only the rows on screen are formatted", () => {
  let calls = 0;
  const formatPrice = (price: string) => (calls++, `$${price}`);
  const { getAllByRole } = render(
    <OrderBookLadder view={many} height={100} rowHeight={20} formatPrice={formatPrice} />,
  );
  expect(calls).toBe(2 * getAllByRole("rowgroup")[0]!.querySelectorAll("[data-price]").length);
  expect(calls).toBeLessThan(30);
});

test("a row that has not changed is not rendered again", () => {
  const { show, row, list } = selecting(few);
  const before = row(97);
  const observer = new MutationObserver(() => {});
  observer.observe(list("Bids"), {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  show(viewOf([99, 98, 97], [101, 102, 103]));
  expect(observer.takeRecords()).toHaveLength(0);
  expect(row(97)).toBe(before);
});

test("only a new size flashes, every time", () => {
  const { show, row } = selecting(few);
  const cell = () => row(98).children[2]!;
  const [before, first] = [row(98), cell()];
  expect(before.className).toBe("db-row");
  show(viewOf([99, 98, 97], [101], { 98: "2" }));
  const second = cell();
  // A new element starts the animation of the style sheet again.
  expect(second).not.toBe(first);
  expect(before.className).toBe("db-row db-changed");
  show(few);
  expect(cell()).not.toBe(second);
  expect(row(98)).toBe(before);
  expect(row(99).className).toBe("db-row");
});

test("every row of a side reserves the same width for its price, as text of the longest", () => {
  const width = () =>
    [...container.querySelectorAll<HTMLElement>(".db-side")].map((side) =>
      side.style.getPropertyValue("--db-price-width"),
    );
  const { container, rerender } = render(<OrderBookLadder view={viewOf([99.25, 99], [100])} />);
  expect(width()).toEqual(["calc(5ch + 0.5rem)", "calc(3ch + 0.5rem)"]);
  rerender(<OrderBookLadder view={few} formatPrice={(price) => `${price}.00 EUR`} />);
  expect(width()).toEqual(["calc(9ch + 0.5rem)", "calc(10ch + 0.5rem)"]);
  rerender(<OrderBookLadder view={blank} />);
  expect(width()).toEqual(["calc(0ch + 0.5rem)", "calc(0ch + 0.5rem)"]);
});

test("stacked sides line up where one of them has a digit more", () => {
  const view = viewOf([999, 998], [1000, 1001]);
  const { container, rerender } = render(<OrderBookLadder view={view} layout="stacked" />);
  const widths = () =>
    Array.from(container.querySelectorAll<HTMLElement>(".db-side"), ({ style }) =>
      style.getPropertyValue("--db-price-width"),
    );
  expect(widths()).toEqual(["calc(4ch + 0.5rem)", "calc(4ch + 0.5rem)"]);
  rerender(<OrderBookLadder view={view} />);
  expect(widths()).toEqual(["calc(3ch + 0.5rem)", "calc(4ch + 0.5rem)"]);
});

test("rows follow a change of their height, and of the levels behind them", () => {
  const ui = (view: OrderBookView, rowHeight: number) => (
    <OrderBookLadder view={view} layout="stacked" rowHeight={rowHeight} />
  );
  const { container, rerender } = render(ui(few, 20));
  const row = () => container.querySelector<HTMLElement>("[data-price='102']")!;
  expect([row().style.bottom, row().getAttribute("aria-rowindex")]).toEqual(["20px", "3"]);
  rerender(ui(few, 30));
  expect([row().style.bottom, row().style.height]).toEqual(["30px", "30px"]);
  rerender(ui(viewOf([99], [101, 102, 103, 104]), 30));
  expect(row().getAttribute("aria-rowindex")).toBe("4");
});

test("speaks another language, and leaves out what is in the middle for something else", () => {
  const labels = { bids: "Geld", asks: "Brief", price: "Preis", size: "Menge", spread: "Spanne" };
  const { container, getByRole, rerender } = render(
    <OrderBookLadder view={few} layout="stacked" labels={labels} />,
  );
  expect(container.textContent).toStartWith("PreisMengeTotal");
  expect(container.textContent).toContain("Spanne 2");
  const formatPrice = (price: string) => `${price},00`;
  rerender(
    <OrderBookLadder view={few} layout="stacked" labels={labels} formatPrice={formatPrice} />,
  );
  expect(container.textContent).toContain("Spanne 2,00");
  expect(getByRole("table", { name: "Geld" })).toBeDefined();
  rerender(
    <OrderBookLadder view={blank} layout="stacked" labels={labels} formatPrice={formatPrice} />,
  );
  expect(container.querySelector(".db-middle")!.textContent).toBe("Spanne -");
  rerender(
    <OrderBookLadder view={few} layout="stacked">
      Last trade 100
    </OrderBookLadder>,
  );
  expect(container.querySelector(".db-middle")!.textContent).toBe("Last trade 100");
});

test("a word that a translation lacks stays English", () => {
  const labels = { bids: "Geld", asks: undefined, spread: undefined };
  const { container, getByRole } = render(
    <OrderBookLadder view={few} layout="stacked" labels={labels} />,
  );
  expect(getByRole("table", { name: "Geld" })).toBeDefined();
  expect(getByRole("table", { name: "Asks" })).toBeDefined();
  expect(container.querySelector(".db-middle")!.textContent).toBe("Spread 2");
});

test("spread and total show their digits, but not those of floating point", () => {
  for (const [bid, ask, spread] of [
    [0.1, 0.3, "0.2"],
    [0.0000012, 0.0000013, "0.0000001"],
    [47000, 47001.5, "1.5"],
  ] as const) {
    const view = viewOf([bid], [ask]);
    const { container, unmount } = render(<OrderBookLadder view={view} layout="stacked" />);
    expect(container.querySelector(".db-middle")!.textContent).toBe(`Spread ${spread}`);
    unmount();
  }
  const totals = [
    ["0.0000001", "0.0000001"],
    ["0.00000000000000000000025", "0.00000000000000000000025"],
    ["1500000000000000000000", "1500000000000000000000"],
  ] as const;
  for (const [size, total] of totals) {
    const view = viewOf([1], [2], { 1: size });
    const { container, unmount } = render(<OrderBookLadder view={view} />);
    expect(container.querySelector("[data-price='1']")!.textContent).toBe(`1${size}${total}`);
    unmount();
  }
  const view = { ...viewOf([1], [2]), spread: -2.5e-7 };
  const { container } = render(<OrderBookLadder view={view} layout="stacked" />);
  expect(container.querySelector(".db-middle")!.textContent).toBe("Spread -0.00000025");
});

test("takes a class and styles, and keeps its height without prices", () => {
  const { container, rerender } = render(
    <OrderBookLadder
      view={blank}
      height={100}
      className="panel"
      style={{ colorScheme: "dark", "--db-bid": "lime" }}
    />,
  );
  const ladder = container.firstElementChild as HTMLElement;
  expect(ladder.className).toBe("db-ladder panel");
  expect(ladder.style.getPropertyValue("--db-bid")).toBe("lime");
  for (const side of container.querySelectorAll<HTMLElement>(".db-levels")) {
    expect(side.style.height).toBe("100px");
  }
  rerender(<OrderBookLadder view={blank} />);
  expect(ladder.className).toBe("db-ladder");
  for (const size of [{ rowHeight: 0 }, { height: 0 }, { height: NaN }]) {
    expect(() => render(<OrderBookLadder view={few} {...size} />)).toThrow(RangeError);
  }
});

test("a server renders both layouts", () => {
  const html = renderToString(
    <>
      <OrderBookLadder view={few} onSelectLevel={() => {}} />
      <OrderBookLadder view={few} layout="stacked" />
    </>,
  );
  expect(html).toContain('data-layout="columns"');
  expect(html).toContain('data-layout="stacked"');
  expect(html).toContain('role="listbox"');
  expect(html).toContain("Spread 2");
});

test("the level is what the view says, with nothing for display in it", () => {
  const level: PriceLevel = few.asks[1]!;
  const { selected, row } = selecting(few, { formatPrice: (price) => `$${price}` });
  fireEvent.pointerDown(row(102), mouse);
  lift(row(102), mouse);
  expect(selected).toEqual([{ ...level, side: "ask" }]);
});

test("the recipe fills its form with the selected price", async () => {
  const time = clock();
  const book = createOrderBook({
    ...createDemoMarket({ random: () => 0.5 }).options,
    scheduler: time.scheduler,
  });
  const saved: string[] = [];
  const { container, getByLabelText, getByRole } = render(
    <AlertForm book={book} onSave={(price) => saved.push(price)} />,
  );
  await act(async () => {
    book.start();
    await Promise.resolve();
    time.advance(16);
  });
  const best = container.querySelector("[data-side=ask] [data-price]:last-child")!;
  const price = best.getAttribute("data-price")!;
  expect(price).toBe(book.getView().asks[0]!.price);
  fireEvent.pointerDown(best, mouse);
  lift(best, mouse);
  const input = getByLabelText("Tell me when the price reaches") as HTMLInputElement;
  expect(input.value).toBe(price);
  // Nothing is saved before somebody says so.
  expect(saved).toEqual([]);
  fireEvent.click(getByRole("button", { name: "Save" }));
  expect(saved).toEqual([price]);
  book.close();
});

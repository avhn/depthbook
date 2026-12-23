import { afterEach, expect, test } from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { createOrderBook, type OrderBookView, type PriceLevel } from "depthbook";
import { OrderBookLadder, type LadderLevel, type LadderProps } from "depthbook/react";
import { createMockFeed } from "depthbook/testing";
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
function selecting(view = few, props: Partial<LadderProps> = {}) {
  const selected: LadderLevel[] = [];
  const ui = (next: OrderBookView) => (
    <OrderBookLadder view={next} onSelectLevel={(level) => selected.push(level)} {...props} />
  );
  const root = render(ui(view));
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
  const { container } = render(<OrderBookLadder view={viewOf([1], [2], { 1: "0.0000001" })} />);
  expect(container.querySelector("[data-price='1']")!.textContent).toBe("10.00000010.0000001");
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
    ...createMockFeed({ random: () => 0.5 }).options,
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

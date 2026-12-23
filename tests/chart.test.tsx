import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { createOrderBook, type OrderBookView, type PriceLevel } from "depthbook";
import {
  createLadderFormat,
  DepthChart,
  type DepthChartProps,
  useOrderBook,
} from "depthbook/react";
import { createDemoMarket } from "depthbook/testing";
import { GroupingSelect } from "../examples/recipes/grouping.js";
import { clock } from "./helper.js";

afterEach(cleanup);

/** A view of these prices. Every size is 1. */
function viewOf(bids: readonly string[], asks: readonly string[]): OrderBookView {
  const side = (prices: readonly string[]) =>
    prices.map((price, index): PriceLevel => ({ price, size: "1", total: index + 1 }));
  const isComplete = bids.length > 0 && asks.length > 0;
  const [bid, ask] = [Number(bids[0]), Number(asks[0])];
  return {
    bids: side(bids),
    asks: side(asks),
    maxTotal: Math.max(bids.length, asks.length),
    mid: isComplete ? (bid + ask) / 2 : null,
    spread: isComplete ? Number((ask - bid).toFixed(9)) : null,
    imbalance: 0,
  };
}
const few = viewOf(["99", "98", "96"], ["101", "102", "104"]);
/** The same with an ask that is too far away to be drawn. */
const many = viewOf(["99", "98", "96"], ["101", "102", "104", "110"]);
const blank = viewOf([], []);

const itemsOf = (line: Element | null) =>
  Array.from(line?.children ?? [], ({ textContent }) => textContent.trim());

/** A chart that is 200 px wide, and what it shows. */
function chart(view = few, props: Partial<DepthChartProps> = {}) {
  const ui = (next: OrderBookView) => <DepthChart view={next} {...props} />;
  const root = render(ui(view));
  const find = (selector: string) => root.container.querySelector<HTMLElement>(selector);
  const plot = find(".db-plot");
  if (plot) plot.getBoundingClientRect = () => new DOMRect(10, 0, 200, 100);
  return {
    ...root,
    show: (next: OrderBookView) => root.rerender(ui(next)),
    /** The outlines of bids and asks. */
    lines: () =>
      ["bid", "ask"].map((side) =>
        find(`[data-side=${side}] > path:last-child`)!.getAttribute("d"),
      ),
    /** What the lines above and below the plot say, item by item. */
    reading: () => itemsOf(find(".db-reading")),
    // Before the first number is something empty that it can wrap after.
    axis: () => itemsOf(find(".db-axis")).slice(1),
    cursor: () => find(".db-cursor"),
    slider: root.queryByRole("slider") as HTMLInputElement,
    /** Move a pointer to a place between 0 at the left and 1 at the right. */
    point: (place: number, pointerType = "mouse") =>
      fireEvent.pointerMove(plot!, { clientX: 10 + 200 * place, pointerType }),
    plot: plot!,
  };
}

test("every level is a step at its price, as high as the total up to there", () => {
  // The last bid is 4 away from the midpoint and the edge 4.08, so a price of 1 is 245 wide.
  expect(chart().lines()).toEqual([
    "M1000 1000V1000H755V673H510V347H20V20",
    "M1000 1000V1000H1245V673H1490V347H1980V20",
  ]);
  const [area, line] = document.querySelectorAll("[data-side=bid] > path");
  expect(area?.getAttribute("d")).toBe(`${line?.getAttribute("d")}V1000Z`);
});

test("the side that ends first decides how far the chart goes", () => {
  const { lines, axis, reading } = chart(viewOf(["99", "98"], ["101", "102", "120", "121", "122"]));
  // The asks go on to the edge, because there are more of them. Those beyond it do not count.
  expect(lines()).toEqual([
    "M1000 1000V1000H510V510H20V20",
    "M1000 1000V1000H1490V510H1980V20H2000",
  ]);
  expect(axis()).toEqual(["98", "100", "102"]);
  expect(reading()).toEqual(["Midpoint 100", "Spread 2", "Max 2"]);
});

test("a range is a share of the midpoint, and nothing is made up beyond the last level", () => {
  const { lines, axis, reading, rerender } = chart(few, { range: 0.08 });
  expect(axis()).toEqual(["92", "100", "108"]);
  expect(lines()).toEqual([
    "M1000 1000V1000H875V673H750V347H500V20",
    "M1000 1000V1000H1125V673H1250V347H1500V20",
  ]);
  rerender(<DepthChart view={few} range={0.025} />);
  expect(lines()[0]).toBe("M1000 1000V1000H600V510H200V20H0");
  // A level at the very end is part of it.
  rerender(<DepthChart view={few} range={0.04} />);
  expect(lines()[0]).toBe("M1000 1000V1000H750V673H500V347H0V20");
  // Nobody offers anything as close as this. The ends still differ from the midpoint.
  rerender(<DepthChart view={few} range={0.001} />);
  expect(lines()).toEqual(["M1000 1000V1000H0", "M1000 1000V1000H2000"]);
  expect(reading()).toEqual(["Midpoint 100", "Spread 2", "Max 0"]);
  expect(axis()).toEqual(["99.9", "100", "100.1"]);
  for (const range of [0, -1, 1.1, NaN]) {
    expect(() => renderToString(<DepthChart view={few} range={range} />)).toThrow(RangeError);
  }
});

test("draws whatever a book can be", () => {
  const { lines, axis, show } = chart(viewOf(["99"], ["101"]));
  // One level per side. The best prices are also the last ones.
  expect(lines()).toEqual(["M1000 1000V1000H20V20", "M1000 1000V1000H1980V20"]);
  // The first group of a grouped view can be further away than the end of the other side.
  show({ ...viewOf(["90"], ["101"]), mid: 100 });
  expect(lines()).toEqual(["M1000 1000V1000H20V20", "M1000 1000V1000H1098V20"]);
  show({ ...viewOf(["99"], ["110"]), mid: 100 });
  expect(lines()).toEqual(["M1000 1000V1000H902V20", "M1000 1000V1000H1980V20"]);
  // No price is below zero, however far somebody has gone.
  show(viewOf(["99", "0.5"], ["101", "300"]));
  expect(axis()).toEqual(["0.0", "100", "200.0"]);
  show(viewOf(["100"], ["100"]));
  expect(lines()).toEqual(["M1000 1000V20", "M1000 1000V20"]);
  // A large grouping can leave one side without a complete group.
  const half = { ...viewOf(["99"], []), mid: 100 };
  for (const oneSided of [viewOf(["99"], []), viewOf([], ["101"]), half, blank]) {
    show(oneSided);
    expect(lines()).toEqual([null, null]);
  }
});

test("thousands of levels do not make the drawing larger than its columns", () => {
  const prices = (direction: number) =>
    Array.from({ length: 20_000 }, (_, index) => String(100_000 + direction * (index + 1)));
  const [line = ""] = chart(viewOf(prices(-1), prices(1))).lines();
  expect(line!.match(/H/g)!.length).toBeLessThanOrEqual(1000);
});

test("a pointer reads the last level up to its price, and the best prices where there is none", () => {
  const { point, reading, cursor, plot, slider } = chart(many);
  const rest = ["Midpoint 100", "Spread 2", "Max 3"];
  expect(reading()).toEqual(rest);
  // 97.96 and 102.04
  point(0.25);
  expect(reading()).toEqual(["Price 98", "Total 2", "-2.00%", "Max 3"]);
  expect(parseFloat(cursor()!.style.left)).toBeCloseTo(50 * (1 - 2 / 4.08));
  point(0.75);
  expect(reading()).toEqual(["Price 102", "Total 2", "+2.00%", "Max 3"]);
  expect(cursor()!.style.top).toBe(`${100 - (98 * 2) / 3}%`);
  // Outside of the plot, the last level counts.
  point(-1);
  expect(reading()).toEqual(["Price 96", "Total 3", "-4.00%", "Max 3"]);
  point(2);
  expect(reading()).toEqual(["Price 104", "Total 3", "+4.00%", "Max 3"]);
  point(0.55);
  expect(reading()).toEqual(rest);
  expect(cursor()).toBeNull();
  point(0.25);
  fireEvent.pointerLeave(plot, { pointerType: "mouse" });
  expect(reading()).toEqual(rest);
  // It has only looked. A finger does not move before it touches.
  expect(slider.value).toBe("50");
  fireEvent.pointerDown(plot, { clientX: 60, pointerType: "touch" });
  expect(reading()[0]).toBe("Price 98");
});

test("a level at the end of the range can be read, with as many digits as the range needs", () => {
  const { point, reading, rerender } = chart(few, { range: 0.04 });
  point(0);
  expect(reading().slice(0, 3)).toEqual(["Price 96", "Total 3", "-4.00%"]);
  rerender(<DepthChart view={few} range={1} />);
  expect(reading()[2]).toBe("-4%");
});

test("the last bits of a number do not take a level away from the end", () => {
  // 1 - 0.99 is a little more than 0.01.
  const { lines, point, reading } = chart(viewOf(["0.99"], ["1.01"]), { range: 0.01 });
  expect(lines()).toEqual(["M1000 1000V1000H0V20", "M1000 1000V1000H2000V20"]);
  point(0);
  expect(reading()[0]).toBe("Price 0.99");
  point(1);
  expect(reading()[0]).toBe("Price 1.01");
});

test("best prices that have crossed are at the midpoint", () => {
  const { lines, point, reading, cursor, show } = chart(
    viewOf(["101", "99", "98"], ["99.5", "100.5", "102.25"]),
  );
  expect(lines()).toEqual(["M1000 1000V673H387V347H0", "M1000 1000V673H1123V347H1980V20"]);
  point(0.45);
  expect(reading().slice(0, 3)).toEqual(["Price 101", "Total 1", "+0.75%"]);
  expect(cursor()!.style.left).toBe("50%");
  // Every price of a small view can have crossed.
  show(viewOf(["101"], ["99"]));
  expect(lines()).toEqual(["M1000 1000V20", "M1000 1000V20"]);
  expect(cursor()!.style.left).toBe("50%");
});

test("the reading follows the market, and is gone while the book has no prices", () => {
  const { point, reading, axis, cursor, show } = chart();
  point(0.25);
  show(viewOf(["98", "97", "95"], ["100", "101", "103"]));
  expect(reading()).toEqual(["Price 97", "Total 2", "-2.02%", "Max 3"]);
  show(blank);
  expect(reading()).toEqual(["Midpoint -", "Spread -"]);
  expect(cursor()).toBeNull();
  expect(axis()).toEqual(["", "", ""]);
  // The pointer is still there.
  show(few);
  expect(reading()[0]).toBe("Price 98");
});

test("what a finger has found stays until something else gets the focus", () => {
  const { point, reading, plot, slider } = chart();
  const finger = { pointerType: "touch", clientX: 60 };
  point(0.6, "touch");
  fireEvent.pointerUp(plot, finger);
  fireEvent.pointerLeave(plot, finger);
  expect(reading()[0]).toBe("Price 98");
  expect(document.activeElement).toBe(slider);
  // Safari does this between the touch and its click.
  act(() => slider.blur());
  fireEvent.click(plot, finger);
  expect(reading()[0]).toBe("Price 98");
  act(() => slider.blur());
  expect(reading()[0]).toBe("Midpoint 100");
  // It has scrolled the page.
  point(0.25, "touch");
  fireEvent.pointerLeave(plot, finger);
  expect(reading()[0]).toBe("Midpoint 100");
});

test("a mouse looks around without losing the place that a click or a key has chosen", () => {
  const clicked = mock();
  const { point, reading, plot, slider, container } = chart();
  container.addEventListener("click", clicked);
  point(0.75);
  fireEvent.pointerUp(plot, { clientX: 160, pointerType: "mouse" });
  // It was pressed somewhere else.
  expect(document.activeElement).toBe(document.body);
  fireEvent.click(plot, { clientX: 160 });
  // An app can react to a click around the chart, and must not see two.
  expect(clicked).toHaveBeenCalledTimes(1);
  expect(slider.value).toBe("75");
  point(0.25);
  expect(reading()[0]).toBe("Price 98");
  fireEvent.pointerLeave(plot, { pointerType: "mouse" });
  expect(reading()[0]).toBe("Price 102");
  // The mouse rests there while somebody presses a key.
  point(0.25);
  fireEvent.change(slider, { target: { value: "100" } });
  expect(reading()[0]).toBe("Price 104");
});

test("a key moves the reading and says it, but the market does not", () => {
  const { slider, reading, show } = chart();
  const said = () => slider.getAttribute("aria-valuetext");
  expect(slider.value).toBe("50");
  // Nobody listens yet.
  show(blank);
  show(few);
  expect(said()).toBe("Midpoint 100, Spread 2");
  act(() => slider.focus());
  expect(said()).toBe("Midpoint 100, Spread 2");
  fireEvent.change(slider, { target: { value: "25" } });
  expect(said()).toBe("Price 98, Total 2, -2.00%");
  expect(reading()[0]).toBe("Price 98");
  show(viewOf(["98", "97", "95"], ["100", "101", "103"]));
  expect(reading()[0]).toBe("Price 97");
  expect(said()).toBe("Price 98, Total 2, -2.00%");
  // It says when the prices are gone and when they are back, which can be others.
  show(blank);
  expect(said()).toBe("Midpoint -, Spread -");
  show(viewOf(["99.5", "98.5"], ["100.5", "101.5"]));
  expect(said()).toBe("Price 99.5, Total 1, -0.50%");
  show(few);
  expect(said()).toBe("Price 99.5, Total 1, -0.50%");
  // The market still has a midpoint when a large grouping leaves no complete group.
  show({ ...blank, mid: 100, spread: 2 });
  show({ ...blank, mid: 200, spread: 2 });
  expect(said()).toBe("Price 99.5, Total 1, -0.50%");
  show(few);
  fireEvent.change(slider, { target: { value: "24" } });
  expect(said()).toBe("Price 98, Total 2, -2.00%");
  act(() => slider.blur());
  expect(said()).toBe("Midpoint 100, Spread 2");
  // Back again, it is still at the same place.
  act(() => slider.focus());
  expect(slider.value).toBe("24");
  expect(said()).toBe("Price 98, Total 2, -2.00%");
});

test("a frame shows that keys move the reading, but not after a click", () => {
  const { slider, plot, show } = chart();
  const frame = () => plot.querySelector("svg")!.parentElement!.style.outline;
  expect(frame()).toBe("");
  act(() => slider.focus());
  expect(frame()).not.toBe("");
  fireEvent.click(plot, { clientX: 60 });
  expect(frame()).toBe("");
  fireEvent.change(slider, { target: { value: "75" } });
  expect(frame()).not.toBe("");
  show(blank);
  show(few);
  expect(frame()).not.toBe("");
  // This is how a script clicks. It does not mean the left end.
  act(() => slider.click());
  expect(slider.value).toBe("75");
});

test("the reading stays as it is while another window has the focus", () => {
  const { slider, plot, reading } = chart();
  const frame = () => plot.querySelector("svg")!.parentElement!.style.outline;
  fireEvent.click(plot, { clientX: 60 });
  // The slider stays the active element of its page.
  fireEvent.blur(slider);
  expect(reading()[0]).toBe("Price 98");
  fireEvent.focus(slider);
  expect([reading()[0], frame()]).toEqual(["Price 98", ""]);
  act(() => slider.blur());
  expect(reading()[0]).toBe("Midpoint 100");
});

test("nothing is read any more after the chart was only a picture for a while", () => {
  const { point, slider, reading, rerender } = chart();
  act(() => slider.focus());
  fireEvent.change(slider, { target: { value: "25" } });
  point(0.75);
  rerender(<DepthChart view={few} height={100} />);
  rerender(<DepthChart view={few} />);
  expect(reading()[0]).toBe("Midpoint 100");
});

test("a small chart is only a picture", () => {
  expect(chart(few, { height: 120 }).slider).not.toBeNull();
  cleanup();
  const { slider, getByRole, container } = chart(few, { height: 119 });
  expect(slider).toBeNull();
  expect(getByRole("img").getAttribute("aria-label")).toBe(
    "Market depth: Bids 3, Asks 3, Midpoint 100, Spread 2",
  );
  expect(container.textContent).toBe("");
});

test("takes words, formats, a class and styles", () => {
  const { slider, getByRole, axis, reading, point, container } = chart(
    viewOf(["99.5", "98"], ["100.25", "102"]),
    {
      labels: { chart: "Markttiefe", bids: "Geld", asks: "Brief", mid: "Mitte", price: "Preis" },
      className: "mine",
      style: { "--db-bid": "blue", maxWidth: 300 },
      height: 200,
      formatPrice: (price) => `${price} €`,
      formatSize: (size) => `${size} BTC`,
    },
  );
  expect(getByRole("img").getAttribute("aria-label")).toBe(
    "Markttiefe: Geld 2 BTC, Brief 2 BTC, Mitte 99.875 €, Spread 0.75 €",
  );
  expect(slider.getAttribute("aria-label")).toBe("Markttiefe");
  expect(axis()).toEqual(["97.96 €", "99.875 €", "101.79 €"]);
  point(0);
  expect(reading()).toEqual(["Preis 98 €", "Total 2 BTC", "-1.88%", "Max 2 BTC"]);
  const { className, style, dir } = container.firstElementChild as HTMLElement;
  expect(className).toBe("db-chart mine");
  expect(style.getPropertyValue("--db-bid")).toBe("blue");
  expect([style.maxWidth, style.height, dir]).toEqual(["300px", "200px", "ltr"]);
});

test("a word that a translation lacks stays English", () => {
  const { getByRole } = chart(few, { labels: { bids: "Geld", asks: undefined } });
  expect(getByRole("img").getAttribute("aria-label")).toStartWith("Market depth: Geld 3, Asks 3");
});

test("words can be empty or the same, and still no old price stays", () => {
  const { point, reading, show } = chart(few, { labels: { price: "", total: "", max: "" } });
  point(0.25);
  expect(reading()).toEqual(["98", "2", "-2.00%", "3"]);
  show(blank);
  expect(reading()).toEqual(["Midpoint -", "Spread -"]);
});

test("small prices keep their digits", () => {
  const view = viewOf(["0.00001228", "0.00001220"], ["0.00001230", "0.00001240"]);
  const { axis, reading, point } = chart(view, createLadderFormat(view));
  expect(axis()).toEqual(["0.00001220", "0.00001229", "0.00001238"]);
  expect(reading()).toEqual(["Midpoint 0.00001229", "Spread 0.00000002", "Max 2"]);
  point(0);
  expect(reading()).toEqual(["Price 0.00001220", "Total 2", "-0.732%", "Max 2"]);
});

test("prices of any size have plain digits at the ends of the axis", () => {
  const huge = viewOf([`99${"0".repeat(20)}`], [`101${"0".repeat(20)}`]);
  const { axis, unmount } = chart(huge, createLadderFormat(huge, { price: 0 }));
  expect(axis().join(" ")).toMatch(/^9898\d{18} 10{22} 1010\d{19}$/);
  unmount();
  // Further from zero than toFixed can go.
  const tiny = viewOf([`0.${"0".repeat(96)}1`], [`0.${"0".repeat(96)}3`]);
  const { axis: ends, reading, point } = chart(tiny, { range: 1e-5 });
  expect(ends()).toEqual([
    `0.${"0".repeat(96)}199998`,
    `0.${"0".repeat(96)}2`,
    `0.${"0".repeat(96)}200002`,
  ]);
  point(0);
  expect(reading()[0]).toBe(`Midpoint 0.${"0".repeat(96)}2`);
  cleanup();
  const narrow = chart(viewOf(["100"], ["100"]), { range: 1e-120 });
  narrow.point(0);
  expect(narrow.reading()[0]).toBe("Price 100");
});

test("a page goes on with what the server has rendered", async () => {
  const time = clock();
  const feed = createDemoMarket({ random: () => 0.5 });
  const book = createOrderBook({ ...feed.options, scheduler: time.scheduler });
  book.start();
  await Promise.resolve();
  time.advance(16);
  const Page = () => <DepthChart view={useOrderBook(book, { levels: 500 })} />;
  const container = document.createElement("div");
  container.innerHTML = renderToString(<Page />);
  expect(container.textContent).toBe("Midpoint -Spread -");
  const errors = spyOn(console, "error");
  const root = await act(() => hydrateRoot(container, <Page />));
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
  expect(container.textContent).toContain(`Midpoint ${book.getView().mid}`);
  act(() => root.unmount());
  book.close();
});

test("the recipe offers the first steps for as long as the market stays the same", async () => {
  const time = clock();
  const feed = createDemoMarket({ random: () => 0.5 });
  const book = createOrderBook({ ...feed.options, scheduler: time.scheduler });
  const chosen: (string | undefined)[] = [];
  const screen = render(
    <GroupingSelect book={book} value={undefined} onChange={(step) => chosen.push(step)} />,
  );
  const options = () => screen.getAllByRole("option").map((option) => option.textContent);
  expect(options()).toEqual(["None"]);
  await act(async () => {
    book.start();
    await Promise.resolve();
    time.advance(16);
  });
  const offered = options();
  expect(offered.slice(0, 3)).toEqual(["None", "5", "10"]);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "10" } });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
  expect(chosen).toEqual(["10", undefined]);
  act(() => book.close());
  expect(options()).toEqual(offered);
});

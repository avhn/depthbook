import { useMemo, useRef, useState, type MouseEvent, type ReactElement } from "react";
import { usedPlacesOf } from "./book.js";
import { fixed, plain, translate, type LadderFormat } from "./format.js";
import { isActiveElement, type BookStyle, type LadderLevel } from "./ladder.js";
import type { OrderBookView } from "./types.js";

/** The words in a chart. Those that you leave out stay English. Where a ladder has the same word,
 * it has the same name, so one object can serve both.
 * @example
 * const german: DepthChartLabels = {
 *   chart: "Markttiefe",
 *   bids: "Geld",
 *   asks: "Brief",
 *   price: "Preis",
 *   total: "Summe",
 *   mid: "Mitte",
 *   spread: "Spanne",
 *   max: "Max.",
 * };
 */
export interface DepthChartLabels {
  /** What the chart is, for screen readers. */
  readonly chart?: string | undefined;
  /** Name of the bids, for screen readers. */
  readonly bids?: string | undefined;
  /** Name of the asks, for screen readers. */
  readonly asks?: string | undefined;
  /** What stands before the price under the pointer. */
  readonly price?: string | undefined;
  /** What stands before the cumulative size at that price. */
  readonly total?: string | undefined;
  /** What stands before the midpoint. */
  readonly mid?: string | undefined;
  /** What stands before the spread. */
  readonly spread?: string | undefined;
  /** What stands before the largest total, which is at the top of the chart. */
  readonly max?: string | undefined;
}
const english = {
  chart: "Market depth",
  bids: "Bids",
  asks: "Asks",
  price: "Price",
  total: "Total",
  mid: "Midpoint",
  spread: "Spread",
  max: "Max",
};

/** Props of `DepthChart`.
 * @example
 * const props: DepthChartProps = { view, height: 200, range: 0.01 };
 */
export interface DepthChartProps extends LadderFormat {
  /** What to draw, from `useOrderBook` or `getView`. The default of 20 levels is a very small
   * part of most markets, so ask for a few hundred. */
  readonly view: OrderBookView;
  /** Height in CSS pixels with everything in it, 180 by default. Below 120 there is only the
   * curve, for a small picture in a list. The width follows the container. */
  readonly height?: number | undefined;
  /** How far the chart goes on each side, as a share of the midpoint: 0.01 is one percent. By
   * default it goes as far as the side of the view that ends first. If the view ends before the
   * range does, the curve ends there too. */
  readonly range?: number | undefined;
  /** Words to use instead of the English ones. */
  readonly labels?: DepthChartLabels | undefined;
  /** Another class for the outer element, next to `db-chart`. */
  readonly className?: string | undefined;
  /** Styles for the outer element. */
  readonly style?: BookStyle | undefined;
}

// The drawing has a size of its own, which the browser stretches. Levels that share one of its
// columns are one step, so thousands of them cost no more than hundreds.
const columns = 2000;
const rows = 1000;
// Leave some room above, or half of the highest line would be cut off.
const highest = 980;
// A price at the very end belongs to the chart, whatever the last bits of a division are.
const rounding = 1e-9;

type Side = LadderLevel["side"];
interface Scale {
  readonly mid: number;
  /** Distance from the midpoint to both ends. */
  readonly radius: number;
}
interface Drawing extends Scale {
  readonly maxTotal: number;
  readonly bid: string;
  readonly ask: string;
}

/** How far a price is from the midpoint, towards the end of its side. */
function distanceOf(price: string, side: Side, mid: number) {
  return side === "bid" ? mid - Number(price) : Number(price) - mid;
}
/** Where a price is between the midpoint, 0, and the end, 1. Best prices that have crossed for a
 * moment are at the midpoint. */
function placeOf(price: string, side: Side, { mid, radius }: Scale) {
  return Math.max(0, distanceOf(price, side, mid) / radius);
}

function draw({ mid, bids, asks }: OrderBookView, range: number | undefined): Drawing | undefined {
  if (mid === null || !bids.length || !asks.length) return undefined;
  // Beyond the shorter side, one half would be empty. Grouped, the best price can be further away.
  const reach = Math.max(
    Math.min(
      distanceOf(bids.at(-1)!.price, "bid", mid),
      distanceOf(asks.at(-1)!.price, "ask", mid),
    ),
    distanceOf(bids[0]!.price, "bid", mid),
    distanceOf(asks[0]!.price, "ask", mid),
  );
  // A little more, because on the edge nobody would see where that side ends.
  const wanted = range ? mid * range : reach * 1.02;
  const scale = { mid, radius: wanted > 0 ? Math.min(mid, wanted) : mid };
  let maxTotal = 0;
  for (const side of ["bid", "ask"] as const) {
    for (const { price, total } of side === "bid" ? bids : asks) {
      if (placeOf(price, side, scale) > 1 + rounding) break;
      maxTotal = Math.max(maxTotal, total);
    }
  }

  const curve = (side: Side) => {
    const middle = columns / 2;
    const half = side === "bid" ? -middle : middle;
    let path = `M${middle} ${rows}`;
    let x = middle;
    let y = rows;
    for (const { price, total } of side === "bid" ? bids : asks) {
      const place = placeOf(price, side, scale);
      // The book goes on behind the edge, so the line does too.
      if (place > 1 + rounding) return `${path}V${y}H${middle + half}`;
      const next = Math.round(middle + half * place);
      if (next !== x) {
        path += `V${y}H${next}`;
        x = next;
      }
      y = rows - Math.round((highest * total) / maxTotal);
    }
    // Nobody knows what comes after the last level.
    return `${path}V${y}`;
  };
  return { ...scale, maxTotal, bid: curve("bid"), ask: curve("ask") };
}

/** The last level that somebody reaches who trades up to a position, from 0 at the left to 100 at
 * the right. None between the best two. */
function levelAt({ bids, asks }: OrderBookView, scale: Scale, position: number) {
  const side = position < 50 ? "bid" : "ask";
  const end = Math.min(1, Math.abs(position / 50 - 1)) + rounding;
  let found: LadderLevel | undefined;
  for (const level of side === "bid" ? bids : asks) {
    if (placeOf(level.price, side, scale) > end) break;
    found = { ...level, side };
  }
  return found;
}

/** What a screen reader hears while the chart has the focus. */
interface Speech {
  readonly text: string;
  readonly hasPrices: boolean;
  /** Whether to frame the chart. A pointer shows by itself where it is. */
  readonly isByKey: boolean;
}

/** A number and what it is. */
type Fact = readonly [name: keyof DepthChartLabels | "distance", value: string, side?: Side];

// What finds no room wraps to a second line that nobody sees, because half a number is a wrong one.
// If even one fact is too long, its number wraps.
const line = {
  display: "flex",
  flexWrap: "wrap",
  columnGap: "1em",
  height: "1.5em",
  lineHeight: 1.5,
  overflow: "hidden",
  whiteSpace: "nowrap",
} as const;

/** The total size between the midpoint and each price, with the midpoint in the middle.
 *
 * Point at a price to read it: the last level up to there, the total, and the distance from the
 * midpoint. A click, a finger that leaves the screen or the arrow keys choose a place that stays
 * until something else gets the focus. The numbers follow the market, and are gone while the book
 * has no prices. Screen readers get a summary, and the level after a key.
 * @example
 * const view = useOrderBook(book, { levels: 500 });
 * return <DepthChart view={view} {...createLadderFormat(view)} />;
 */
export function DepthChart({
  view,
  height = 180,
  range,
  labels,
  className,
  style,
  formatPrice = (price) => price,
  formatSize = (size) => (typeof size === "number" ? plain(size) : size),
}: DepthChartProps): ReactElement {
  if (range !== undefined && !(range > 0 && range <= 1)) {
    throw new RangeError("Expected a range above 0 and up to 1");
  }
  const drawing = useMemo(() => draw(view, range), [view, range]);
  const slider = useRef<HTMLInputElement>(null);
  // Both positions go from 0 at the left to 100 at the right. A pointer has one while it is there.
  // The other one was chosen with a click, a tap or a key, and counts while the chart has the focus.
  const [hovered, setHovered] = useState<number>();
  const [chosen, setChosen] = useState(50);
  const [speech, setSpeech] = useState<Speech>();

  // The distance needs no word.
  const words = { ...translate(english, labels), distance: "" };
  const quote: Fact[] = [
    ["mid", view.mid === null ? "-" : formatPrice(plain(view.mid))],
    ["spread", view.spread === null ? "-" : formatPrice(plain(view.spread))],
  ];
  const levelUnder = (position: number | undefined) =>
    drawing && position !== undefined ? levelAt(view, drawing, position) : undefined;
  function factsOf(level: LadderLevel | undefined): readonly Fact[] {
    if (!level || !drawing) return quote;
    const share = (value: number) => (100 * value) / drawing.mid;
    const distance = share(Number(level.price) - drawing.mid);
    // As many as give the edge of the chart three digits.
    const digits = Math.max(0, 2 - Math.floor(Math.log10(share(drawing.radius))));
    return [
      ["price", formatPrice(level.price), level.side],
      ["total", formatSize(level.total)],
      ["distance", `${distance > 0 ? "+" : ""}${fixed(distance, digits)}%`],
    ];
  }
  const textOf = (facts: readonly Fact[]) =>
    facts.map(([name, value]) => `${words[name]} ${value}`.trim()).join(", ");
  const hasPrices = view.mid !== null;
  function speak(position: number, isByKey: boolean) {
    setSpeech({ text: textOf(factsOf(levelUnder(position))), hasPrices, isByKey });
  }
  function choose(position: number, isByKey = true) {
    setHovered(undefined);
    setChosen(position);
    speak(position, isByKey);
  }
  // If it followed the market, a screen reader would never stop talking. It says when the prices are
  // gone and when they are back.
  if (speech && speech.hasPrices !== hasPrices) speak(chosen, speech.isByKey);

  const paths = (["bid", "ask"] as const).map((side) => (
    // Without the stylesheet, these colors count.
    <g
      key={side}
      data-side={side}
      color={`var(--db-${side}, ${side === "bid" ? "#007555" : "#b23447"})`}
    >
      <path d={drawing && `${drawing[side]}V${rows}Z`} fill="currentColor" fillOpacity="0.12" />
      <path
        d={drawing?.[side]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </g>
  ));
  const summary =
    `${words.chart}: ${words.bids} ${formatSize(view.bids.at(-1)?.total ?? 0)}, ` +
    `${words.asks} ${formatSize(view.asks.at(-1)?.total ?? 0)}, ${textOf(quote)}`;
  const picture = (
    <svg
      role="img"
      aria-label={summary}
      viewBox={`0 0 ${columns} ${rows}`}
      preserveAspectRatio="none"
      style={{ display: "block", width: "100%", height: "100%" }}
    >
      {paths}
    </svg>
  );
  const outer = {
    className: className ? `db-chart ${className}` : "db-chart",
    // Lower prices are on the left in every language.
    dir: "ltr",
  } as const;
  if (height < 120) {
    // Nobody can leave what is no longer there.
    if (hovered !== undefined) setHovered(undefined);
    if (speech) setSpeech(undefined);
    return (
      <div {...outer} style={{ width: "100%", height, ...style }}>
        {picture}
      </div>
    );
  }

  const level = levelUnder(hovered ?? (speech && chosen));
  function positionOf({ currentTarget, clientX }: MouseEvent) {
    const { left, width } = currentTarget.getBoundingClientRect();
    return (100 * (clientX - left)) / width;
  }
  const follow = (event: MouseEvent) => setHovered(positionOf(event));
  function pick(event: MouseEvent) {
    slider.current?.focus({ preventScroll: true });
    choose(positionOf(event), false);
  }
  function edge(direction: -1 | 1) {
    if (!drawing) return "";
    const ends = [view.bids[0], view.bids.at(-1), view.asks[0], view.asks.at(-1)];
    const places = Math.max(
      ...ends.map((end) => usedPlacesOf(end!.price)),
      // Both ends must differ from the midpoint, however short the range is.
      Math.ceil(-Math.log10(drawing.radius)),
    );
    return formatPrice(fixed(drawing.mid + direction * drawing.radius, places));
  }
  return (
    <div
      {...outer}
      style={{ display: "flex", flexDirection: "column", width: "100%", height, ...style }}
    >
      <div className="db-reading" aria-hidden="true" style={line}>
        {factsOf(level).map(([name, value, side]) => (
          <span key={name} style={{ whiteSpace: "normal" }}>
            {/* As two boxes, the number can wrap even after an empty word. */}
            <span className="db-word" style={{ display: "inline-block" }}>
              {words[name]}
            </span>{" "}
            <b data-side={side} style={{ display: "inline-block", whiteSpace: "nowrap" }}>
              {value}
            </b>
          </span>
        ))}
        {drawing && (
          <span style={{ marginLeft: "auto" }}>
            <span className="db-word">{words.max}</span>{" "}
            <span className="db-top">{formatSize(drawing.maxTotal)}</span>
          </span>
        )}
      </div>
      <div
        className="db-plot"
        style={{ position: "relative", flex: 1, overflow: "hidden", touchAction: "pan-y" }}
        onPointerDown={follow}
        onPointerMove={follow}
        onPointerLeave={() => setHovered(undefined)}
        // A finger that was drawn over the chart has no click. After a tap there is one, but first
        // Safari takes the focus away again.
        onPointerUp={(event) => {
          if (event.pointerType !== "mouse") pick(event);
        }}
        onClick={(event) => {
          // A script can click on the slider itself. That has no position.
          if (event.target !== slider.current) pick(event);
        }}
      >
        <input
          ref={slider}
          type="range"
          aria-label={words.chart}
          aria-valuetext={speech?.text ?? textOf(quote)}
          value={Math.round(chosen)}
          onChange={({ target }) => choose(Number(target.value))}
          onFocus={() => {
            // Back from another window, the reading is still there.
            if (!speech) choose(chosen);
          }}
          onBlur={({ currentTarget }) => {
            if (!isActiveElement(currentTarget)) setSpeech(undefined);
          }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            margin: 0,
            opacity: 0,
            pointerEvents: "none",
          }}
        />
        <div
          style={{
            position: "absolute",
            inset: 0,
            outline: speech?.isByKey ? "2px solid var(--_db-focus-color, currentColor)" : undefined,
            outlineOffset: -2,
          }}
        >
          {picture}
        </div>
        {level && drawing && (
          <span
            className="db-cursor"
            style={{
              position: "absolute",
              left: `${50 + (level.side === "bid" ? -50 : 50) * placeOf(level.price, level.side, drawing)}%`,
              top: `${100 - ((highest / rows) * 100 * level.total) / drawing.maxTotal}%`,
              bottom: 0,
              borderInlineStart: "1px solid",
            }}
          />
        )}
      </div>
      <div className="db-axis" aria-hidden="true" style={{ ...line, columnGap: 0 }}>
        {/* What is too long only wraps when something stands before it. */}
        <span style={{ height: "100%" }} />
        <span>{edge(-1)}</span>
        {/* The midpoint is the first to go. */}
        <span style={{ ...line, columnGap: 0, flex: 1, minWidth: "1em", justifyContent: "center" }}>
          <span style={{ height: "100%" }} />
          <span style={{ margin: "0 1em" }}>{drawing && quote[0]![1]}</span>
        </span>
        <span>{edge(1)}</span>
      </div>
    </div>
  );
}

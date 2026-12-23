"use client";
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import {
  createOrderBook,
  type BookSnapshot,
  type OrderBook,
  type OrderBookOptions,
  type OrderBookView,
  type PriceLevel,
  type SyncStatus,
  type Transport,
  type ViewOptions,
} from "./index.js";
import type { LadderFormat } from "./format.js";
export { createLadderFormat, type LadderFormat, type LadderDecimals } from "./format.js";

/** What the hooks accept: options, or a book.
 *
 * Options belong to the component. It connects after mounting, reconnects when the market or a
 * setting changes and disconnects on unmount. You can write them inline, because equal values
 * change nothing. Only a custom `adapter` or `scheduler` has to be created outside of the
 * component, so that it is the same object every time. New `transport` functions are used from
 * the next connection on. Two hooks with options are two connections.
 *
 * A book is only read. Whoever created it starts and closes it.
 * @example
 * function Market({ input }: { input: BookInput }) {
 *   return <OrderBookLadder view={useOrderBook(input)} />;
 * }
 */
export type BookInput<S extends string = string, O extends object = object> =
  OrderBook | OrderBookOptions<S, O>;
/** Picks what a component needs from the book. Results are compared with `Object.is`, so return
 * a primitive or an object that keeps its identity, such as `snapshot.status`.
 * @example
 * const bestBid: BookSelector<string | undefined> = (view) => view.bids[0]?.price;
 */
export type BookSelector<T> = (view: OrderBookView, snapshot: BookSnapshot) => T;

function shallowEqual(previous: object, next: object) {
  if (Object.keys(previous).length !== Object.keys(next).length) return false;
  return Object.keys(next).every(
    (key) =>
      Object.hasOwn(previous, key) && Object.is(Reflect.get(previous, key), Reflect.get(next, key)),
  );
}

// Inline option literals should not cause a reconnect on every external store render.
function useShallow<T extends object | undefined>(value: T): T {
  const cache = useRef(value);
  const previous = cache.current;
  if (previous === value) return previous;
  if (previous && value && shallowEqual(previous, value)) return previous;
  cache.current = value;
  return value;
}

// An inline callback must not restart a connection on its own store updates.
// Resolve the latest committed callbacks when opening the next connection.
function useStableTransport(config: Pick<OrderBookOptions, "transport"> | undefined) {
  const callbacks = useRef(config?.transport);
  useEffect(() => {
    callbacks.current = config?.transport;
  }, [config?.transport]);
  const hasSocket = Boolean(config?.transport?.socket);
  const hasFetch = Boolean(config?.transport?.fetch);
  return useMemo<Transport>(
    () => ({
      ...(hasSocket ? { socket: (url: string) => callbacks.current!.socket!(url) } : {}),
      ...(hasFetch
        ? { fetch: (url: string, signal: AbortSignal) => callbacks.current!.fetch!(url, signal) }
        : {}),
    }),
    [hasSocket, hasFetch],
  );
}

function useBook<S extends string, O extends object>(input: BookInput<S, O>) {
  const external = "getView" in input ? input : undefined;
  const config = "adapter" in input ? input : undefined;
  const adapterOptions = useShallow(config?.adapterOptions);
  const transport = useStableTransport(config);
  const stableConfig = useShallow(
    config && {
      ...config,
      ...(adapterOptions ? { adapterOptions } : {}),
      transport,
    },
  );
  const book = useMemo(() => external ?? createOrderBook(stableConfig!), [external, stableConfig]);
  useEffect(() => {
    if (external) return;
    book.start();
    return book.close;
  }, [book, external]);
  return book;
}

/** Read an order book in a component. It renders at most once per display frame, or per
 * `intervalMs`.
 * @example
 * const { bids, asks } = useOrderBook({ adapter: okx, symbol: "BTC-USDT" }, { levels: 10 });
 */
export function useOrderBook<S extends string, O extends object>(
  input: BookInput<S, O>,
  options?: ViewOptions,
): OrderBookView;
/** Read one value. The book renders the component again only when that value has changed.
 * @example
 * const mid = useOrderBook(book, {}, (view) => view.mid);
 * const status = useOrderBook(book, {}, (_, snapshot) => snapshot.status);
 */
export function useOrderBook<S extends string, O extends object, T>(
  input: BookInput<S, O>,
  options: ViewOptions | undefined,
  selector: BookSelector<T>,
): T;
export function useOrderBook<S extends string, O extends object, T>(
  input: BookInput<S, O>,
  viewOptions: ViewOptions = {},
  selector?: BookSelector<T>,
): T | OrderBookView {
  const book = useBook(input);
  const options = useShallow(viewOptions);
  const read = useMemo(() => {
    let previousSnapshot: BookSnapshot | undefined;
    let result: T | OrderBookView;
    return () => {
      const snapshot = book.getSnapshot();
      if (snapshot !== previousSnapshot) {
        const view = book.getView(options);
        result = selector ? selector(view, snapshot) : view;
        previousSnapshot = snapshot;
      }
      return result;
    };
  }, [book, options, selector]);
  return useSyncExternalStore(book.subscribe, read, read);
}

/** One row of a ladder, ready to show.
 * @example
 * const bar = <span style={{ width: `${100 * row.fraction}%` }} />;
 */
export interface LadderRow extends PriceLevel {
  /** Side of the book. */
  readonly side: "bid" | "ask";
  /** React key. It belongs to the price, not to the position in the list. */
  readonly key: string;
  /** `total` as a share of `maxTotal`, from 0 to 1: the length of a depth bar. */
  readonly fraction: number;
  /** Price after `formatPrice`. */
  readonly displayPrice: string;
  /** Size after `formatSize`. */
  readonly displaySize: string;
  /** Total after `formatSize`, or rounded to 8 significant digits without it. */
  readonly displayTotal: string;
}
/** Attributes for the element of a row. React wants the key separately.
 * @example
 * const element = <div key={row.key} {...getRowProps(row)} />;
 */
export interface RowProps {
  /** Table semantics. Give the parent the role `rowgroup` or `table`. */
  readonly role: "row";
  /** Side of the row, for styles. */
  readonly "data-side": LadderRow["side"];
  /** Raw price, for event handlers and tests. */
  readonly "data-price": string;
}
/** What `useOrderBookLadder` returns. It stays the same object until the book or a formatter
 * changes.
 * @example
 * const { bids, asks, view }: LadderModel = useOrderBookLadder(book);
 */
export interface LadderModel {
  /** Best bid first. */
  readonly bids: readonly LadderRow[];
  /** Best ask first. Reverse a copy for a ladder with the asks on top. */
  readonly asks: readonly LadderRow[];
  /** Attributes to spread on the element of a row. */
  readonly getRowProps: (row: LadderRow) => RowProps;
  /** The view behind the rows, with the spread, the midpoint and the imbalance. */
  readonly view: OrderBookView;
}

function getRowProps(row: LadderRow): RowProps {
  return { role: "row", "data-side": row.side, "data-price": row.price };
}

function rows(
  view: OrderBookView,
  side: LadderRow["side"],
  { formatPrice, formatSize }: LadderFormat,
): LadderRow[] {
  const levels = side === "bid" ? view.bids : view.asks;
  return levels.map((row) => ({
    ...row,
    side,
    key: `${side}:${row.price}`,
    fraction: view.maxTotal ? row.total / view.maxTotal : 0,
    displayPrice: formatPrice?.(row.price) ?? row.price,
    displaySize: formatSize?.(row.size) ?? row.size,
    displayTotal: formatSize?.(row.total) ?? String(Number(row.total.toPrecision(8))),
  }));
}

/** Rows for a ladder with your own markup. It needs no DOM, so it works in React Native too.
 * @example
 * const { bids, getRowProps } = useOrderBookLadder(book, { grouping: "0.5" });
 * return bids.map((row) => (
 *   <div key={row.key} {...getRowProps(row)}>
 *     {row.displayPrice} {row.displaySize}
 *   </div>
 * ));
 */
export function useOrderBookLadder<S extends string, O extends object>(
  input: BookInput<S, O>,
  options: ViewOptions & LadderFormat = {},
): LadderModel {
  const view = useOrderBook(input, options);
  const format = useShallow(options);
  return useMemo(
    () => ({
      view,
      bids: rows(view, "bid", format),
      asks: rows(view, "ask", format),
      getRowProps,
    }),
    [view, format],
  );
}

/** Props of `OrderBookLadder`.
 * @example
 * const props: LadderProps = { view, height: 320, rowHeight: 28 };
 */
export interface LadderProps extends LadderFormat {
  /** What to show, from `useOrderBook` or `getView`. */
  readonly view: OrderBookView;
  /** Height of the rows of one side in CSS pixels, 320 by default. */
  readonly height?: number;
  /** Height of one row in CSS pixels, 28 by default. */
  readonly rowHeight?: number;
}

const Row = memo(
  function Row({ row, index, height }: { row: LadderRow; index: number; height: number }) {
    const ref = useRef<HTMLDivElement>(null);
    const previousSize = useRef(row.size);
    useEffect(() => {
      const element = ref.current;
      // Only the size cell remounts. Restart its CSS animation without forcing layout.
      if (previousSize.current !== row.size && element) element.classList.add("db-changed");
      previousSize.current = row.size;
    }, [row.size]);
    return (
      <div
        ref={ref}
        {...getRowProps(row)}
        aria-rowindex={index + 2}
        className="db-row"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3,minmax(0,1fr))",
          position: "absolute",
          top: index * height,
          width: "100%",
          height,
        }}
      >
        <span
          aria-hidden="true"
          className="db-bar"
          style={{ position: "absolute", insetBlock: 0, right: 0, width: `${100 * row.fraction}%` }}
        />
        <span role="cell" title={row.price}>
          {row.displayPrice}
        </span>
        <span key={row.size} role="cell" title={row.size}>
          {row.displaySize}
        </span>
        <span role="cell" title={String(row.total)}>
          {row.displayTotal}
        </span>
      </div>
    );
  },
  // The React key already identifies the side and raw price.
  (previous, next) =>
    previous.index === next.index &&
    previous.height === next.height &&
    previous.row.size === next.row.size &&
    previous.row.total === next.row.total &&
    previous.row.displayPrice === next.row.displayPrice &&
    previous.row.displaySize === next.row.displaySize &&
    previous.row.displayTotal === next.row.displayTotal &&
    previous.row.fraction === next.row.fraction,
);

function Table({
  items,
  height,
  rowHeight,
  label,
}: {
  items: readonly LadderRow[];
  height: number;
  rowHeight: number;
  label: string;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const maxScroll = Math.max(0, items.length * rowHeight - height);
  const firstVisible = Math.floor(Math.min(scrollTop, maxScroll) / rowHeight);
  const overscan = 3;
  const start = Math.max(0, firstVisible - overscan);
  // Overscan on both sides, plus one row for a viewport that starts partway through a row.
  const end = start + Math.ceil(height / rowHeight) + (2 * overscan + 1);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const node = event.currentTarget;
    const positions: Record<string, number> = {
      Home: 0,
      End: maxScroll,
      ArrowDown: node.scrollTop + rowHeight,
      ArrowUp: node.scrollTop - rowHeight,
      PageDown: node.scrollTop + height,
      PageUp: node.scrollTop - height,
    };
    const next = positions[event.key];
    if (typeof next === "number") {
      event.preventDefault();
      node.scrollTop = Math.max(0, Math.min(next, maxScroll));
      setScrollTop(node.scrollTop);
    }
  }

  return (
    <div role="table" aria-label={label} aria-rowcount={items.length + 1} className="db-side">
      <div
        role="row"
        aria-rowindex={1}
        className="db-header"
        style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))" }}
      >
        <span role="columnheader">{label}</span>
        <span role="columnheader">Size</span>
        <span role="columnheader">Total</span>
      </div>
      <div
        role="rowgroup"
        tabIndex={0}
        aria-label={`${label} levels`}
        onKeyDown={navigate}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        style={{ height, overflow: "auto" }}
      >
        <div role="presentation" style={{ position: "relative", height: items.length * rowHeight }}>
          {items.slice(start, end).map((row, offset) => (
            <Row key={row.key} row={row} height={rowHeight} index={start + offset} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Bids and asks as two tables that scroll on their own. Only the visible rows are mounted. Tab
 * reaches a side, and the arrow keys, Page Up, Page Down, Home and End scroll it.
 * @example
 * return <OrderBookLadder view={view} height={240} />;
 */
export function OrderBookLadder({
  view,
  height = 320,
  rowHeight = 28,
  ...format
}: LadderProps): ReactElement {
  if (!(rowHeight > 0 && height > 0)) throw new RangeError("Expected positive row dimensions");
  return (
    <div className="db-ladder">
      <Table label="Bids" items={rows(view, "bid", format)} height={height} rowHeight={rowHeight} />
      <Table label="Asks" items={rows(view, "ask", format)} height={height} rowHeight={rowHeight} />
    </div>
  );
}

/** Props of `DepthChart`.
 * @example
 * const props: DepthChartProps = { view, height: 200 };
 */
export interface DepthChartProps {
  /** What to draw, from `useOrderBook` or `getView`. More levels show more of the market. */
  readonly view: OrderBookView;
  /** Height in CSS pixels, 180 by default. The width follows the container. */
  readonly height?: number;
}

function draw(canvas: HTMLCanvasElement, view: OrderBookView, height: number) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const width = canvas.clientWidth || 300;
  const pixelRatio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * pixelRatio);
  const pixelHeight = Math.round(height * pixelRatio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, width, height);

  const mid = view.mid;
  if (mid === null || !view.maxTotal) return;
  const priceRadius =
    Math.max(
      Math.abs(mid - Number(view.bids.at(-1)?.price)),
      Math.abs(Number(view.asks.at(-1)?.price) - mid),
    ) || 1;
  const style = getComputedStyle(canvas);
  for (const side of ["bid", "ask"] as const) {
    const isBid = side === "bid";
    const fallbackColor = isBid ? "#007858" : "#bd3549";
    const color = style.getPropertyValue(`--db-${side}`).trim() || fallbackColor;
    context.beginPath();
    context.moveTo(width / 2, height);
    let totalY = height;
    for (const row of isBid ? view.bids : view.asks) {
      const priceX = width / 2 + (((Number(row.price) - mid) / priceRadius) * width) / 2;
      context.lineTo(priceX, totalY);
      totalY = height - ((height - 4) * row.total) / view.maxTotal;
      context.lineTo(priceX, totalY);
    }
    const edge = isBid ? 0 : width;
    context.lineTo(edge, totalY);
    context.strokeStyle = color;
    context.lineWidth = 1.5;
    context.stroke();
    context.lineTo(edge, height);
    context.closePath();
    context.fillStyle = color;
    context.globalAlpha = 0.12;
    context.fill();
    context.globalAlpha = 1;
  }
}

/** Cumulative size against price, with the midpoint in the middle. Screen readers get a summary
 * as text.
 * @example
 * return <DepthChart view={view} />;
 */
export function DepthChart({ view, height = 180 }: DepthChartProps): ReactElement {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ view, height });
  useEffect(() => {
    latest.current = { view, height };
    if (ref.current) draw(ref.current, view, height);
  }, [view, height]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const render = () => draw(canvas, latest.current.view, latest.current.height);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(render) : null;
    observer?.observe(canvas);
    window.addEventListener("resize", render);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", render);
    };
  }, []);
  const summary =
    `Market depth: ${view.bids.length} bids totaling ${view.bids.at(-1)?.total ?? 0}, ` +
    `${view.asks.length} asks totaling ${view.asks.at(-1)?.total ?? 0}. ` +
    `Mid ${view.mid ?? "unavailable"}.`;
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={summary}
      style={{ width: "100%", height, display: "block" }}
    >
      {summary}
    </canvas>
  );
}
/** Props of `SyncStatusBadge`.
 * @example
 * const props: SyncStatusBadgeProps = { status: book.getSnapshot().status };
 */
export interface SyncStatusBadgeProps {
  /** From `getSnapshot`, or from a hook that selects it. */
  readonly status: SyncStatus;
}
/** The state of the book as a word. Screen readers announce it when it changes.
 * @example
 * return <SyncStatusBadge status={status} />;
 */
export function SyncStatusBadge({ status }: SyncStatusBadgeProps): ReactElement {
  return (
    <span className="db-status" role="status" data-state={status.state}>
      {status.state}
    </span>
  );
}

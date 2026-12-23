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
  type ReactNode,
} from "react";
import { Book, idle } from "./book.js";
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
 * With options the hook opens a connection of its own, as `useOrderBookConnection` does. Two
 * hooks with options are two connections. A book is only read. Whoever created it starts and
 * closes it.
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

function hasEqualValues(previous: object, next: object, compare: typeof Object.is = Object.is) {
  return Reflect.ownKeys({ ...previous, ...next }).every((key) =>
    compare(Reflect.get(previous, key), Reflect.get(next, key)),
  );
}

// Lists and plain objects count by their values, everything else by its identity.
function isEqual(previous: unknown, next: unknown): boolean {
  if (Object.is(previous, next)) return true;
  if (!(previous instanceof Object && next instanceof Object)) return false;
  const kind: unknown = Object.getPrototypeOf(previous);
  return (
    (kind === Object.prototype || kind === Array.prototype) &&
    kind === Object.getPrototypeOf(next) &&
    // To an adapter, undefined can be something else than nothing.
    Reflect.ownKeys(previous).length === Reflect.ownKeys(next).length &&
    hasEqualValues(previous, next, isEqual)
  );
}

// Options written inline are new objects in every render. Only different values make another
// connection, and functions of the transport never do.
function isSameConnection(previous: OrderBookOptions, next: OrderBookOptions) {
  const { transport: before, adapterOptions: oldOptions = {}, ...settings } = previous;
  const { transport: after, adapterOptions: newOptions = {}, ...newSettings } = next;
  return (
    hasEqualValues(settings, newSettings) &&
    isEqual(oldOptions, newOptions) &&
    !before?.socket === !after?.socket &&
    !before?.fetch === !after?.fetch
  );
}

interface OwnBook {
  readonly options: OrderBookOptions;
  readonly book: OrderBook;
}

// The book of some options, started after mounting and closed after unmounting. It lives in
// state, because React may forget a memo and that would cost the connection.
function useOwnBook(options: OrderBookOptions | undefined) {
  const transport = useRef(options?.transport);
  useEffect(() => {
    transport.current = options?.transport;
  }, [options?.transport]);

  function create(): OwnBook | undefined {
    if (!options) return undefined;
    // These run when a connection opens, so they find the functions of the latest render. The
    // snapshot comes from the same source as the socket before it.
    let source: Transport | undefined;
    const latest = {
      ...(options.transport?.socket && {
        socket: (url: string) => (source = transport.current!).socket!(url),
      }),
      ...(options.transport?.fetch && {
        fetch: (url: string, signal: AbortSignal) =>
          (source ?? transport.current!).fetch!(url, signal),
      }),
    };
    return { options, book: createOrderBook({ ...options, transport: latest }) };
  }
  const [previous, setOwn] = useState(create);
  let own = previous;
  if (options ? !own || !isSameConnection(own.options, options) : own) {
    own = create();
    setOwn(own);
  }

  const book = own?.book;
  // StrictMode and hot reloads unmount a component and mount it again at once. So wait a moment
  // before closing, and keep the connection if the same book comes back.
  const leaving = useRef<OrderBook>(undefined);
  useEffect(() => {
    if (leaving.current !== book) leaving.current?.close();
    leaving.current = undefined;
    if (!book) return;
    book.start();
    return () => {
      leaving.current = book;
      queueMicrotask(() => {
        if (leaving.current === book) book.close();
      });
    };
  }, [book]);
  return book;
}

/** Open a connection and share it. The hook returns the book without reading it, so the
 * component does not render when prices change. Pass the book to the hooks and components that
 * need it.
 *
 * It connects after mounting and disconnects after unmounting, and also while an `<Activity>`
 * hides the component. Another market or setting is another book, and that one is empty from
 * the first render on.
 *
 * You can write the options inline, because equal text, numbers, lists and plain objects change
 * nothing. Create everything else outside of the component: a custom `adapter` or `scheduler`,
 * a simulated market, or a function in `adapterOptions`. A new one in every render makes React
 * stop with "Too many re-renders". New `transport` functions are used from the next connection
 * on.
 * @example
 * function Market() {
 *   const book = useOrderBookConnection({ adapter: okx, symbol: "BTC-USDT" });
 *   useEffect(() => book.on("error", console.warn), [book]);
 *   return <Ladder book={book} />;
 * }
 * function Ladder({ book }: { book: OrderBook }) {
 *   return <OrderBookLadder view={useOrderBook(book)} />;
 * }
 */
export function useOrderBookConnection<S extends string, O extends object>(
  options: OrderBookOptions<S, O>,
): OrderBook {
  return useOwnBook(options)!;
}

// A server has no connection, and a page has to start with what the server has rendered. So
// both begin with an empty book, whatever the real one has received by then.
const emptyBook = new Book();
const unstarted: Pick<OrderBook, "getSnapshot" | "getView"> = {
  getSnapshot: () => idle,
  getView: (options) => emptyBook.view(options),
};

// React reads more often than the book changes, and a selector may return a new object each
// time. So compute the result once per snapshot.
function createReader<T>(
  book: Pick<OrderBook, "getSnapshot" | "getView">,
  options: ViewOptions,
  selector: BookSelector<T> | undefined,
) {
  let previous: BookSnapshot | undefined;
  let result: T | OrderBookView;
  return () => {
    const snapshot = book.getSnapshot();
    if (snapshot !== previous) {
      const view = book.getView(options);
      result = selector ? selector(view, snapshot) : view;
      previous = snapshot;
    }
    return result;
  };
}

/** Read the status of a book. The component renders when the status changes and not when prices
 * do, and it learns at once when the prices are gone.
 * @example
 * const status = useOrderBookStatus(book);
 * if (status.state === "error") return <button onClick={book.start}>Try again</button>;
 */
export function useOrderBookStatus(book: OrderBook): SyncStatus {
  const subscribe = useMemo(() => (listener: () => void) => book.on("status", listener), [book]);
  return useSyncExternalStore(
    subscribe,
    () => book.getSnapshot().status,
    () => idle.status,
  );
}

/** Read an order book in a component. The book renders it at most once per display frame, or per
 * `intervalMs`. A server renders an empty book.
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
 */
export function useOrderBook<S extends string, O extends object, T>(
  input: BookInput<S, O>,
  options: ViewOptions | undefined,
  selector: BookSelector<T>,
): T;
export function useOrderBook<S extends string, O extends object, T>(
  input: BookInput<S, O>,
  { levels, grouping }: ViewOptions = {},
  selector?: BookSelector<T>,
): T | OrderBookView {
  // A book stays one, whatever else somebody has attached to it.
  const own = useOwnBook("getView" in input ? undefined : input);
  const book = "getView" in input ? input : own!;
  const [read, readOnServer] = useMemo(() => {
    const options = { levels, grouping };
    return [createReader(book, options, selector), createReader(unstarted, options, selector)];
  }, [book, levels, grouping, selector]);
  return useSyncExternalStore(book.subscribe, read, readOnServer);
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
  formatPrice: LadderFormat["formatPrice"],
  formatSize: LadderFormat["formatSize"],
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
  { formatPrice, formatSize, ...options }: ViewOptions & LadderFormat = {},
): LadderModel {
  const view = useOrderBook(input, options);
  return useMemo(
    () => ({
      view,
      bids: rows(view, "bid", formatPrice, formatSize),
      asks: rows(view, "ask", formatPrice, formatSize),
      getRowProps,
    }),
    [view, formatPrice, formatSize],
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
  readonly height?: number | undefined;
  /** Height of one row in CSS pixels, 28 by default. */
  readonly rowHeight?: number | undefined;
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
  formatPrice,
  formatSize,
}: LadderProps): ReactElement {
  if (!(rowHeight > 0 && height > 0)) throw new RangeError("Expected positive row dimensions");
  const bids = rows(view, "bid", formatPrice, formatSize);
  const asks = rows(view, "ask", formatPrice, formatSize);
  return (
    <div className="db-ladder">
      <Table label="Bids" items={bids} height={height} rowHeight={rowHeight} />
      <Table label="Asks" items={asks} height={height} rowHeight={rowHeight} />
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
  readonly height?: number | undefined;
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
  /** From `useOrderBookStatus`, or from `getSnapshot`. */
  readonly status: SyncStatus;
  /** What to say about it. The name of the state by default. */
  readonly children?: ReactNode;
}
/** The state of the book in a word, or in words of your own. Screen readers announce it when it
 * changes.
 * @example
 * return <SyncStatusBadge status={status} />;
 */
export function SyncStatusBadge({ status, children }: SyncStatusBadgeProps): ReactElement {
  return (
    <span
      className={children === undefined ? "db-status db-state" : "db-status"}
      role="status"
      data-state={status.state}
    >
      {children ?? status.state}
    </span>
  );
}

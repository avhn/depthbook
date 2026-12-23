"use client";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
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
  type SyncStatus,
  type Transport,
  type ViewOptions,
} from "./index.js";
import { hasEqualValues, isEqual } from "./equal.js";
import type { LadderFormat } from "./format.js";
import { getRowProps, rows, type LadderRow, type RowProps } from "./ladder.js";
export { createLadderFormat, type LadderFormat, type LadderDecimals } from "./format.js";
export {
  OrderBookLadder,
  type LadderLabels,
  type LadderLevel,
  type LadderProps,
  type LadderRow,
  type BookStyle,
  type RowProps,
} from "./ladder.js";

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
  return useMemo(() => {
    const format = { formatPrice, formatSize };
    return {
      view,
      bids: rows(view, "bid", format),
      asks: rows(view, "ask", format),
      getRowProps,
    };
  }, [view, formatPrice, formatSize]);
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

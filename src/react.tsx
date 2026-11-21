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

/** Hooks borrow a book or own the lifecycle of a book constructed from options.
 * @example const input: BookInput<'MOCK'> = feed.options;
 */
export type BookInput<S extends string = string, O extends object = Record<string, never>> =
  OrderBook | OrderBookOptions<S, O>;
/** Select a stable value for Object.is comparisons between notifications.
 * @example const best: BookSelector<string|undefined> = view => view.bids[0]?.price;
 */
export type BookSelector<T> = (view: OrderBookView, snapshot: BookSnapshot) => T;

// Inline option literals should not cause a reconnect on every external store render.
function useShallow<T extends object | undefined>(value: T): T {
  const cache = useRef(value);
  const last = cache.current;
  if (last === value) return last;
  if (
    last &&
    value &&
    Object.keys(last).length === Object.keys(value).length &&
    Object.keys(value).every(
      (key) =>
        Object.hasOwn(last, key) && Object.is(Reflect.get(last, key), Reflect.get(value, key)),
    )
  )
    return last;
  cache.current = value;
  return value;
}
function useBook<S extends string, O extends object>(input: BookInput<S, O>) {
  const external = "getView" in input ? input : undefined;
  const config = "adapter" in input ? input : undefined;
  const adapterOptions = useShallow(config?.adapterOptions);
  // An inline callback must not restart a connection on its own store updates.
  // Resolve the latest committed callbacks when opening the next connection.
  const callbacks = useRef(config?.transport);
  useEffect(() => {
    callbacks.current = config?.transport;
  }, [config?.transport]);
  const socket = Boolean(config?.transport?.socket),
    fetch = Boolean(config?.transport?.fetch);
  const transport = useMemo<Transport>(
    () => ({
      ...(socket ? { socket: (url: string) => callbacks.current!.socket!(url) } : {}),
      ...(fetch
        ? { fetch: (url: string, signal: AbortSignal) => callbacks.current!.fetch!(url, signal) }
        : {}),
    }),
    [socket, fetch],
  );
  const stable = useShallow(
    config && {
      ...config,
      ...(adapterOptions ? { adapterOptions } : {}),
      transport,
    },
  );
  const book = useMemo(() => external ?? createOrderBook(stable!), [external, stable]);
  useEffect(() => {
    if (!external) {
      book.start();
      return book.close;
    }
  }, [book, external]);
  return book;
}
/** Subscribe to a projected view or selection. Supplying a book leaves start/close to its owner.
 * @example const mid = useOrderBook(book, {levels:5}, view=>view.mid);
 */
export function useOrderBook<S extends string, O extends object>(
  input: BookInput<S, O>,
  options?: ViewOptions,
): OrderBookView;
/** Select one value and skip updates while it remains Object.is equal.
 * @example const status = useOrderBook(book, {}, (_, snapshot) => snapshot.status);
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
    let last: BookSnapshot | undefined, result: T | OrderBookView;
    return () => {
      const snapshot = book.getSnapshot();
      if (snapshot !== last) {
        const view = book.getView(options);
        result = selector ? selector(view, snapshot) : view;
        last = snapshot;
      }
      return result;
    };
  }, [book, options, selector]);
  return useSyncExternalStore(book.subscribe, read, read);
}
/** Price-keyed ladder datum, including a normalized depth bar length.
 * @example const percent = row.fraction * 100;
 */
export interface LadderRow extends PriceLevel {
  readonly side: "bid" | "ask";
  readonly key: string;
  readonly fraction: number;
  readonly displayPrice: string;
  readonly displaySize: string;
  readonly displayTotal: string;
}
/** Headless table row semantics, without a React key in the spread props.
 * @example <div key={row.key} {...getRowProps(row)} />
 */
export interface RowProps {
  readonly role: "row";
  readonly "data-side": LadderRow["side"];
  readonly "data-price": string;
}
/** Headless result. Both sides run from best to worst.
 * @example const {bids,getRowProps} = useOrderBookLadder(book);
 */
export interface LadderModel {
  readonly bids: readonly LadderRow[];
  readonly asks: readonly LadderRow[];
  readonly getRowProps: (row: LadderRow) => RowProps;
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
  return (side === "bid" ? view.bids : view.asks).map((row) => ({
    ...row,
    side,
    key: `${side}:${row.price}`,
    fraction: view.maxTotal ? row.total / view.maxTotal : 0,
    displayPrice: formatPrice?.(row.price) ?? row.price,
    displaySize: formatSize?.(row.size) ?? row.size,
    displayTotal: formatSize?.(row.total) ?? String(Number(row.total.toPrecision(8))),
  }));
}
/** Build accessible rows and prop getters without imposing layout or styling.
 * @example const {asks} = useOrderBookLadder(book,{grouping:'0.5'});
 */
export function useOrderBookLadder<
  S extends string = string,
  O extends object = Record<string, never>,
>(input: BookInput<S, O>, options: ViewOptions & LadderFormat = {}): LadderModel {
  const view = useOrderBook(input, options);
  const format = useShallow(options);
  return useMemo(
    () => ({ view, bids: rows(view, "bid", format), asks: rows(view, "ask", format), getRowProps }),
    [view, format],
  );
}
/** View and fixed dimensions in CSS pixels for the virtualized tables.
 * @example const props: LadderProps = {view,height:320,rowHeight:28};
 */
export interface LadderProps extends LadderFormat {
  readonly view: OrderBookView;
  readonly height?: number;
  readonly rowHeight?: number;
}
const Row = memo(
  function Row({ row, index, height }: { row: LadderRow; index: number; height: number }) {
    const ref = useRef<HTMLDivElement>(null);
    const prior = useRef(row.size);
    useEffect(() => {
      const el = ref.current;
      // Only the size cell remounts. Restart its CSS animation without forcing layout.
      if (prior.current !== row.size && el) el.classList.add("db-changed");
      prior.current = row.size;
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
  (a, b) =>
    a.index === b.index &&
    a.height === b.height &&
    a.row.size === b.row.size &&
    a.row.total === b.row.total &&
    a.row.displayPrice === b.row.displayPrice &&
    a.row.displaySize === b.row.displaySize &&
    a.row.displayTotal === b.row.displayTotal &&
    a.row.fraction === b.row.fraction,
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
  const [top, setTop] = useState(0);
  const max = Math.max(0, items.length * rowHeight - height);
  const start = Math.max(0, Math.floor(Math.min(top, max) / rowHeight) - 3);
  const end = start + Math.ceil(height / rowHeight) + 7;
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const node = event.currentTarget;
    const positions: Record<string, number> = {
      Home: 0,
      End: max,
      ArrowDown: node.scrollTop + rowHeight,
      ArrowUp: node.scrollTop - rowHeight,
      PageDown: node.scrollTop + height,
      PageUp: node.scrollTop - height,
    };
    const next = positions[event.key];
    if (typeof next === "number") {
      event.preventDefault();
      node.scrollTop = Math.max(0, Math.min(next, max));
      setTop(node.scrollTop);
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
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
        style={{ height, overflow: "auto" }}
      >
        <div role="presentation" style={{ position: "relative", height: items.length * rowHeight }}>
          {items.slice(start, end).map((row, i) => (
            <Row key={row.key} row={row} height={rowHeight} index={start + i} />
          ))}
        </div>
      </div>
    </div>
  );
}
/** Virtualized best-first bid and ask tables with keyboard scrolling.
 * @example <OrderBookLadder view={view} height={240} />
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
/** Responsive canvas data and height in CSS pixels.
 * @example const props: DepthChartProps = {view,height:200};
 */
export interface DepthChartProps {
  readonly view: OrderBookView;
  readonly height?: number;
}
function draw(canvas: HTMLCanvasElement, view: OrderBookView, height: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const width = canvas.clientWidth || 300,
    ratio = window.devicePixelRatio || 1;
  const pixels = Math.round(width * ratio),
    lines = Math.round(height * ratio);
  if (canvas.width !== pixels) canvas.width = pixels;
  if (canvas.height !== lines) canvas.height = lines;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const mid = view.mid;
  if (mid === null || !view.maxTotal) return;
  const radius =
    Math.max(
      Math.abs(mid - Number(view.bids.at(-1)?.price)),
      Math.abs(Number(view.asks.at(-1)?.price) - mid),
    ) || 1;
  const style = getComputedStyle(canvas);
  for (const side of ["bid", "ask"] as const) {
    const color =
      style.getPropertyValue(`--db-${side}`).trim() || (side === "bid" ? "#007858" : "#bd3549");
    ctx.beginPath();
    ctx.moveTo(width / 2, height);
    let y = height;
    for (const row of side === "bid" ? view.bids : view.asks) {
      const x = width / 2 + (((Number(row.price) - mid) / radius) * width) / 2;
      ctx.lineTo(x, y);
      y = height - ((height - 4) * row.total) / view.maxTotal;
      ctx.lineTo(x, y);
    }
    const edge = side === "bid" ? 0 : width;
    ctx.lineTo(edge, y);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.lineTo(edge, height);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.12;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}
/** Canvas cumulative depth with an equivalent text summary and resize tracking.
 * @example <DepthChart view={view} />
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
  const summary = `Market depth: ${view.bids.length} bids totaling ${view.bids.at(-1)?.total ?? 0}, ${view.asks.length} asks totaling ${view.asks.at(-1)?.total ?? 0}. Mid ${view.mid ?? "unavailable"}.`;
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
/** Status to announce politely.
 * @example const props: SyncStatusBadgeProps = {status:book.getSnapshot().status};
 */
export interface SyncStatusBadgeProps {
  readonly status: SyncStatus;
}
/** Render a status region without announcing individual price changes.
 * @example <SyncStatusBadge status={status} />
 */
export function SyncStatusBadge({ status }: SyncStatusBadgeProps): ReactElement {
  return (
    <span className="db-status" role="status" data-state={status.state}>
      {status.state}
    </span>
  );
}

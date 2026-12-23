import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { hasEqualValues } from "./equal.js";
import { plain, type LadderFormat } from "./format.js";
import type { OrderBookView, PriceLevel } from "./types.js";

/** A level and the side of the book that it is on.
 * @example
 * const orderFor = ({ side, price }: LadderLevel) => ({ price, isBuy: side === "ask" });
 */
export interface LadderLevel extends PriceLevel {
  /** `bid` for somebody who wants to buy at this price, `ask` for somebody who wants to sell. */
  readonly side: "bid" | "ask";
}
/** One row of a ladder, ready to show.
 * @example
 * const bar = <span style={{ width: `${100 * row.fraction}%` }} />;
 */
export interface LadderRow extends LadderLevel {
  /** React key. It belongs to the price, not to the position in the list. */
  readonly key: string;
  /** `total` as a share of `maxTotal`, from 0 to 1: the length of a depth bar. */
  readonly fraction: number;
  /** Price after `formatPrice`. */
  readonly displayPrice: string;
  /** Size after `formatSize`. */
  readonly displaySize: string;
  /** Total after `formatSize`. */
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

/** What `useOrderBookLadder` returns under the same name. @internal */
export function getRowProps(row: LadderRow): RowProps {
  return { role: "row", "data-side": row.side, "data-price": row.price };
}

/** The rows of one side, or only some of them, because a formatter can be slow. @internal */
export function rows(
  view: OrderBookView,
  side: LadderRow["side"],
  { formatPrice, formatSize }: LadderFormat,
  start?: number,
  end?: number,
): LadderRow[] {
  const levels = side === "bid" ? view.bids : view.asks;
  return levels.slice(start, end).map((row) => ({
    ...row,
    side,
    key: `${side}:${row.price}`,
    fraction: view.maxTotal ? row.total / view.maxTotal : 0,
    displayPrice: formatPrice?.(row.price) ?? row.price,
    displaySize: formatSize?.(row.size) ?? row.size,
    displayTotal: formatSize?.(row.total) ?? plain(row.total),
  }));
}

/** The words in a ladder.
 * @example
 * const german: LadderLabels = {
 *   bids: "Geld",
 *   asks: "Brief",
 *   price: "Preis",
 *   size: "Menge",
 *   total: "Summe",
 *   spread: "Spanne",
 * };
 */
export interface LadderLabels {
  /** Name of the bids. Side by side, it is also the heading of their prices. */
  readonly bids: string;
  /** Name of the asks. Side by side, it is also the heading of their prices. */
  readonly asks: string;
  /** Heading of the prices in the stacked layout. */
  readonly price: string;
  /** Heading of the sizes. */
  readonly size: string;
  /** Heading of the running totals. */
  readonly total: string;
  /** What stands before the spread in the stacked layout. */
  readonly spread: string;
}
const english: LadderLabels = {
  bids: "Bids",
  asks: "Asks",
  price: "Price",
  size: "Size",
  total: "Total",
  spread: "Spread",
};

/** Styles that can also set the CSS variables of the components.
 * @example
 * const wide: BookStyle = { maxWidth: 720, "--db-bar-opacity": 0.15 };
 */
export type BookStyle = CSSProperties & {
  readonly [variable: `--db-${string}`]: string | number | undefined;
};

/** Props of `OrderBookLadder`.
 * @example
 * const props: LadderProps = { view, layout: "stacked", height: 224, rowHeight: 28 };
 */
export interface LadderProps extends LadderFormat {
  /** What to show, from `useOrderBook` or `getView`. */
  readonly view: OrderBookView;
  /** `columns` puts bids and asks side by side, or below each other if there is no room, and is
   * the default. `stacked` puts the asks above the bids, so that the best prices meet. */
  readonly layout?: "columns" | "stacked" | undefined;
  /** Height of the rows of one side in CSS pixels, 320 by default. */
  readonly height?: number | undefined;
  /** Height of one row in CSS pixels, 28 by default. */
  readonly rowHeight?: number | undefined;
  /** Makes the rows selectable, with a mouse, a finger or the keyboard. It receives the level
   * that was on screen when the press began, even if the row has moved since. Nothing is
   * selected if somebody scrolls, moves by about 10 pixels, lets go outside of the list, or if
   * the book has lost its prices in between.
   *
   * Each side is then a `listbox` with an `option` per row, and no longer a `table`.
   *
   * With `grouping`, the price is the edge of its group: a bid is rounded down, an ask up. If
   * you switch between two books that are both live, give each ladder its own `key`. */
  readonly onSelectLevel?: ((level: LadderLevel) => void) | undefined;
  /** Words to use instead of the English ones. */
  readonly labels?: Partial<LadderLabels> | undefined;
  /** Another class for the outer element, next to `db-ladder`. */
  readonly className?: string | undefined;
  /** Styles for the outer element. */
  readonly style?: BookStyle | undefined;
  /** What stands between asks and bids in the stacked layout, for example the last trade. The
   * spread by default. */
  readonly children?: ReactNode;
}

// A price is never cut off, because the first digits of 0.00001229 are the same in every row. The
// width is one for all rows of a side, or the columns behind it would not line up.
const columns = {
  display: "grid",
  gridTemplateColumns: "minmax(var(--db-price-width),1fr) repeat(2,minmax(0,1fr))",
};
// Where a scrollbar takes room from the rows, the heading leaves the same room free.
const gutter = { scrollbarGutter: "stable" } as const;

interface RowElementProps {
  readonly row: LadderRow;
  /** Number of the row from the top, starting at 1. */
  readonly position: number;
  /** Distance from the best price in CSS pixels. */
  readonly offset: number;
  readonly height: number;
  readonly isUpward: boolean;
  /** Only for rows that can be selected. */
  readonly option?:
    | {
        readonly id: string;
        readonly label: string;
        readonly count: number;
        readonly isActive: boolean;
      }
    | undefined;
}

const Row = memo(
  function Row({ row, position, offset, height, isUpward, option }: RowElementProps) {
    const ref = useRef<HTMLDivElement>(null);
    const firstSize = useRef(row.size);
    useEffect(() => {
      // Once the row has the class, every new size cell starts the CSS animation by itself.
      if (firstSize.current !== row.size) ref.current?.classList.add("db-changed");
    }, [row.size]);
    const role = option ? undefined : "cell";
    return (
      <div
        ref={ref}
        {...getRowProps(row)}
        {...(option
          ? {
              role: "option",
              id: option.id,
              "aria-label": option.label,
              "aria-selected": option.isActive,
              "aria-posinset": position,
              "aria-setsize": option.count,
            }
          : { "aria-rowindex": position + 1 })}
        className="db-row"
        style={{
          ...columns,
          position: "absolute",
          [isUpward ? "bottom" : "top"]: offset,
          width: "100%",
          height,
        }}
      >
        <span
          aria-hidden="true"
          className="db-bar"
          style={{ position: "absolute", insetBlock: 0, right: 0, width: `${100 * row.fraction}%` }}
        />
        <span role={role} title={row.price}>
          {row.displayPrice}
        </span>
        <span key={row.size} role={role} title={row.size}>
          {row.displaySize}
        </span>
        <span role={role} title={String(row.total)}>
          {row.displayTotal}
        </span>
      </div>
    );
  },
  ({ row, option = {}, ...rest }, { row: nextRow, option: nextOption = {}, ...nextRest }) =>
    hasEqualValues(rest, nextRest) &&
    hasEqualValues(row, nextRow) &&
    hasEqualValues(option, nextOption),
);

interface Press {
  /** Of the pointer. A mouse and a finger can be down at the same time. */
  readonly id: number;
  /** Nothing once the press has been used, or when it must not count. */
  level: PriceLevel | undefined;
  readonly target: Element;
  readonly x: number;
  readonly y: number;
  readonly isMouse: boolean;
  /** Whether the pointer has gone up again, so that its click can follow. */
  isUp?: boolean;
}

interface SideProps extends LadderFormat {
  readonly view: OrderBookView;
  readonly side: LadderLevel["side"];
  readonly isStacked: boolean;
  /** Length of the longest best price if the other side has to line up with this one. */
  readonly minDigits: number;
  readonly height: number;
  readonly rowHeight: number;
  readonly labels: LadderLabels;
  readonly onSelectLevel: LadderProps["onSelectLevel"];
}

function Side({
  view,
  side,
  isStacked,
  minDigits,
  height,
  rowHeight,
  labels,
  onSelectLevel,
  ...format
}: SideProps) {
  const levels = side === "bid" ? view.bids : view.asks;
  const label = side === "bid" ? labels.bids : labels.asks;
  // The best price stays next to the spread, so stacked asks grow upward from the bottom.
  const isUpward = isStacked && side === "ask";
  const [distance, setDistance] = useState(0);
  const maxDistance = Math.max(0, levels.length * rowHeight - height);
  const page = Math.floor(height / rowHeight) || 1;
  const overscan = 3;
  const scrolled = Math.min(distance, maxDistance);
  const start = Math.max(0, Math.floor(scrolled / rowHeight) - overscan);
  // Overscan on both sides, plus one row for a viewport that starts partway through a row.
  const end = Math.min(levels.length, start + Math.ceil(height / rowHeight) + 2 * overscan + 1);

  // The price that the keyboard has reached. Its row moves with it.
  const [cursor, setCursor] = useState<string>();
  const active = levels.findIndex(({ price }) => price === cursor);
  const activeTop = active * rowHeight - scrolled;
  const isActiveVisible = active >= 0 && activeTop > -rowHeight && activeTop < height;
  // Where it was last, for the time after its price is gone.
  const lastActive = useRef(-1);
  useEffect(() => {
    if (active >= 0) lastActive.current = active;
  }, [active]);
  const id = useId();

  // What the pointer went down on. By the time it goes up, the row can be somewhere else.
  const press = useRef<Press>(undefined);
  function spoil() {
    if (press.current) press.current.level = undefined;
  }
  // Prices that were gone in between are not the ones that somebody has pressed.
  useEffect(() => {
    if (!levels.length) spoil();
  }, [levels]);

  function find(target: EventTarget) {
    const price = (target as Element).closest("[data-price]")?.getAttribute("data-price");
    return levels.find((level) => level.price === price);
  }
  function select(level: PriceLevel | undefined) {
    // The effect above can come later than this.
    if (!level || !levels.length) return;
    setCursor(level.price);
    onSelectLevel!({ ...level, side });
  }
  function release({ clientX, clientY }: MouseEvent) {
    const { level, x, y } = press.current!;
    spoil();
    if (Math.hypot(clientX - x, clientY - y) < 10) select(level);
  }
  const pointer = onSelectLevel && {
    onPointerDown(event: PointerEvent) {
      if (!event.isPrimary) return;
      press.current = {
        id: event.pointerId,
        level: event.button ? undefined : find(event.target),
        target: event.target as Element,
        x: event.clientX,
        y: event.clientY,
        isMouse: event.pointerType === "mouse",
      };
    },
    // Browsers send no click if what was pressed is gone by now. Otherwise, a finger and a pen
    // wait for the click, or it could reach something behind a ladder that closes now.
    onPointerUp(event: PointerEvent) {
      if (press.current?.id !== event.pointerId) return;
      press.current.isUp = true;
      if (press.current.isMouse || !press.current.target.isConnected) release(event);
    },
    onClick(event: MouseEvent) {
      // Assistive technology clicks without a press.
      if (!event.detail || !press.current) select(find(event.target));
      // Another pointer has clicked. Its id does not tell, because in Safari a finger clicks with
      // the id of the mouse.
      else if (!press.current.isUp) return;
      else if (!press.current.isMouse) release(event);
      press.current = undefined;
    },
    onPointerCancel(event: PointerEvent) {
      if (press.current?.id === event.pointerId) press.current = undefined;
    },
    onContextMenu: spoil,
    // This can scroll the page as well as the list.
    onWheel: spoil,
  };

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (onSelectLevel && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      // Nothing if the price is gone or out of sight. Its neighbor would be another one.
      if (isActiveVisible && !event.repeat) onSelectLevel({ ...levels[active]!, side });
      return;
    }
    const down = isUpward ? -1 : 1;
    const known = active < 0 ? lastActive.current : active;
    const from = onSelectLevel ? known : distance / rowHeight;
    const targets: Record<string, number> = {
      Home: isUpward ? Infinity : 0,
      End: isUpward ? 0 : Infinity,
      ArrowDown: from + down,
      ArrowUp: from - down,
      PageDown: from + down * page,
      PageUp: from - down * page,
    };
    const target = targets[event.key];
    if (typeof target !== "number") return;
    event.preventDefault();
    const index = Math.max(0, Math.min(target, levels.length - 1));
    let next = index * rowHeight;
    if (onSelectLevel) {
      setCursor(levels[index]?.price);
      // Scroll only as far as it takes to see the whole row.
      next = Math.max(next + rowHeight - height, Math.min(distance, next));
    }
    next = Math.min(next, maxDistance);
    event.currentTarget.scrollTop = isUpward ? -next : next;
    setDistance(next);
  }

  const mounted = rows(view, side, format, start, end);
  const digits = Math.max(minDigits, ...mounted.map((row) => row.displayPrice.length));
  const priceWidth = { "--db-price-width": `calc(${digits}ch + 0.5rem)` } as CSSProperties;
  const items = mounted.map((row, offset) => {
    const index = start + offset;
    return (
      <Row
        key={row.key}
        row={row}
        position={isUpward ? levels.length - index : index + 1}
        offset={index * rowHeight}
        height={rowHeight}
        isUpward={isUpward}
        option={
          onSelectLevel && {
            id: id + row.price,
            label: `${row.displayPrice}, ${labels.size} ${row.displaySize}, ${labels.total} ${row.displayTotal}`,
            count: levels.length,
            isActive: index === active,
          }
        }
      />
    );
  });
  const heading = onSelectLevel ? undefined : "columnheader";
  return (
    <div
      className="db-side"
      data-side={side}
      style={priceWidth}
      {...(!onSelectLevel && {
        role: "table",
        "aria-label": label,
        "aria-rowcount": levels.length + 1,
      })}
    >
      <div
        className="db-header"
        style={{ ...columns, ...gutter, overflow: "hidden" }}
        {...(onSelectLevel ? { "aria-hidden": true } : { role: "row", "aria-rowindex": 1 })}
      >
        <span role={heading}>{isStacked ? labels.price : label}</span>
        <span role={heading}>{labels.size}</span>
        <span role={heading}>{labels.total}</span>
      </div>
      <div
        className="db-levels"
        role={onSelectLevel ? "listbox" : "rowgroup"}
        tabIndex={0}
        aria-label={label}
        aria-activedescendant={
          onSelectLevel && isActiveVisible ? id + levels[active]!.price : undefined
        }
        onKeyDown={navigate}
        onScroll={(event) => {
          spoil();
          // In a reversed container the distance is negative.
          setDistance(Math.abs(event.currentTarget.scrollTop));
        }}
        {...pointer}
        style={{
          ...gutter,
          height,
          overflow: "auto",
          display: "flex",
          flexDirection: isUpward ? "column-reverse" : "column",
        }}
      >
        <div
          role="presentation"
          style={{ position: "relative", flex: "none", height: levels.length * rowHeight }}
        >
          {isUpward ? items.reverse() : items}
        </div>
      </div>
    </div>
  );
}

/** The levels of a book, side by side or stacked. Each side scrolls on its own and keeps the
 * best price in place while the book changes. Only the rows that you can see and a few
 * around them are mounted and formatted.
 *
 * Tab reaches a side. The arrow keys, Page Up, Page Down, Home and End scroll it, or move from
 * row to row if there is an `onSelectLevel`, and then Enter selects. Colors follow the
 * `color-scheme` of the page.
 * @example
 * return <OrderBookLadder view={view} layout="stacked" onSelectLevel={({ price }) => setPrice(price)} />;
 */
export function OrderBookLadder({
  view,
  layout = "columns",
  height = 320,
  rowHeight = 28,
  labels,
  className,
  style,
  children,
  ...rest
}: LadderProps): ReactElement {
  if (!(rowHeight > 0 && height > 0)) throw new RangeError("Expected positive row dimensions");
  const isStacked = layout === "stacked";
  const words = { ...english, ...labels };
  const { formatPrice = (price: string) => price } = rest;
  const spread = () => (view.spread === null ? "-" : formatPrice(plain(view.spread)));
  // At a price of 1000, the asks have a digit more than the bids, but one heading for both.
  const minDigits = isStacked
    ? Math.max(
        ...[view.bids[0], view.asks[0]].map((best) => (best ? formatPrice(best.price).length : 0)),
      )
    : 0;
  const shared = { view, isStacked, minDigits, height, rowHeight, labels: words, ...rest };
  // A browser forgets how far an element has scrolled when it moves, so each layout has its own.
  const bids = (
    <Side key={`${layout} bids`} side="bid" {...shared} onSelectLevel={rest.onSelectLevel} />
  );
  const asks = (
    <Side key={`${layout} asks`} side="ask" {...shared} onSelectLevel={rest.onSelectLevel} />
  );
  return (
    <div
      className={className ? `db-ladder ${className}` : "db-ladder"}
      data-layout={layout}
      style={style}
    >
      {isStacked ? asks : bids}
      {isStacked && <div className="db-middle">{children ?? `${words.spread} ${spread()}`}</div>}
      {isStacked ? bids : asks}
    </div>
  );
}

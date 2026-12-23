import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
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
import { plain, translate, type LadderFormat } from "./format.js";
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

/** The words in a ladder. Those that you leave out stay English.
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
  readonly bids?: string | undefined;
  /** Name of the asks. Side by side, it is also the heading of their prices. */
  readonly asks?: string | undefined;
  /** Heading of the prices in the stacked layout. */
  readonly price?: string | undefined;
  /** Heading of the sizes. */
  readonly size?: string | undefined;
  /** Heading of the running totals. */
  readonly total?: string | undefined;
  /** What stands before the spread in the stacked layout. */
  readonly spread?: string | undefined;
}
const english = {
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
export interface BookStyle extends CSSProperties {
  /** Color of the bids. */
  readonly "--db-bid"?: string | undefined;
  /** Color of the asks. */
  readonly "--db-ask"?: string | undefined;
  /** Strength of the depth bars, from 0 to 1. */
  readonly "--db-bar-opacity"?: number | string | undefined;
  /** Size of the text. */
  readonly "--db-font-size"?: string | undefined;
  /** Color of the headings and of the axis. */
  readonly "--db-muted"?: string | undefined;
  /** Color of the lines. */
  readonly "--db-line"?: string | undefined;
  /** Color of the outline around what has the keyboard focus. */
  readonly "--db-focus"?: string | undefined;
}

/** Props of `OrderBookLadder`.
 * @example
 * const props: OrderBookLadderProps = { view, layout: "stacked", height: 224, rowHeight: 28 };
 */
export interface OrderBookLadderProps extends LadderFormat {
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
   * selected if somebody scrolls, lets go more than about 10 pixels away or outside of the list,
   * or if the book has lost its prices in between.
   *
   * Each side is then a `listbox` with an `option` per row, and no longer a `table`.
   *
   * With `grouping`, the price is the edge of its group: a bid is rounded down, an ask up. If
   * you switch between two books that are both live, give each ladder its own `key`. */
  readonly onSelectLevel?: ((level: LadderLevel) => void) | undefined;
  /** Words to use instead of the English ones. */
  readonly labels?: LadderLabels | undefined;
  /** Another class for the outer element, next to `db-ladder`. */
  readonly className?: string | undefined;
  /** Styles for the outer element. */
  readonly style?: BookStyle | undefined;
  /** What stands between asks and bids in the stacked layout, for example the last trade. The
   * spread by default. */
  readonly children?: ReactNode;
}
/** @deprecated Use `OrderBookLadderProps`. Goes in 1.0.0. */
export type LadderProps = OrderBookLadderProps;

// The price is the last to be cut off, because the first digits of 0.00001229 are the same in every
// row. The width is one for all rows of a side, or the columns behind it would not line up. It is
// counted in digits, so a long unit after the price can still be too wide for a narrow ladder.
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

/** Whether an element has the focus, or gets it back with the window. @internal */
export function isActiveElement(element: Element) {
  return (element.getRootNode() as Document | ShadowRoot).activeElement === element;
}

// Before the browser paints. React 18 warns about that on a server, where nothing is painted.
const useScrollEffect = typeof document === "undefined" ? useEffect : useLayoutEffect;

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
  readonly labels: typeof english;
  readonly onSelectLevel: OrderBookLadderProps["onSelectLevel"];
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

  // The price that the keyboard has reached. Its row moves with it.
  const [cursor, setCursor] = useState<string>();
  const active = levels.findIndex(({ price }) => price === cursor);
  // Its last row, for the time after the price is gone.
  const [lastActive, setLastActive] = useState(-1);
  if (active >= 0 && active !== lastActive) setLastActive(active);
  const place = active < 0 ? lastActive : active;
  // After a key, the list keeps that row in view until somebody scrolls, presses or leaves.
  const [isFollowing, setIsFollowing] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // Where the list is by now, and whether it still follows. After an event, React 18 can render an
  // update of the book first, with the state from before.
  const position = useRef(0);
  const follows = useRef(false);
  // Whether the focus has been somewhere else on the page.
  const hasLeft = useRef(true);

  // As close to where somebody has left the list as the row allows.
  const nearest = (index: number, from: number) =>
    Math.max((index + 1) * rowHeight - height, Math.min(from, index * rowHeight));
  const wanted = isFollowing && place >= 0 ? nearest(place, distance) : distance;
  const scrolled = Math.max(0, Math.min(wanted, maxDistance));
  const overscan = 3;
  const start = Math.max(0, Math.floor(scrolled / rowHeight) - overscan);
  // Overscan on both sides, plus one row for a viewport that starts partway through a row.
  const end = Math.min(levels.length, start + Math.ceil(height / rowHeight) + 2 * overscan + 1);

  function isActiveInView(from: number) {
    const top = active * rowHeight - from;
    return active >= 0 && top > -rowHeight && top < height;
  }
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

  // In a reversed container the number is negative. Beyond the end of a list, where Safari can
  // pull it, the sign is the other one.
  const measure = (element: Element) =>
    Math.max(0, isUpward ? -element.scrollTop : element.scrollTop);
  function scrollTo(next: number) {
    // Not scrollIntoView, because that can move the page as well.
    const element = list.current!;
    element.scrollTop = isUpward ? -next : next;
    // A browser rounds it.
    position.current = measure(element);
  }
  useScrollEffect(() => {
    const element = list.current!;
    // A hidden list says 0 and does not scroll. It gets its place back.
    if (!element.clientHeight) return;
    // Without a listener there is no price to follow.
    if (!onSelectLevel) follows.current = false;
    const now = measure(element);
    // The browser moves a list to its start when that moves in the page, and to its end when that
    // comes closer. It still follows the keyboard then.
    if (follows.current && (now < 1 || now > maxDistance - 1)) position.current = now;
    else notice(element);
    if (!follows.current) {
      // The rows are still those around the price.
      if (isFollowing) unfollow();
    } else if (position.current !== scrolled) scrollTo(scrolled);
  });
  function follow() {
    follows.current = true;
    setIsFollowing(true);
  }
  function unfollow() {
    follows.current = false;
    setDistance(position.current);
    setIsFollowing(false);
  }

  // See whether somebody has scrolled. The event can come late, or never if React was not there.
  function notice(element: Element) {
    const now = measure(element);
    // The list has scrolled by itself.
    if (Math.abs(now - position.current) < 1) return;
    position.current = now;
    spoil();
    unfollow();
  }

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
    notice(list.current!);
    const { level, x, y } = press.current!;
    spoil();
    if (Math.hypot(clientX - x, clientY - y) < 10) select(level);
  }
  const pointer = onSelectLevel && {
    onPointerDown(event: PointerEvent) {
      notice(list.current!);
      // Nothing scrolls away from under a pointer.
      unfollow();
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
    onWheel() {
      spoil();
      unfollow();
    },
  };

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    // A shortcut of the browser or of the app.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    notice(event.currentTarget);
    if (onSelectLevel && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      // Nothing if the price is gone or out of sight. Its neighbor would be another one.
      if (isActiveInView(follows.current ? scrolled : position.current) && !event.repeat)
        onSelectLevel({ ...levels[active]!, side });
      return;
    }
    const down = isUpward ? -1 : 1;
    const from = onSelectLevel ? place : position.current / rowHeight;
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
    spoil();
    const index = Math.max(0, Math.min(target, levels.length - 1));
    if (onSelectLevel) {
      setCursor(levels[index]?.price);
      setDistance(Math.min(nearest(index, position.current), maxDistance));
      follow();
      return;
    }
    scrollTo(Math.min(index * rowHeight, maxDistance));
    unfollow();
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
        ref={list}
        className="db-levels"
        role={onSelectLevel ? "listbox" : "rowgroup"}
        tabIndex={0}
        aria-label={label}
        aria-activedescendant={
          onSelectLevel && isActiveInView(scrolled) ? id + levels[active]!.price : undefined
        }
        onKeyDown={navigate}
        onScroll={(event) => {
          notice(event.currentTarget);
        }}
        onFocus={({ currentTarget }) => {
          // Back from another window, the list stays as it was.
          if (onSelectLevel && hasLeft.current && currentTarget.matches(":focus-visible")) follow();
          hasLeft.current = false;
        }}
        onBlur={({ currentTarget }) => {
          if (isActiveElement(currentTarget)) return;
          hasLeft.current = true;
          unfollow();
        }}
        {...pointer}
        style={{
          ...gutter,
          height,
          overflow: "auto",
          // On a page that scrolls smoothly, every step on the way would look like somebody's own.
          scrollBehavior: "auto",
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
}: OrderBookLadderProps): ReactElement {
  if (!(rowHeight > 0 && height > 0)) throw new RangeError("Expected positive row dimensions");
  const isStacked = layout === "stacked";
  const words = translate(english, labels);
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

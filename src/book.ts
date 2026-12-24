import {
  BookError,
  type BookSnapshot,
  type Frame,
  type Level,
  type OrderBookView,
  type PriceLevel,
  type ViewOptions,
} from "./types.js";

const decimal = /^\d+(?:\.\d+)?$/;

// Reject price aliases that would silently merge distinct ticks in the numeric index.
// Only a size may be zero, and only when it is written as zero: that is a delete.
function numberOf(text: string, kind: "price" | "size" | "grouping") {
  const value = Number(text);
  if (
    typeof text !== "string" ||
    text.length > 100 ||
    !decimal.test(text) ||
    !Number.isFinite(value) ||
    (value === 0 && (kind !== "size" || /[1-9]/.test(text)))
  ) {
    const hint = kind === "grouping" ? ', use decimal text such as "0.5"' : "";
    throw new BookError("invalid", `Invalid ${kind} ${JSON.stringify(text)}${hint}`);
  }
  return value;
}

// Ignore differences in scale, but never merge distinct ticks that map to one numeric key.
function canonical(text: string) {
  return text
    .replace(/^0+(?=\d)/, "")
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");
}

class Side {
  private keys: number[] = [];
  private rows = new Map<number, Level>();
  // Where a snapshot was cut off, if it was. Prices beyond it exist, but nobody has said which.
  private edge: string | undefined;
  constructor(
    private direction: 1 | -1,
    private depth: number,
    private requested: number,
    private isExact: boolean,
  ) {}

  apply(levels: readonly Level[], reset: boolean) {
    if (reset) {
      this.rows.clear();
      this.keys = [];
      this.edge = undefined;
    }
    for (const [price, size] of levels) {
      const key = numberOf(price, "price");
      const quantity = numberOf(size, "size");
      const previous = this.rows.get(key);
      if (previous && previous[0] !== price && canonical(previous[0]) !== canonical(price)) {
        throw new BookError(
          "invalid",
          `Price ${price} has more digits than a number can tell apart`,
        );
      }
      // One known price among unknown ones says nothing.
      if (!previous && isBeyond(price, this.edge, this.direction)) continue;
      if (quantity) {
        this.rows.set(key, [price, size]);
        if (!reset && !previous) this.keys.splice(this.position(key), 0, key);
      } else if (previous) {
        this.rows.delete(key);
        if (!reset) this.keys.splice(this.position(key), 1);
      }
    }
    // Sort snapshots once. Trim only after the batch, since later deletes can promote a level.
    if (reset) {
      this.keys = Array.from(this.rows.keys()).sort(
        (left, right) => (left - right) * this.direction,
      );
      if (levels.length >= this.requested) this.edge = this.rows.get(this.keys.at(-1)!)?.[0];
    }
    if (this.isExact && this.keys.length > this.depth) {
      const message = `Update missing: ${this.keys.length} levels in a feed of ${this.depth}`;
      throw new BookError("gap", message);
    }
    while (this.keys.length > this.depth) this.rows.delete(this.keys.pop()!);
    if (!this.left()) {
      const message = `The price has moved past all ${this.requested} levels of the snapshot`;
      throw new BookError("gap", message);
    }
  }

  private position(key: number) {
    let low = 0;
    let high = this.keys.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((this.keys[middle]! - key) * this.direction < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  *top(count = Infinity) {
    for (let index = 0; index < Math.min(this.keys.length, count); index++) {
      yield this.rows.get(this.keys[index]!)!;
    }
  }

  best() {
    return this.rows.get(this.keys[0]!)?.[0];
  }

  // The last price that is known, or nothing if there are no others.
  end() {
    return this.rows.get(this.keys[this.depth - 1]!)?.[0] ?? this.edge;
  }

  // How many of the requested levels are left, as a share. A complete side never runs out.
  left() {
    return this.edge === undefined ? 1 : this.keys.length / this.requested;
  }
}

function placesOf(text: string) {
  const dot = text.indexOf(".");
  return dot < 0 ? 0 : text.length - dot - 1;
}

// The decimals that count. Binance writes 2.5 as 2.50000000.
export function usedPlacesOf(text: string) {
  let end = text.length;
  while (text.charCodeAt(end - 1) === 48) end--;
  return Math.max(0, placesOf(text) - text.length + end);
}

// As a number, 0.1 + 0.2 is 0.30000000000000004. Up to 15 digits, rounding gives the exact sum.
// Beyond them it would only add another error, and small sizes could stop to count.
function tidy(value: number, places: number) {
  const unit = 10 ** places;
  const units = Math.round(value * unit);
  return units < 1e15 ? units / unit : value;
}

// A decimal as an integer and the number of its decimals. Only grouping, quote totals, spread,
// midpoint and prices that are equal as numbers need this.
type Exact = readonly [units: bigint, places: number];
const zero: Exact = [0n, 0];

function parts(value: string): Exact {
  return [BigInt(value.replace(".", "")), placesOf(value)];
}

function scale(value: bigint, places: number) {
  return value * 10n ** BigInt(places);
}

// The sum has as many decimals as the finer of the two.
function add([one, onePlaces]: Exact, [other, otherPlaces]: Exact): Exact {
  const places = Math.max(onePlaces, otherPlaces);
  return [scale(one, places - onePlaces) + scale(other, places - otherPlaces), places];
}

function subtract(one: Exact, [units, places]: Exact) {
  return add(one, [-units, places]);
}

function format([value, places]: Exact) {
  const digits = value.toString().padStart(places + 1, "0");
  return places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
}

// Whether a price is further from the best one than the end. Where numbers cannot tell, digits do.
function isBeyond(price: string, end: string | undefined, direction: 1 | -1) {
  if (end === undefined) return false;
  const distance = Number(price) - Number(end) || subtract(parts(price), parts(end))[0];
  return direction > 0 ? distance > 0 : distance < 0;
}

// A level or a group, with its price times its size if somebody asked for that.
type Row = readonly [price: string, size: string, worth?: Exact | undefined];

// Multiplied before grouping, because the price of a group is only its edge.
function* valued(rows: Iterable<Level>): Generator<Row> {
  for (const [price, size] of rows) {
    const [priceUnits, pricePlaces] = parts(price);
    const [sizeUnits, sizePlaces] = parts(size);
    yield [price, size, [priceUnits * sizeUnits, pricePlaces + sizePlaces]];
  }
}

function* grouped(rows: Iterable<Row>, tick: string, roundUp: boolean): Generator<Row> {
  const [tickUnits, tickPlaces] = parts(tick);
  let bucket: bigint | undefined;
  let label = "";
  let border = 0;
  let quantity = zero;
  let worth: Exact | undefined;
  for (const [price, size, value] of rows) {
    // Ordinary numbers are enough for a price inside of the group. At its border and beyond,
    // align price and tick and divide. Bids round down, asks round up.
    if (bucket === undefined || (Number(price) - border) * (roundUp ? -1 : 1) <= 0) {
      const [priceUnits, pricePlaces] = parts(price);
      const denominator = scale(tickUnits, pricePlaces);
      const numerator = scale(priceUnits, tickPlaces);
      const index = (numerator + (roundUp ? denominator - 1n : 0n)) / denominator;
      if (index !== bucket) {
        if (bucket !== undefined) yield [label, format(quantity), worth];
        bucket = index;
        label = format([index * tickUnits, tickPlaces]);
        border = Number(label);
        quantity = zero;
        worth = undefined;
      }
    }
    quantity = add(quantity, parts(size));
    worth = value && add(worth ?? zero, value);
  }
  if (bucket !== undefined) yield [label, format(quantity), worth];
}

function project(
  side: Side,
  levels: number,
  tick: string | undefined,
  quote: boolean | undefined,
  isAsk: boolean,
) {
  const raw = quote ? valued(side.top()) : side.top();
  const projected = tick ? grouped(raw, tick, isAsk) : raw;
  const end = side.end();
  const rows: PriceLevel[] = [];
  let total = 0;
  let places = 0;
  let worthSoFar = zero;
  for (const [price, size, worth] of projected) {
    // This group goes on where the known levels end, so its size would be too small.
    if (isBeyond(price, end, isAsk ? 1 : -1)) break;
    places = Math.max(places, usedPlacesOf(size));
    total = tidy(total + Number(size), places);
    if (worth) {
      worthSoFar = add(worthSoFar, worth);
      const quoteSize = canonical(format(worth));
      rows.push({ price, size, total, quoteSize, quoteTotal: Number(format(worthSoFar)) });
    } else {
      rows.push({ price, size, total });
    }
    if (rows.length === levels) break;
  }
  return { rows, total };
}

/** Metadata of a book that is out of sync. */
export const unsynced = { seq: null, ts: null, checksum: "unavailable" } as const;
/** A book before it starts. A server renders this, whatever the book has received by then. */
export const idle: BookSnapshot = {
  version: 0,
  status: { state: "idle" },
  updates: 0,
  ...unsynced,
};
const emptyView: OrderBookView = {
  bids: [],
  asks: [],
  maxTotal: 0,
  mid: null,
  spread: null,
  imbalance: 0,
};

export function positive(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
  return value;
}

export class Book {
  private bids: Side;
  private asks: Side;
  private views = new Map<string, OrderBookView>();

  // The exchange maintains `depth` levels, and a snapshot had room for `requested`. If the depth is
  // exact, the exchange never has more.
  constructor(depth = Infinity, requested = Infinity, isExact = false) {
    this.bids = new Side(-1, depth, requested, isExact);
    this.asks = new Side(1, depth, requested, isExact);
  }

  apply({ kind, bids, asks }: Frame) {
    const reset = kind === "snapshot";
    // Heartbeats change nothing that anybody can see.
    if (reset || bids.length || asks.length) this.views.clear();
    this.bids.apply(bids, reset);
    this.asks.apply(asks, reset);
  }

  left() {
    return Math.min(this.bids.left(), this.asks.left());
  }

  // Whether every level is the same, also those that no view shows. Only the digits can differ.
  equals(other: Book) {
    const [one, two] = [this, other].map(({ bids, asks }) =>
      JSON.stringify(
        [bids, asks].map((side) => Array.from(side.top(), (level) => level.map(canonical))),
      ),
    );
    return one === two;
  }

  checksum(calculate: (bids: readonly Level[], asks: readonly Level[]) => number) {
    return calculate([...this.bids.top(25)], [...this.asks.top(25)]);
  }

  view({ levels = 20, grouping, quote }: ViewOptions = {}): OrderBookView {
    positive(levels, "levels");
    if (grouping !== undefined) numberOf(grouping, "grouping");
    const key = `${levels}/${grouping ?? ""}/${quote ? "quote" : ""}`;
    const cached = this.views.get(key);
    if (cached) return cached;

    const bestBid = this.bids.best();
    const bestAsk = this.asks.best();
    // Every empty view is the same object, so nothing piles up in a book that stays empty.
    if (bestBid === undefined && bestAsk === undefined) return emptyView;
    let mid = null;
    let spread = null;
    if (bestBid !== undefined && bestAsk !== undefined) {
      const bid = parts(bestBid);
      const ask = parts(bestAsk);
      const [sum, places] = add(bid, ask);
      mid = Number(`${sum * 5n}e-${places + 1}`);
      spread = Number(`${subtract(ask, bid)[0]}e-${places}`);
    }
    const bids = project(this.bids, levels, grouping, quote, false);
    const asks = project(this.asks, levels, grouping, quote, true);
    const sum = bids.total + asks.total;
    const view = {
      bids: bids.rows,
      asks: asks.rows,
      maxTotal: Math.max(bids.total, asks.total),
      mid,
      spread,
      imbalance: sum ? (bids.total - asks.total) / sum : 0,
    };
    this.views.set(key, view);
    return view;
  }
}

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
  // Where a snapshot was cut off. Prices beyond it exist, but nobody has said which.
  private edge: number;
  constructor(
    private direction: 1 | -1,
    private depth: number,
    private requested: number,
    private isExact: boolean,
  ) {
    this.edge = direction * Infinity;
  }

  apply(levels: readonly Level[], reset: boolean) {
    if (reset) {
      this.rows.clear();
      this.keys = [];
      this.edge = this.direction * Infinity;
    }
    for (const [price, size] of levels) {
      const key = numberOf(price, "price");
      const quantity = numberOf(size, "size");
      // One known price among unknown ones says nothing.
      if ((key - this.edge) * this.direction > 0) continue;
      const previous = this.rows.get(key);
      if (previous && previous[0] !== price && canonical(previous[0]) !== canonical(price)) {
        throw new BookError(
          "invalid",
          `Price ${price} has more digits than a number can tell apart`,
        );
      }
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
      if (levels.length >= this.requested) this.edge = this.keys.at(-1) ?? this.edge;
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

  *top(count: number) {
    for (let index = 0; index < Math.min(this.keys.length, count); index++) {
      yield this.rows.get(this.keys[index]!)!;
    }
  }

  best() {
    return this.rows.get(this.keys[0]!)?.[0];
  }

  // The last price that is known when a view uses this many levels.
  end(count: number) {
    return this.keys[Math.min(count, this.depth) - 1] ?? this.edge;
  }

  // How many of the requested levels are left, as a share. A complete side never runs out.
  left() {
    return Number.isFinite(this.edge) ? this.keys.length / this.requested : 1;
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

// Integer decimal arithmetic only on grouped paths. Retain the finest size scale per bucket.
function parts(value: string): [units: bigint, places: number] {
  return [BigInt(value.replace(".", "")), placesOf(value)];
}

function scale(value: bigint, places: number) {
  return value * 10n ** BigInt(places);
}

function format(value: bigint, places: number) {
  const digits = value.toString().padStart(places + 1, "0");
  return places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
}

function* grouped(rows: Iterable<Level>, tick: string, roundUp: boolean): Generator<Level> {
  const [tickUnits, tickPlaces] = parts(tick);
  let bucket: bigint | undefined;
  let label = "";
  let border = 0;
  let quantity = 0n;
  let quantityPlaces = 0;
  for (const [price, size] of rows) {
    // Ordinary numbers are enough for a price inside of the group. At its border and beyond,
    // align price and tick and divide. Bids round down, asks round up.
    if (bucket === undefined || (Number(price) - border) * (roundUp ? -1 : 1) <= 0) {
      const [priceUnits, pricePlaces] = parts(price);
      const denominator = scale(tickUnits, pricePlaces);
      const numerator = scale(priceUnits, tickPlaces);
      const index = (numerator + (roundUp ? denominator - 1n : 0n)) / denominator;
      if (index !== bucket) {
        if (bucket !== undefined) yield [label, format(quantity, quantityPlaces)];
        bucket = index;
        label = format(index * tickUnits, tickPlaces);
        border = Number(label);
        quantity = 0n;
        quantityPlaces = 0;
      }
    }
    const [sizeUnits, sizePlaces] = parts(size);
    const places = Math.max(sizePlaces, quantityPlaces);
    quantity = scale(quantity, places - quantityPlaces) + scale(sizeUnits, places - sizePlaces);
    quantityPlaces = places;
  }
  if (bucket !== undefined) yield [label, format(quantity, quantityPlaces)];
}

function project(
  side: Side,
  depth: number,
  levels: number,
  tick: string | undefined,
  isAsk: boolean,
) {
  const raw = side.top(depth);
  const projected = tick ? grouped(raw, tick, isAsk) : raw;
  const end = side.end(depth);
  const rows: PriceLevel[] = [];
  let total = 0;
  let places = 0;
  for (const [price, size] of projected) {
    // This group goes on where the known levels end, so its size would be too small.
    if ((Number(price) - end) * (isAsk ? 1 : -1) > 0) break;
    places = Math.max(places, usedPlacesOf(size));
    total = tidy(total + Number(size), places);
    rows.push({ price, size, total });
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

  // A view uses `limit` levels, the exchange maintains `depth` of them, and a snapshot had room
  // for `requested`. If the depth is exact, the exchange never has more.
  constructor(
    private limit = Infinity,
    depth = Infinity,
    requested = Infinity,
    isExact = false,
  ) {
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
        [bids, asks].map((side) => Array.from(side.top(Infinity), (level) => level.map(canonical))),
      ),
    );
    return one === two;
  }

  checksum(calculate: (bids: readonly Level[], asks: readonly Level[]) => number) {
    return calculate([...this.bids.top(25)], [...this.asks.top(25)]);
  }

  view({ levels = 20, grouping }: ViewOptions = {}): OrderBookView {
    positive(levels, "levels");
    if (grouping !== undefined) numberOf(grouping, "grouping");
    const key = `${levels}/${grouping ?? ""}`;
    const cached = this.views.get(key);
    if (cached) return cached;

    const bestBid = this.bids.best();
    const bestAsk = this.asks.best();
    // Every empty view is the same object, so nothing piles up in a book that stays empty.
    if (bestBid === undefined && bestAsk === undefined) return emptyView;
    let mid = null;
    let spread = null;
    if (bestBid !== undefined && bestAsk !== undefined) {
      const [bidUnits, bidPlaces] = parts(bestBid);
      const [askUnits, askPlaces] = parts(bestAsk);
      const places = Math.max(bidPlaces, askPlaces);
      const bid = scale(bidUnits, places - bidPlaces);
      const ask = scale(askUnits, places - askPlaces);
      mid = Number(`${(bid + ask) * 5n}e-${places + 1}`);
      spread = Number(`${ask - bid}e-${places}`);
    }
    const bids = project(this.bids, this.limit, levels, grouping, false);
    const asks = project(this.asks, this.limit, levels, grouping, true);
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

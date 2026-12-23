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
  constructor(private direction: 1 | -1) {}

  copy() {
    const side = new Side(this.direction);
    side.keys = this.keys.slice();
    side.rows = new Map(this.rows);
    return side;
  }

  apply(levels: readonly Level[], reset: boolean, limit: number) {
    if (reset) {
      this.rows.clear();
      this.keys = [];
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
    }
    while (this.keys.length > limit) this.rows.delete(this.keys.pop()!);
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
    return this.keys[0];
  }
}

// Integer decimal arithmetic only on grouped paths. Retain the finest size scale per bucket.
function parts(value: string): [units: bigint, places: number] {
  const dot = value.indexOf(".");
  return [BigInt(value.replace(".", "")), dot < 0 ? 0 : value.length - dot - 1];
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
  let quantity = 0n;
  let quantityPlaces = 0;
  for (const [price, size] of rows) {
    // Align price and tick before division. Bids round down, asks round up.
    const [priceUnits, pricePlaces] = parts(price);
    const denominator = scale(tickUnits, pricePlaces);
    const numerator = scale(priceUnits, tickPlaces);
    const index = (numerator + (roundUp ? denominator - 1n : 0n)) / denominator;
    if (bucket !== undefined && index !== bucket) {
      yield [format(bucket * tickUnits, tickPlaces), format(quantity, quantityPlaces)];
      quantity = 0n;
      quantityPlaces = 0;
    }
    const [sizeUnits, sizePlaces] = parts(size);
    const places = Math.max(sizePlaces, quantityPlaces);
    quantity = scale(quantity, places - quantityPlaces) + scale(sizeUnits, places - sizePlaces);
    quantityPlaces = places;
    bucket = index;
  }
  if (bucket !== undefined) {
    yield [format(bucket * tickUnits, tickPlaces), format(quantity, quantityPlaces)];
  }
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
  const rows: PriceLevel[] = [];
  let total = 0;
  for (const [price, size] of projected) {
    total += Number(size);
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
  private bids = new Side(-1);
  private asks = new Side(1);
  private views = new Map<string, OrderBookView>();
  constructor(
    private depth = Infinity,
    private feedDepth = Infinity,
  ) {}

  // Only feeds that supply checksums need a private candidate for validation.
  copy() {
    const book = new Book(this.depth, this.feedDepth);
    book.bids = this.bids.copy();
    book.asks = this.asks.copy();
    return book;
  }

  apply(frame: Frame) {
    const reset = frame.kind === "snapshot";
    this.views.clear();
    this.bids.apply(frame.bids, reset, this.feedDepth);
    this.asks.apply(frame.asks, reset, this.feedDepth);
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
    const hasBothSides = bestBid !== undefined && bestAsk !== undefined;
    const bids = project(this.bids, this.depth, levels, grouping, false);
    const asks = project(this.asks, this.depth, levels, grouping, true);
    const sum = bids.total + asks.total;
    const view = {
      bids: bids.rows,
      asks: asks.rows,
      maxTotal: Math.max(bids.total, asks.total),
      mid: hasBothSides ? (bestBid + bestAsk) / 2 : null,
      spread: hasBothSides ? bestAsk - bestBid : null,
      imbalance: sum ? (bids.total - asks.total) / sum : 0,
    };
    this.views.set(key, view);
    return view;
  }
}

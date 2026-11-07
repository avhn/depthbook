import {
  BookError,
  type Frame,
  type Level,
  type OrderBookView,
  type PriceLevel,
  type ViewOptions,
} from "./types.js";

// Reject price aliases that would silently merge distinct ticks in the numeric index.
const decimal = /^\d+(?:\.\d+)?$/;
function numberOf(text: string, price: boolean) {
  const n = Number(text);
  if (
    typeof text !== "string" ||
    text.length > 100 ||
    !decimal.test(text) ||
    !Number.isFinite(n) ||
    (n === 0 && (price || /[1-9]/.test(text)))
  )
    throw new BookError("invalid", "Invalid decimal level");
  return n;
}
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
      const key = numberOf(price, true),
        qty = numberOf(size, false);
      const previous = this.rows.get(key);
      if (previous && previous[0] !== price && canonical(previous[0]) !== canonical(price))
        throw new BookError("invalid", "Price exceeds numeric key precision");
      if (qty) {
        this.rows.set(key, [price, size]);
        if (!reset && !previous) this.keys.splice(this.index(key), 0, key);
      } else if (previous) {
        this.rows.delete(key);
        if (!reset) this.keys.splice(this.index(key), 1);
      }
    }
    if (reset) this.keys = Array.from(this.rows.keys()).sort((a, b) => (a - b) * this.direction);
    while (this.keys.length > limit) this.rows.delete(this.keys.pop()!);
  }
  private index(key: number) {
    let lo = 0,
      hi = this.keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((this.keys[mid]! - key) * this.direction < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  *top(count: number) {
    for (let i = 0; i < Math.min(this.keys.length, count); i++) yield this.rows.get(this.keys[i]!)!;
  }
  best() {
    return this.keys[0];
  }
}

// Integer decimal arithmetic only on grouped paths. Retain the finest size scale per bucket.
function parts(value: string): [bigint, number] {
  const dot = value.indexOf(".");
  return [BigInt(value.replace(".", "")), dot < 0 ? 0 : value.length - dot - 1];
}
function scale(value: bigint, places: number) {
  return value * 10n ** BigInt(places);
}
function format(value: bigint, places: number) {
  const s = value.toString().padStart(places + 1, "0");
  return places ? `${s.slice(0, -places)}.${s.slice(-places)}` : s;
}
function* grouped(rows: Iterable<Level>, tick: string, ceil: boolean): Generator<Level> {
  const [step, places] = parts(tick);
  let last: bigint | undefined,
    quantity = 0n,
    digits = 0;
  for (const [price, size] of rows) {
    const [p, precision] = parts(price);
    const denominator = scale(step, precision);
    const index = (scale(p, places) + (ceil ? denominator - 1n : 0n)) / denominator;
    if (last !== undefined && index !== last) {
      yield [format(last * step, places), format(quantity, digits)];
      quantity = 0n;
      digits = 0;
    }
    const [n, s] = parts(size),
      d = Math.max(s, digits);
    quantity = scale(quantity, d - digits) + scale(n, d - s);
    digits = d;
    last = index;
  }
  if (last !== undefined) yield [format(last * step, places), format(quantity, digits)];
}
function project(
  side: Side,
  depth: number,
  levels: number,
  tick: string | undefined,
  ask: boolean,
) {
  const raw = side.top(depth),
    rows: PriceLevel[] = [];
  let total = 0;
  for (const [price, size] of tick ? grouped(raw, tick, ask) : raw) {
    total += Number(size);
    rows.push({ price, size, total });
    if (rows.length === levels) break;
  }
  return { rows, total };
}
export function positive(value: number) {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new RangeError("Expected a positive integer");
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
    positive(levels);
    if (grouping !== undefined) numberOf(grouping, true);
    const key = `${levels}/${grouping ?? ""}`;
    const cached = this.views.get(key);
    if (cached) return cached;
    const bid = this.bids.best(),
      ask = this.asks.best();
    const bids = project(this.bids, this.depth, levels, grouping, false),
      asks = project(this.asks, this.depth, levels, grouping, true);
    const sum = bids.total + asks.total;
    const view = {
      bids: bids.rows,
      asks: asks.rows,
      maxTotal: Math.max(bids.total, asks.total),
      mid: bid === undefined || ask === undefined ? null : (bid + ask) / 2,
      spread: bid === undefined || ask === undefined ? null : ask - bid,
      imbalance: sum ? (bids.total - asks.total) / sum : 0,
    };
    this.views.set(key, view);
    return view;
  }
}

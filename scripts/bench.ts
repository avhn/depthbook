import { Book } from "../src/book.js";
import type { Frame, Level } from "depthbook";
import { arch, cpus, platform, release } from "node:os";

console.log(cpus()[0]?.model, arch(), platform(), release(), `Bun ${Bun.version}`);
function measure(name: string, n: number, fn: (i: number) => void) {
  for (let i = 0; i < 2000; i++) fn(i);
  const samples = Array.from({ length: 5 }, () => {
    const start = performance.now();
    for (let i = 0; i < n; i++) fn(i);
    return Math.round((n * 1000) / (performance.now() - start));
  });
  console.log(name, samples.sort((a, b) => a - b)[2], "ops/s");
}
const book = new Book();
function rows(sign: number) {
  return Array.from({ length: 1000 }, (_, i): Level => [
    (50000 + ((i + 1) * sign) / 10).toFixed(1),
    "1.25",
  ]);
}
const snapshot: Frame = { kind: "snapshot", seq: 0, ts: 0, bids: rows(-1), asks: rows(1) };
book.apply(snapshot);
const changes = Array.from({ length: 2000 }, (_, i): Frame => ({
  kind: "delta",
  seq: i,
  ts: i,
  bids: [[snapshot.bids[i % 1000]![0], i < 1000 ? "0" : "1.25"]],
  asks: [],
}));
function apply(i: number) {
  book.apply(changes[i % 2000]!);
}
measure("delete/reinsert", 100000, apply);
const replacements = changes.map((frame, i): Frame => ({
  ...frame,
  bids: [[frame.bids[0]![0], i < 1000 ? "2" : "1.25"]],
}));
function replace(i: number) {
  book.apply(replacements[i % 2000]!);
}
measure("replace", 100000, replace);
let sink = 0;
measure("replace + top 20", 20000, (i) => {
  replace(i);
  sink += book.view().maxTotal;
});
measure("replace + top 20 grouped by 1", 4000, (i) => {
  replace(i);
  sink += book.view({ grouping: "1" }).maxTotal;
});
const map = new Map(snapshot.bids.map(([p, s]) => [Number(p), s]));
measure("baseline: replace + sort 1000 bids only", 10000, (i) => {
  const [price, size] = replacements[i % 2000]!.bids[0]!;
  map.set(Number(price), size);
  sink += [...map.keys()].sort((a, b) => b - a)[19]!;
});
if (!sink) throw new Error("No results");

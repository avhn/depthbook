// Minified and gzipped size of every entry, with the internals it imports but without React.
// Fails when one outgrows its budget or when the README says something else.
import { resolve } from "node:path";

const budgets = {
  index: 7900,
  createOrderBook: 6600,
  createManualBook: 2800,
  binance: 1600,
  okx: 1900,
  coinbase: 1600,
  kraken: 1900,
  bybit: 1600,
  testing: 7900,
  react: 12800,
};
type Entry = keyof typeof budgets;

async function measure(entry: Entry) {
  // Two of them are not files, but what a bundler makes of an app that imports nothing else.
  const app = (name: string) => ({
    [resolve(`dist/${name}.js`)]: `import { ${name} } from "./index.js"; console.log(${name});`,
  });
  const build = await Bun.build({
    entrypoints: [resolve(`dist/${entry}.js`)],
    files: { ...app("createOrderBook"), ...app("createManualBook") },
    target: "browser",
    minify: true,
    external: ["react", "react/jsx-runtime"],
  });
  const [output] = build.outputs;
  if (!build.success || !output) throw new Error(`Could not bundle ${entry}`);
  const compressed = Bun.gzipSync(new Uint8Array(await output.arrayBuffer())) as Uint8Array;
  return compressed.byteLength;
}

const entries = Object.keys(budgets) as Entry[];
const sizes = Object.fromEntries(
  await Promise.all(entries.map(async (entry) => [entry, await measure(entry)] as const)),
) as Record<Entry, number>;
for (const entry of entries) {
  console.log(`${entry}: ${sizes[entry]} of ${budgets[entry]} bytes`);
  if (sizes[entry] > budgets[entry]) process.exitCode = 1;
}

const exchanges = (["binance", "okx", "coinbase", "kraken", "bybit"] as const).map(
  (entry) => sizes[entry],
);
const readme = await Bun.file("README.md").text();
const claims: [RegExp, ...number[]][] = [
  [/badge\/core-([\d.]+)%20kB/, sizes.index],
  [/^\| `depthbook` +\| +([\d.]+) kB/m, sizes.index],
  [/imports only `createOrderBook` gets ([\d.]+) kB/, sizes.createOrderBook],
  [/only `createManualBook` ([\d.]+) kB/, sizes.createManualBook],
  [
    /^\| One exchange +\| +([\d.]+) to ([\d.]+) kB/m,
    Math.min(...exchanges),
    Math.max(...exchanges),
  ],
  [/^\| `depthbook\/react`, including the core +\| +([\d.]+) kB/m, sizes.react],
  [/^\| `depthbook\/testing`, including the core +\| +([\d.]+) kB/m, sizes.testing],
];
for (const [pattern, ...expected] of claims) {
  const stated = pattern.exec(readme)?.slice(1).map(Number) ?? [];
  // Rounding may differ by one step between platforms.
  const right = expected.every((bytes, index) => Math.abs(stated[index]! - bytes / 1000) <= 0.1);
  if (right) continue;
  const correct = expected.map((bytes) => (bytes / 1000).toFixed(1)).join(" to ");
  console.error(
    `README.md says ${stated.join(" to ") || "nothing"} for ${pattern}, not ${correct}`,
  );
  process.exitCode = 1;
}

export {};

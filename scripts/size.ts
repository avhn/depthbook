// Budget minified browser bundles, including imported internals but excluding React peers.
const budgets = {
  index: 5200,
  binance: 1600,
  okx: 1900,
  coinbase: 1600,
  kraken: 1900,
  bybit: 1600,
  testing: 2200,
  react: 8000,
};
for (const [entry, budget] of Object.entries(budgets)) {
  const build = await Bun.build({
    entrypoints: [`dist/${entry}.js`],
    target: "browser",
    minify: true,
    external: ["react", "react/jsx-runtime"],
  });
  if (!build.success || build.outputs.length !== 1)
    throw new Error(`Unexpected bundle for ${entry}`);
  const compressed = Bun.gzipSync(
    new Uint8Array(await build.outputs[0]!.arrayBuffer()),
  ) as Uint8Array;
  const bytes = compressed.byteLength;
  console.log(`${entry}: ${bytes} / ${budget} bytes gzip`);
  if (bytes > budget) process.exitCode = 1;
}

export {};

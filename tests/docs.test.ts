import { expect, test } from "bun:test";

const read = (path: string) => Bun.file(`${import.meta.dir}/../${path}`).text();

test("every documented entry has a contract and an example from the checked reference module", async () => {
  const docs = await read("docs/api.md");
  const source = (await read("examples/reference.tsx")).replace(/\s+/g, " ");
  const sections = new Map<string, string>();
  for (const section of docs.split("\n### ").slice(1)) {
    const name = /^`([^`]+)`\n/.exec(section)?.[1];
    if (name) sections.set(name, section);
  }
  const names = new Set(["depthbook/react/styles.css"]);
  for (const file of [
    "index.ts",
    "types.ts",
    "binance.ts",
    "coinbase.ts",
    "kraken.ts",
    "bybit.ts",
    "okx.ts",
    "react.tsx",
    "format.ts",
    "testing.ts",
  ]) {
    const code = await read(`src/${file}`);
    for (const [, name] of code.matchAll(/^export (?:interface|class|type|function|const) (\w+)/gm))
      if (name) names.add(name);
  }
  for (const name of names) {
    const section = sections.get(name) ?? "";
    for (const field of ["Signature", "Parameters", "Returns", "Example"])
      expect(section, `${name}: ${field}`).toContain(`**${field}:**`);
    const sample = /\*\*Example:\*\* `([^`]+)`/.exec(section)?.[1];
    expect(sample, name).toBeDefined();
    expect(source, name).toContain(sample!);
  }
});

test("recipes copy the checked examples and runnable offline UI tests", async () => {
  const docs = await read("docs/recipes.md");
  for (const [, path] of docs.matchAll(/\[Checked source\]\(\.\.\/([\w./-]+)\)/g)) {
    expect(docs).toContain(`\n${(await read(path!)).trim()}\n`);
  }
  expect(docs.match(/\[Checked source\]/g)).toHaveLength(7);
  for (const name of ["README.md", "AGENTS.md", "llms.txt"])
    expect(await read(name)).toContain("docs/recipes.md");
  const readme = await read("README.md");
  expect(readme).toContain("## Compatibility");
  expect(readme).toContain("## Alternatives");
});

for (const example of ["top.ts", "ladder.tsx"]) {
  test(`quickstarts match the checked ${example} example`, async () => {
    const source = (await Bun.file(`${import.meta.dir}/../examples/${example}`).text()).trim();
    for (const name of ["README.md", "AGENTS.md"]) {
      const docs = await Bun.file(`${import.meta.dir}/../${name}`).text();
      expect(docs).toContain(`\n${source}\n`);
    }
  });
}

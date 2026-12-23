import { expect, test } from "bun:test";
import { snippet, type Choice } from "../site/snippet.js";
import { sources } from "../site/sources.js";
import { compile, patience } from "./compile.js";

test(
  "the code next to the book compiles and fits, whatever a visitor picks",
  async () => {
    const choices: Choice[] = [
      { symbol: "" },
      { symbol: "", grouping: "0.5", isStacked: true },
      { symbol: "", isSelecting: true },
      { symbol: "", isStacked: true, isSelecting: true },
    ];
    for (const { adapter, symbols } of sources) {
      for (const symbol of symbols)
        choices.push({ exchange: adapter.name, symbol, grouping: "100" });
      choices.push({ exchange: adapter.name, symbol: symbols[0]! });
    }
    const code = choices.map(snippet);
    expect(await compile(code)).toContain("No type errors");
    // Longer lines scroll sideways at the width that the page has on a laptop.
    for (const line of code.join("\n").split("\n")) expect(line.length, line).toBeLessThan(54);
  },
  patience,
);

test("a symbol that somebody types cannot end the string it is in", () => {
  expect(snippet({ exchange: "OKX", symbol: `"\\` })).toContain(String.raw`symbol: "\"\\" }`);
});

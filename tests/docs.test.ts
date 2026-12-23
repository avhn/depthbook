import { expect, test } from "bun:test";
import { dirname, join, relative } from "node:path";
import { examples, reference } from "../scripts/api.js";
import manifest from "../package.json";
import { compile, patience } from "./compile.js";

const root = join(import.meta.dir, "..");
const read = (path: string) => Bun.file(join(root, path)).text();
const guides = [...new Bun.Glob("docs/*.md").scanSync(root)];

test("the API reference matches the doc comments (run `bun run docs`)", async () => {
  expect(await read("docs/api.md")).toBe(await reference());
});

test(
  "every example in a doc comment compiles",
  async () => {
    expect(await compile([await examples()])).toContain("No type errors");
  },
  patience,
);

test(
  "every example for coding agents compiles",
  async () => {
    const blocks = [...(await read("llms.txt")).matchAll(/^```tsx?\n([^]*?)^```$/gm)];
    expect(blocks.length).toBeGreaterThan(4);
    expect(await compile(blocks.map(([, code]) => code!))).toContain("No type errors");
  },
  patience,
);

test("every recipe is a file that CI compiles", async () => {
  const recipes = await read("docs/recipes.md");
  const blocks = recipes.match(/^```tsx?$/gm) ?? [];
  const sources = [
    ...recipes.matchAll(
      /^\[([\w./-]+)\]\(https:\/\/github\.com\/avhn\/depthbook\/blob\/main\/\1\)\n\n```tsx?\n([^]*?)\n```$/gm,
    ),
  ];
  expect(sources).toHaveLength(blocks.length);
  for (const [, path, code] of sources) expect(code, path).toBe((await read(path!)).trim());
});

test("the quick starts in the README are the checked examples", async () => {
  const readme = await read("README.md");
  for (const example of ["top.ts", "follow.ts", "ladder.tsx", "book.ts"]) {
    expect(readme).toContain(`\n${(await read(`examples/${example}`)).trim()}\n`);
  }
});

test("the logo in the README has no box behind it", async () => {
  // GitHub paints one behind every picture from elsewhere that has both a width and a height.
  expect(await read("README.md")).not.toMatch(/<img[^>]* width=[^>]* height=/);
});

// GitHub's anchor for a heading.
function anchors(markdown: string) {
  const headings = markdown.replace(/^```[^]*?^```$/gm, "").matchAll(/^#+ (.+)$/gm);
  return [...headings].map(([, heading]) =>
    heading!
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replaceAll(" ", "-"),
  );
}

test("links work on GitHub and inside the npm package", async () => {
  const repository = "https://github.com/avhn/depthbook/";
  const packed = ["README.md", "LICENSE", ...manifest.files];
  for (const name of ["README.md", "llms.txt", ...guides, "AGENTS.md", "CONTRIBUTING.md"]) {
    const text = await read(name);
    const links = [...text.matchAll(/\]\(([^)\s]+)\)|(?:href|src)="([^"]+)"/g)];
    for (const [, inline, attribute] of links) {
      const [address = "", anchor] = (inline ?? attribute)!.split("#");
      if (address.startsWith("http") && !address.startsWith(`${repository}blob/main/`)) continue;
      const path = address.startsWith("http")
        ? address.slice(`${repository}blob/main/`.length)
        : relative(root, join(root, dirname(name), address)) || name;
      const target = address ? path : name;
      const where = `${name} links to ${inline ?? attribute}`;
      expect(await Bun.file(join(root, target)).exists(), where).toBe(true);
      const shipped = (file: string) =>
        packed.some((entry) => file === entry || file.startsWith(`${entry}/`));
      if (shipped(name) && !address.startsWith("http")) expect(shipped(target), where).toBe(true);
      if (anchor) expect(anchors(await read(target)), where).toContain(anchor);
    }
  }
});

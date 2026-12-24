// Write docs/api.md from the doc comments in src: `bun run docs`.
// tests/docs.test.ts fails when that file is out of date or an example does not compile.

const root = `${import.meta.dir}/..`;

const introduction = `# API reference

Everything you can import. This page is generated from the comments your editor shows, and every example is compiled. The [recipes](recipes.md) show how the parts work together.`;

const sections = [
  { path: "depthbook", files: ["connection.ts", "manual.ts", "read.ts", "steps.ts", "types.ts"] },
  { path: "depthbook/binance", files: ["binance.ts"] },
  { path: "depthbook/okx", files: ["okx.ts"] },
  { path: "depthbook/coinbase", files: ["coinbase.ts"] },
  { path: "depthbook/kraken", files: ["kraken.ts"] },
  { path: "depthbook/bybit", files: ["bybit.ts"] },
  {
    path: "depthbook/react",
    files: ["react.tsx", "ladder.tsx", "chart.tsx", "format.ts"],
    text: `The components work without a stylesheet. \`import "depthbook/react/styles.css"\` adds columns, depth bars and colors, which follow the \`color-scheme\` of the page. Set these variables on any element around the components, or in the \`style\` of a ladder or a chart:

- \`--db-bid\` and \`--db-ask\`: the color of each side
- \`--db-bar-opacity\`: strength of the depth bars
- \`--db-font-size\`: text size of the ladder and the chart
- \`--db-muted\` and \`--db-line\`: titles and the axis of the chart, and the lines next to them
- \`--db-focus\`: outline of what has keyboard focus

Green and red look alike to many color-blind people. Blue and orange do not. \`light-dark()\` needs Chrome 123, Firefox 120 or Safari 17.5:

\`\`\`css
:root {
  --db-bid: light-dark(#1d4fd8, #7aa7ff);
  --db-ask: light-dark(#b45309, #e0932f);
}
\`\`\``,
  },
  { path: "depthbook/testing", files: ["testing.ts"] },
];

// What the examples take for granted.
const context = `
declare const book: OrderBook;
declare const manual: ManualBook;
declare const view: OrderBookView;
declare const status: SyncStatus;
declare const row: LadderRow;
declare const getRowProps: LadderModel["getRowProps"];
declare const demo: DemoMarket;
declare const replay: Replay;
declare const message: string;
declare const socket: Socket;
declare const scheduler: Scheduler;
declare const setPrice: (price: string) => void;
`;

interface Entry {
  readonly name: string;
  readonly text: string;
  readonly code: string;
  readonly example: string;
}

// The formatter gives every declaration the same shape, which makes its end easy to find.
function declaration(code: string) {
  if (/^(?:interface|class)/.test(code)) {
    const comment = /^ *\/\/.*\n/gm;
    const body = / \{\n(?: {4}.*\n)+ {2}\}/g;
    return code
      .slice(0, code.indexOf("\n}\n") + 2)
      .replace(/^( +readonly [\w"-]+\?: .*) \| undefined;$/gm, "$1;")
      .replace(comment, "")
      .replace(body, ";");
  }
  if (code.startsWith("type")) return code.slice(0, code.search(/;\n(?! )/) + 1);
  if (code.startsWith("const")) {
    return code.replace(/^(const \w+) = defineAdapter(<[^(]+>)[^]*/, "$1: Adapter$2;");
  }
  // An object that is returned also begins with a brace, but after a colon.
  const signature = code.slice(0, code.search(/(?<=^\S.*)(?<!:)(?: \{|;)$/m));
  // The names inside of a parameter are up to the function.
  return `${signature
    .replace(/^async /, "")
    .replace(/\(\{[^}]*\}: /, "(props: ")
    .replace(/\{[^}]*\}: (\w+) = \{\}/, "reading?: $1")};`;
}

function entriesOf(source: string): Entry[] {
  const documented =
    /^\/\*\*((?:(?!\*\/)[^])*)\*\/\n(?:\/\/.*\n)*export (?=(?:interface|class|type|(?:async )?function|const) (\w+))/gm;
  const entries = [...source.matchAll(documented)].map((match) => {
    const comment = match[1]!.replace(/^ \* ?/gm, "").trim();
    const [text = "", example = ""] = comment.split("\n@example\n");
    return {
      name: match[2]!,
      // Comments are wrapped at 100 columns, Markdown is not.
      text: text.replace(/(?<=\S)\n(?!\n|- ) */g, " "),
      code: declaration(source.slice(match.index + match[0].length)),
      example,
    };
  });
  for (const [, name] of source.matchAll(
    /^export (?:interface|class|type|(?:async )?function|const) (\w+)/gm,
  )) {
    const entry = entries.find((candidate) => candidate.name === name);
    // Editors strike out a deprecated name, and nobody should find it here.
    if (!entry?.example && !/@internal$|@deprecated /.test(entry?.text ?? "")) {
      throw new Error(`${name} needs a doc comment with an @example`);
    }
  }
  return entries.filter(({ example }) => example);
}

// The sources declare types before the code that needs them. Readers look for the adapter or
// the function first.
function readingOrder(entries: readonly Entry[]) {
  const rank = ({ code }: Entry) => {
    if (code.startsWith("const")) return 0;
    return code.startsWith("function") ? 1 : 2;
  };
  const groups: Entry[][] = [[]];
  let previous = 2;
  for (const entry of entries) {
    if (rank(entry) === 2 && previous !== 2) groups.push([]);
    groups.at(-1)!.push(entry);
    previous = rank(entry);
  }
  return groups.flatMap((group) => group.sort((left, right) => rank(left) - rank(right)));
}

async function load() {
  return Promise.all(
    sections.map(async ({ path, files, text = "" }) => {
      const sources = files.map((file) => Bun.file(`${root}/src/${file}`).text());
      const entries = (await Promise.all(sources)).flatMap(entriesOf);
      return { path, text, entries: readingOrder(entries) };
    }),
  );
}

const namesOf = (entries: readonly Entry[]) => [...new Set(entries.map(({ name }) => name))];
const fence = (code: string) => `\`\`\`${/\/>|<\//.test(code) ? "tsx" : "ts"}\n${code}\n\`\`\``;

function format(text: string) {
  const command = [process.execPath, "fmt", "--no-script", "--stdin-filepath=docs/api.md"];
  const { success, stdout, stderr } = Bun.spawnSync(command, {
    cwd: root,
    stdin: Buffer.from(text),
  });
  if (!success) throw new Error(stderr.toString());
  return stdout.toString();
}

/** The text of docs/api.md. */
export async function reference() {
  const loaded = await load();
  const index = loaded.map(({ path, entries }) => {
    const links = namesOf(entries).map((name) => `[\`${name}\`](#${name.toLowerCase()})`);
    return `- \`${path}\`: ${links.join(", ")}`;
  });
  const body = loaded.flatMap(({ path, text, entries }) => [
    `## \`${path}\``,
    ...(text ? [text] : []),
    ...namesOf(entries).flatMap((name) => [
      `### \`${name}\``,
      ...entries
        .filter((entry) => entry.name === name)
        .flatMap((entry) => [entry.text, fence(entry.code), "Example:", fence(entry.example)]),
    ]),
  ]);
  return format([introduction, index.join("\n"), ...body].join("\n\n"));
}

/** Every example as one module, for the type checker. */
export async function examples() {
  const loaded = await load();
  const imports = loaded.map(({ path, entries }) => {
    const names = namesOf(entries).map((name) => {
      const { code } = entries.find((entry) => entry.name === name)!;
      return /^(?:interface|type)/.test(code) ? `type ${name}` : name;
    });
    return `import { ${names.join(", ")} } from "${path}";`;
  });
  const functions = loaded
    .flatMap(({ entries }) => entries)
    .map(({ name, example }, index) => {
      const start = /\bawait\b/.test(example) ? "async function" : "function";
      return `export ${start} use${name}${index}() {\n${example}\n}`;
    });
  return [
    `import { useEffect, useSyncExternalStore } from "react";`,
    ...imports,
    context,
    ...functions,
  ].join("\n");
}

if (import.meta.main) await Bun.write(`${root}/docs/api.md`, await reference());

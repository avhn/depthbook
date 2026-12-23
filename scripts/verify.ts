// Run what CI runs, except for Firefox and WebKit, side by side where the inputs allow it:
// `bun run verify`.
// Pass gate names to run a subset, for example `bun run verify typecheck test`.

interface Gate {
  readonly name: string;
  readonly command: readonly string[];
  readonly needs?: readonly string[];
}

const bun = process.execPath;
const script = (name: string) => [bun, "run", name];

const gates: readonly Gate[] = [
  { name: "typecheck", command: script("typecheck") },
  { name: "lint", command: script("lint") },
  { name: "format", command: script("format:check") },
  { name: "test", command: [bun, "test", "--coverage"] },
  { name: "build", command: script("build") },
  { name: "site", command: script("site:build") },
  { name: "publint", command: [bun, "x", "publint"], needs: ["build"] },
  {
    name: "types",
    command: [bun, "x", "@arethetypeswrong/cli", "--pack", "--profile", "esm-only"],
    needs: ["build"],
  },
  { name: "size", command: script("size"), needs: ["build"] },
  { name: "consumer", command: script("consumer"), needs: ["build"] },
  { name: "node", command: ["node", "--test", "tests/node.mjs"], needs: ["build"] },
  {
    name: "example",
    command: [bun, "build", "examples/index.html", "--outdir", "examples/dist", "--production"],
  },
];
// The browser check samples frame times, so it gets the machine to itself.
const browser: Gate = { name: "browser", command: script("site:test"), needs: ["site"] };

const known = [...gates, browser].map((gate) => gate.name);
const requested = Bun.argv.slice(2);
const unknown = requested.filter((name) => !known.includes(name));
if (unknown.length) {
  console.error(`Unknown gate: ${unknown.join(", ")}. Choose from ${known.join(", ")}.`);
  process.exit(2);
}

// A requested gate brings along whatever it needs.
function selected(gate: Gate): boolean {
  if (!requested.length || requested.includes(gate.name)) return true;
  return [...gates, browser].some((other) => other.needs?.includes(gate.name) && selected(other));
}

const results = new Map<string, Promise<boolean>>();
function run(gate: Gate): Promise<boolean> {
  const existing = results.get(gate.name);
  if (existing) return existing;
  const result = (async () => {
    const inputs = gates.filter((other) => gate.needs?.includes(other.name));
    if (!(await Promise.all(inputs.map(run))).every(Boolean)) {
      console.log(`skip  ${gate.name}: ${gate.needs?.join(", ")} failed`);
      return false;
    }
    const started = performance.now();
    const child = Bun.spawn([...gate.command], { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`${code === 0 ? "ok   " : "FAIL "} ${gate.name} (${seconds} s)`);
    if (code !== 0) console.log(`${stdout}${stderr}`.trimEnd());
    return code === 0;
  })();
  results.set(gate.name, result);
  return result;
}

const passed = await Promise.all(gates.filter(selected).map(run));
if (selected(browser)) passed.push(await run(browser));
if (!passed.every(Boolean)) process.exit(1);

export {};

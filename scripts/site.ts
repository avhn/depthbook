// Build the website into `site/dist`: the demo, and a page for every document. The documents are the
// Markdown files of the repository. Fails if one of their links leads nowhere.
import { existsSync } from "node:fs";
import { cp, rm } from "node:fs/promises";
import { join, normalize, posix } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "site/dist");
const home = "https://avhn.github.io/depthbook/";
const github = "https://github.com/avhn/depthbook/";

interface Page {
  readonly name: string;
  readonly source: string;
  readonly description: string;
}
const pages: Readonly<Record<string, Page>> = {
  "guide.html": {
    name: "Guide",
    source: "README.md",
    description: "Install depthbook, read an order book, follow one, and show it with React.",
  },
  "api.html": {
    name: "API reference",
    source: "docs/api.md",
    description: "Every function, component, hook and type of depthbook, with an example each.",
  },
  "recipes.html": {
    name: "Recipes",
    source: "docs/recipes.md",
    description:
      "Complete examples for depthbook: your own exchange, tests, selecting a price, grouping, servers and more.",
  },
  "architecture.html": {
    name: "Architecture",
    source: "docs/architecture.md",
    description:
      "How depthbook finds a missing update on each exchange, and what it does until the book is complete again.",
  },
  "benchmarks.html": {
    name: "What a book costs",
    source: "docs/benchmarks.md",
    description: "Processor time and memory of an order book on each of the five exchanges.",
  },
  "usage-policy.html": {
    name: "Usage policy",
    source: "docs/usage-policy.md",
    description: "Versions, supported runtimes and the terms of the exchanges.",
  },
  "changelog.html": {
    name: "Changelog",
    source: "CHANGELOG.md",
    description: "What is new in each version of depthbook, and what to change for it.",
  },
};
const files = Object.keys(pages);
const problems: string[] = [];

/** Pictures come from the repository, as they do on npm. */
function checkImage(address: string, from: string) {
  const path = address.replace("https://raw.githubusercontent.com/avhn/depthbook/main/", "");
  const isElsewhere = path === address && address.startsWith("https:");
  if (!isElsewhere && (path === address || !existsSync(join(root, path)))) {
    problems.push(`${from}: no picture at ${address}`);
  }
}

/** The address on this site, or on GitHub for everything that has no page here. */
function resolveLink(href: string, from: string) {
  if (href.startsWith(home)) {
    const [file = "", anchor] = href.slice(home.length).split("#");
    if (file && !files.includes(file)) problems.push(`${from}: ${href} does not exist`);
    return `${file || "./"}${anchor ? `#${anchor}` : ""}`;
  }
  const path = /^https:\/\/github\.com\/avhn\/depthbook\/(?:blob|tree)\/main\/(.+)$/.exec(
    href,
  )?.[1];
  if (!path && /^[a-z]+:/.test(href)) return href;
  if (href.startsWith("#")) return href;
  const [target = "", anchor] = (path ?? posix.join(posix.dirname(from), href)).split("#");
  if (!existsSync(join(root, normalize(target)))) problems.push(`${from}: ${href} does not exist`);
  const file = files.find((name) => pages[name]!.source === target);
  return `${file ?? `${github}blob/main/${target}`}${anchor ? `#${anchor}` : ""}`;
}

/** A type is easier to read when the comments between its properties step back. They wrap where the
 * screen ends and not where they do in the source. */
const markComments = (html: string) =>
  html.replace(/<pre><code class="language-tsx?">.*?<\/pre>/gs, (code) =>
    code.replace(/\/\*\*.*?\*\/|(?<=^|\s)\/\/ .*?$/gms, (comment) => {
      const line = comment.replace(/\n\s*\*(?!\/) ?/g, " ");
      return `<span class="comment">${line}</span>`;
    }),
  );

async function readPage(file: string) {
  const { name, source } = pages[file]!;
  let text = await Bun.file(join(root, source)).text();
  // The logo and the badges are for GitHub and npm.
  if (source === "README.md") {
    text = `# ${name}\n\n${text.replace(/^<h1[^]*?<\/h1>\s*(<p align="center">[^]*?<\/p>\s*)+/, "")}`;
  }

  const ids = new Set<string>();
  const links: string[] = [];
  const html = new HTMLRewriter()
    .on("[id]", { element: (element) => void ids.add(element.getAttribute("id")!) })
    .on("a[href]", {
      element(element) {
        const href = resolveLink(element.getAttribute("href")!, source);
        links.push(href);
        element.setAttribute("href", href);
      },
    })
    .on("img", { element: (element) => checkImage(element.getAttribute("src")!, source) })
    .on("source", { element: (element) => checkImage(element.getAttribute("srcset")!, source) })
    .on("table", {
      element(element) {
        element.before(`<div class="table">`, { html: true });
        element.after("</div>", { html: true });
      },
    })
    .transform(markComments(Bun.markdown.html(text, { headings: true, autolinks: true })));
  return { html, ids, links };
}

function renderMain(file: string, html: string) {
  const list = files.map((name) => {
    const current = name === file ? ` aria-current="page"` : "";
    return `<li><a href="${name}"${current}>${pages[name]!.name}</a></li>`;
  });
  // Each heading is a link to itself.
  const contents = [...html.matchAll(/<h2 [^>]+>(.*?)<\/h2>/g)]
    .map(([, link]) => `<li>${link}</li>`)
    .join("");
  // On a phone, the contents are folded up above the text.
  return `<div class="docs">
<aside>
<nav aria-label="Documentation"><ul>${list.join("")}</ul></nav>
<nav class="contents" aria-label="On this page"><ul>${contents}</ul></nav>
<details><summary>On this page</summary><ul>${contents}</ul></details>
</aside>
<article>${html}</article>
</div>`;
}

/** The demo page with another text in it, so that both have the same header and styles. */
function renderPage(template: string, file: string, html: string) {
  const { name, description } = pages[file]!;
  const title = `${name} | depthbook`;
  const set = (attribute: string, value: string) => ({
    element: (element: HTMLRewriterTypes.Element) => void element.setAttribute(attribute, value),
  });
  return new HTMLRewriter()
    .on("title", { element: (element) => void element.setInnerContent(title) })
    .on("meta[name=description], meta[property='og:description']", set("content", description))
    .on("meta[property='og:title']", set("content", title))
    .on("meta[property='og:url']", set("content", home + file))
    .on("link[rel=canonical]", set("href", home + file))
    .on(`header a[href$="${file}"]`, set("aria-current", "page"))
    .on("script", { element: (element) => void element.remove() })
    .on("main", {
      element: (element) => void element.setInnerContent(renderMain(file, html), { html: true }),
    })
    .transform(template);
}

await rm(dist, { recursive: true, force: true });
const build = await Bun.build({
  entrypoints: [join(root, "site/index.html")],
  outdir: dist,
  publicPath: "/depthbook/",
  minify: true,
  define: { "process.env.NODE_ENV": `"production"` },
});
if (!build.success) throw new AggregateError(build.logs, "The demo does not build");

const contents = new Map(
  await Promise.all(files.map(async (f) => [f, await readPage(f)] as const)),
);
const template = await Bun.file(join(dist, "index.html")).text();
for (const [file, content] of contents) {
  for (const link of content.links) {
    const [target, anchor] = link.split("#");
    const ids = contents.get(target || file)?.ids;
    if (anchor && ids && !ids.has(anchor)) problems.push(`${pages[file]!.source}: no ${link}`);
  }
  await Bun.write(join(dist, file), renderPage(template, file, content.html));
}
if (problems.length) throw new Error(`Broken links:\n${problems.join("\n")}`);

const addresses = [home, ...files.map((file) => home + file)];
const urls = addresses.map((address) => `<url><loc>${address}</loc></url>`).join("");
await Bun.write(
  join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>
`,
);
for (const file of ["site/og.png", "site/robots.txt", "llms.txt"]) {
  await cp(join(root, file), join(dist, posix.basename(file)));
}
console.log(`Built the demo and ${files.length} pages`);

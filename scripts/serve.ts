/** Serve the built demo at the prefix it has on GitHub Pages, and nothing else of the project. */
export function serveSite() {
  const site = `${import.meta.dir}/../site/dist`;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      const match = /^\/depthbook\/([\w.-]+\.(?:js|css|html|svg|xml|txt))?$/.exec(path);
      return match
        ? new Response(Bun.file(`${site}/${match[1] ?? "index.html"}`))
        : new Response("Not found", { status: 404 });
    },
  });
  return { url: `${server.url}depthbook/`, stop: () => server.stop(true) };
}

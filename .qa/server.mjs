import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const backend = require("../dist/backend.cjs");
const here = dirname(fileURLToPath(import.meta.url));
const handlers = new Map();
await backend.activate({
  dataDirectory: join(here, "data"),
  signal: new AbortController().signal,
  handle(name, handler) { handlers.set(name, handler); },
  cleanup() {},
});
const search = handlers.get("models.search");
const port = Number(process.env.PORT || 3099);

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://127.0.0.1:${port}`);
  if (url.pathname === "/api/search") {
    const query = url.searchParams.get("q") || "";
    const cursor = url.searchParams.get("cursor") || undefined;
    try {
      const data = await search({ query, cursor, downloadable: url.searchParams.get("downloadable") === "1", animated: url.searchParams.get("animated") === "1" });
      response.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
      response.end(JSON.stringify(data));
    } catch (error) {
      response.writeHead(502, { "content-type": "application/json", "access-control-allow-origin": "*" });
      response.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  try {
    const body = await readFile(join(here, file));
    response.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404); response.end("not found");
  }
});
server.listen(port, "127.0.0.1", () => console.log(`harness http://127.0.0.1:${port}`));

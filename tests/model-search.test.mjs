import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const backend = require("../src/backend.cjs");

function fixtureResponse() {
  return new Response(JSON.stringify({
    next: "https://api.sketchfab.com/v3/search?cursor=24&q=sponge+bob&type=models",
    results: [
      {
        uid: "abc123",
        name: "Sponge Model",
        viewerUrl: "https://sketchfab.com/3d-models/sponge-abc123",
        isDownloadable: true,
        animationCount: 2,
        faceCount: 1200,
        license: { label: "CC Attribution" },
        user: { displayName: "Artist" },
        thumbnails: {
          images: [
            { url: "https://media.example/100.jpeg", width: 100, height: 100 },
            { url: "https://media.example/640.jpeg", width: 640, height: 360 },
          ],
        },
      },
      // A result without a model page must be dropped, not rendered broken.
      { uid: "bad", name: "No page", viewerUrl: null },
    ],
  }), { status: 200, headers: { "content-type": "application/json" } });
}

test("models.search queries Sketchfab live and normalizes the page", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "teto-search-"));
  const handlers = new Map();
  const controller = new AbortController();
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url, options) => {
    requested.push({ url: new URL(url), options });
    return fixtureResponse();
  };

  try {
    await backend.activate({
      dataDirectory: dataDir,
      signal: controller.signal,
      handle(name, handler) { handlers.set(name, handler); },
      cleanup() {},
    });
    assert.ok(handlers.has("models.search"));

    const result = await handlers.get("models.search")({ query: "  sponge   bob " });
    assert.equal(requested.length, 1);
    assert.equal(requested[0].url.searchParams.get("q"), "sponge bob");
    assert.equal(requested[0].url.searchParams.get("type"), "models");
    assert.match(requested[0].options.headers["user-agent"], /TetoStudyBuddy/);

    assert.equal(result.results.length, 1, "a result without a page is dropped");
    const [model] = result.results;
    assert.equal(model.id, "sketchfab:abc123");
    assert.equal(model.source, "Sketchfab");
    assert.equal(model.name, "Sponge Model");
    assert.equal(model.author, "Artist");
    assert.equal(model.license, "CC Attribution");
    assert.equal(model.page, "https://sketchfab.com/3d-models/sponge-abc123");
    assert.equal(model.preview, "https://media.example/640.jpeg");
    assert.equal(model.downloadable, true);
    assert.equal(model.animated, true);
    assert.equal(model.faces, 1200);
    assert.equal(result.next, "24");
    assert.equal(result.cached, false);

    // Identical searches are served from the short-lived cache.
    const cached = await handlers.get("models.search")({ query: "sponge bob" });
    assert.equal(cached.cached, true);
    assert.equal(requested.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("models.search loads popular models for an empty query", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "teto-search-"));
  const handlers = new Map();
  const controller = new AbortController();
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url) => {
    requested.push(new URL(url));
    return fixtureResponse();
  };

  try {
    await backend.activate({
      dataDirectory: dataDir,
      signal: controller.signal,
      handle(name, handler) { handlers.set(name, handler); },
      cleanup() {},
    });
    const result = await handlers.get("models.search")({});
    assert.equal(requested[0].pathname, "/v3/models");
    assert.equal(requested[0].searchParams.get("sort_by"), "-likeCount");
    assert.equal(result.query, "");
    assert.equal(result.results.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("models.search reports unreachable Sketchfab clearly", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "teto-search-"));
  const handlers = new Map();
  const controller = new AbortController();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };

  try {
    await backend.activate({
      dataDirectory: dataDir,
      signal: controller.signal,
      handle(name, handler) { handlers.set(name, handler); },
      cleanup() {},
    });
    await assert.rejects(
      handlers.get("models.search")({ query: "dragon" }),
      /Could not reach Sketchfab/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    await rm(dataDir, { recursive: true, force: true });
  }
});

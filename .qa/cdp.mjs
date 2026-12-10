import { writeFile } from "node:fs/promises";

const targets = await (await fetch("http://127.0.0.1:9240/json/list")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
};
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
const send = (method, params = {}) => new Promise((resolve) => {
  const callId = ++id; pending.set(callId, resolve);
  ws.send(JSON.stringify({ id: callId, method, params }));
});
const evaluate = async (expression) => {
  const reply = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return reply.result?.result?.value;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const shot = async (file) => {
  const reply = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  await writeFile(file, Buffer.from(reply.result.data, "base64"));
};

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 780, height: 437, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:3099/" });
await wait(3500);

const summary = () => evaluate(`(() => {
  const root = document.querySelector('.teto-models');
  if (!root) return { error: 'no selector' };
  const cards = [...root.querySelectorAll('.teto-models__card')].map((card) => ({
    name: card.querySelector('strong')?.textContent || '',
    meta: card.querySelector('em')?.textContent || '',
    image: card.querySelector('img')?.src || null,
    loaded: card.querySelector('img') ? card.querySelector('img').complete && card.querySelector('img').naturalWidth > 0 : false,
  }));
  return {
    title: root.querySelector('[data-role="results-title"]')?.textContent,
    count: root.querySelector('[data-role="count"]')?.textContent,
    status: root.querySelector('[data-role="status"]')?.textContent,
    pagerHidden: root.querySelector('[data-role="pager"]')?.hidden,
    page: root.querySelector('[data-role="page"]')?.textContent,
    cards,
    overflow: document.documentElement.scrollHeight > window.innerHeight,
  };
})()`);

console.log("popular:", JSON.stringify(await summary(), null, 1).slice(0, 1200));
await shot("/home/kiko/Documents/deepseek-harness/default-workspace/teto-live-1-popular.png");

await evaluate(`(() => {
  const input = document.querySelector('.teto-models__search');
  input.value = 'spongebob';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input.value;
})()`);
await wait(3000);
console.log("spongebob:", JSON.stringify(await summary(), null, 1).slice(0, 1600));
await shot("/home/kiko/Documents/deepseek-harness/default-workspace/teto-live-2-spongebob.png");

// Next page through the live search.
await evaluate(`document.querySelector('.teto-models__pager [data-page="next"]').click()`);
await wait(2500);
console.log("page2:", JSON.stringify(await summary(), null, 1).slice(0, 900));
await shot("/home/kiko/Documents/deepseek-harness/default-workspace/teto-live-3-page2.png");

ws.close();
process.exit(0);

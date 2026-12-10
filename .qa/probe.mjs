const targets = await (await fetch("http://127.0.0.1:9240/json/list")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map(); const logs = [];
ws.onmessage = (event) => {
  const m = JSON.parse(event.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled") logs.push(["console", m.params.type, m.params.args.map((a) => a.value || a.description).join(" ")]);
  if (m.method === "Runtime.exceptionThrown") logs.push(["exception", m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text]);
  if (m.method === "Log.entryAdded") logs.push(["log", m.params.entry.level, m.params.entry.text]);
};
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
await send("Page.navigate", { url: "http://127.0.0.1:3099/" });
await new Promise((r) => setTimeout(r, 2500));
const out = await send("Runtime.evaluate", { expression: "({html: document.body.innerHTML.slice(0,200), ready: document.readyState, scripts: [...document.scripts].map(s=>s.src)})", returnByValue: true });
console.log(JSON.stringify(out.result.result.value, null, 1));
console.log(logs);
ws.close(); process.exit(0);

import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const WORKER_DIR = path.resolve(here, "..");
const HOST = "127.0.0.1";
const PORT = 8787;
// Deliberately synthetic local-only credentials; never read production secrets.
const API_KEY = 'local-ci-mcp-key';
const METRICS_KEY = 'local-ci-metrics-key';
const BASE = `http://${HOST}:${PORT}`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startWrangler() {
  if (process.platform === "win32") {
    return spawn(
      process.env.ComSpec ?? "cmd.exe",
      ["/d", "/s", "/c", `npm run dev -- --port ${PORT} --var API_KEY:${API_KEY} --var METRICS_API_KEY:${METRICS_KEY}`],
      {
        cwd: WORKER_DIR,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  }
  return spawn("npm", ["run", "dev", "--", "--port", String(PORT), "--var", `API_KEY:${API_KEY}`, "--var", `METRICS_API_KEY:${METRICS_KEY}`], {
    cwd: WORKER_DIR,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
}

function request({ method = "GET", hostHeader, origin, body, authorization = `Bearer ${API_KEY}`, route = "/mcp" }) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (authorization) headers.Authorization = authorization;
    if (hostHeader) headers.Host = hostHeader;
    if (origin) headers.Origin = origin;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      headers.Accept = "application/json, text/event-stream";
      headers["Content-Length"] = Buffer.byteLength(body);
    }
    if (method === "OPTIONS") {
      headers["Access-Control-Request-Method"] = "POST";
      headers["Access-Control-Request-Headers"] = "content-type,mcp-session-id";
    }

    const req = http.request(
      { hostname: HOST, port: PORT, path: route, method, headers },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => { text += chunk; });
        res.on("end", () => resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          text,
        }));
      },
    );
    req.setTimeout(15000, () => req.destroy(new Error("HTTP security request timeout")));
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function waitForHealth() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.status === 200) return;
    } catch {}
    await sleep(1000);
  }
  throw new Error("Wrangler nao ficou pronto em 60 s");
}

async function stopTree(child) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    await new Promise((resolve) => {
      const killer = spawn(
        process.env.ComSpec ?? "cmd.exe",
        ["/d", "/s", "/c", `taskkill /PID ${child.pid} /T /F >NUL 2>&1`],
        { windowsHide: true, stdio: "ignore" },
      );
      killer.on("exit", resolve);
      killer.on("error", resolve);
    });
    return;
  }

  try { process.kill(-child.pid, "SIGTERM"); } catch {}
  await sleep(300);
  try {
    process.kill(-child.pid, 0);
    process.kill(-child.pid, "SIGKILL");
  } catch {}
}

const initialize = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "deploy-security-client", version: "0.0.0" },
  },
});

const child = startWrangler();
let stdout = "";
let stderr = "";
child.stdout?.on("data", (chunk) => { stdout += chunk.toString(); });
child.stderr?.on("data", (chunk) => { stderr += chunk.toString(); });

try {
  await waitForHealth();
  console.log("HEALTH OK");

  const local = await request({
    method: "POST",
    hostHeader: "127.0.0.1:8787",
    body: initialize,
  });
  if (local.status !== 200) {
    throw new Error(`Host local esperado 200; recebido ${local.status}: ${local.text}`);
  }
  console.log("LOCAL HOST OK");

  // O createMcpHandler aplica proteção adicional contra DNS rebinding:
  // um Origin arbitrário é recusado mesmo quando o cabeçalho CORS está em "*".
  const evilOrigin = await request({
    method: "POST",
    hostHeader: "127.0.0.1:8787",
    origin: "https://attacker.example",
    body: initialize,
  });
  if (evilOrigin.status !== 403) {
    throw new Error(`Origin arbitraria deveria ser rejeitada; recebido ${evilOrigin.status}`);
  }
  console.log(`EVIL ORIGIN REJECTED ${evilOrigin.status}`);

  // wrangler dev normaliza o Host para o endereço local antes de entregar o
  // Request ao Worker. A allowlist de hostname é portanto coberta por teste
  // unitário sobre request.url; este E2E mantém apenas os casos que atravessam
  // o runtime local sem normalização (Origin e preflight).
  const preflight = await request({
    method: "OPTIONS",
    hostHeader: "127.0.0.1:8787",
    origin: "https://attacker.example",
  });
  if (preflight.status !== 403) {
    throw new Error(`Preflight de Origin arbitraria deveria ser rejeitado; recebido ${preflight.status}`);
  }
  console.log(`EVIL ORIGIN PREFLIGHT REJECTED ${preflight.status}`);

  console.log("WORKER HOST/CORS SECURITY GATE OK");

  // Auth runs before the token bucket. Exact status and challenge are required.
  for (const [authorization, expected] of [[null, 401], ["Basic invalid", 401], ["Bearer wrong-local-key", 403]]) {
    const denied = await request({ method: "POST", body: initialize, authorization });
    if (denied.status !== expected ||
        (expected === 401 && denied.headers["www-authenticate"] !== "Bearer")) {
      throw new Error(`MCP auth expected ${expected}; got ${denied.status}`);
    }
  }
  const authorized = await request({ method: "POST", body: initialize });
  if (authorized.status !== 200 || !authorized.text.includes("censosenso-mcp")) {
    throw new Error("Valid synthetic Bearer did not initialize MCP");
  }
  console.log("HTTP BEARER AUTH GATE OK (401/403/200)");

  for (const [authorization, expected] of [[null, 401], [`Bearer ${API_KEY}`, 403], [`Bearer ${METRICS_KEY}`, 200]]) {
    const metrics = await request({ route: "/metrics", authorization });
    if (metrics.status !== expected) throw new Error(`Metrics auth expected ${expected}; got ${metrics.status}`);
  }
  console.log("HTTP DEDICATED METRICS AUTH GATE OK");

  // Local-only bounded burst; no external API or production traffic.
  // Do not assume exact burst count in a real-clock isolate.
  await sleep(4500);
  const burst = await Promise.all(Array.from({ length: 32 }, () =>
    request({ method: "POST", body: initialize })));
  const limited = burst.filter(r => r.status === 429);
  const ok = burst.filter(r => r.status === 200);
  if (!limited.length || !ok.length || limited.length + ok.length !== burst.length) {
    throw new Error("Unexpected local burst statuses: " + JSON.stringify(burst.map(r => r.status)));
  }
  for (const r of limited) {
    if (!/^[1-9][0-9]*$/.test(String(r.headers["retry-after"] ?? ""))) {
      throw new Error("HTTP 429 missing positive integer Retry-After");
    }
  }
  const delay = Math.max(...limited.map(r => Number(r.headers["retry-after"])));
  if (delay > 10) throw new Error("Unexpected Retry-After: " + delay);
  await sleep(delay * 1000 + 250);
  const recovered = await request({ method: "POST", body: initialize });
  if (recovered.status !== 200) throw new Error("Rate limit recovery failed: " + recovered.status);
  console.log(JSON.stringify({ event: "local_rate_limit", total: burst.length, accepted: ok.length, limited: limited.length, retry_after_s: delay, recovered: true }));
  console.log("HTTP RATE LIMIT GATE OK");
} finally {
  await stopTree(child);
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
}

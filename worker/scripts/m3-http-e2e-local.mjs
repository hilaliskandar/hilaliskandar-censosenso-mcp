import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const WORKER_DIR = path.resolve(here, "..");
const HOST = "127.0.0.1";
const PORT = 8787;
const BASE = `http://${HOST}:${PORT}`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startWrangler() {
  if (process.platform === "win32") {
    return spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `npm run dev -- --port ${PORT}`], {
      cwd: WORKER_DIR,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
  }
  return spawn("npm", ["run", "dev", "--", "--port", String(PORT)], {
    cwd: WORKER_DIR,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
}

async function waitForHealth() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
      if (response.status === 200) return;
    } catch {}
    await sleep(1000);
  }
  throw new Error("Wrangler nao ficou pronto em 60 s");
}

async function postRpc(body, session) {
  const headers = {
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
  };
  if (session) headers["mcp-session-id"] = session;
  return fetch(`${BASE}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
}

const child = startWrangler();
let stdout = "";
let stderr = "";
child.stdout?.on("data", (chunk) => { stdout += chunk.toString(); });
child.stderr?.on("data", (chunk) => { stderr += chunk.toString(); });

try {
  await waitForHealth();
  console.log("HEALTH OK");

  const initResponse = await postRpc({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "deploy-gate-client", version: "0.0.0" },
    },
  });

  if (initResponse.status !== 200) {
    throw new Error(`initialize retornou HTTP ${initResponse.status}: ${await initResponse.text()}`);
  }
  const initText = await initResponse.text();
  if (!initText.includes("censosenso-mcp")) throw new Error("initialize nao anunciou censosenso-mcp");
  const initPayload = JSON.parse(initText.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).at(-1) || initText);
  if (initPayload?.result?.protocolVersion !== "2025-11-25") {
    throw new Error(`initialize: versao de protocolo inesperada ${initPayload?.result?.protocolVersion}`);
  }
  if (!initPayload.result?.serverInfo?.name || !initPayload.result?.capabilities) {
    throw new Error("initialize: serverInfo/capabilities ausentes");
  }
  const session = initResponse.headers.get("mcp-session-id");
  if (!session) throw new Error("initialize nao retornou mcp-session-id");
  console.log("INITIALIZE OK");

  const initialized = await postRpc({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
  if (![200, 202].includes(initialized.status)) {
    throw new Error(`notifications/initialized retornou HTTP ${initialized.status}`);
  }
  console.log("INITIALIZED NOTIFICATION OK");

  const listResponse = await postRpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, session);
  if (listResponse.status !== 200) throw new Error(`tools/list retornou HTTP ${listResponse.status}`);
  const listText = await listResponse.text();
  for (const tool of ["ibge_cidades", "ibge_sidra", "ibge_geocodigo"]) {
    if (!listText.includes(tool)) throw new Error(`tools/list nao contem ${tool}`);
  }

  console.log("TOOLS/LIST OK");

  // Verificacao explicita da superficie de recursos, modelos e prompts MCP.
  // As respostas Streamable HTTP podem ser JSON simples ou eventos SSE.
  function readRpcPayload(text) {
    const chunks = text.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim());
    return JSON.parse(chunks.length ? chunks[chunks.length - 1] : text);
  }
  for (const [method, key, expected] of [
    ["tools/list", "tools", 24],
    ["resources/list", "resources", 5],
    ["prompts/list", "prompts", 2],
  ]) {
    const response = await postRpc({ jsonrpc: "2.0", id: 40 + expected, method, params: {} }, session);
    if (response.status !== 200) throw new Error(`${method} retornou HTTP ${response.status}`);
    const payload = readRpcPayload(await response.text());
    if (!Array.isArray(payload.result?.[key]) || payload.result[key].length !== expected) {
      throw new Error(`${method}: esperado ${expected} entradas, recebido ${payload.result?.[key]?.length}`);
    }
    if (payload.result.nextCursor !== undefined) throw new Error(`${method}: nextCursor inesperado`);
    console.log(`${method.toUpperCase()} OK (${expected})`);
  }

  // Nenhuma lista e paginada, portanto o cursor arbitrario deve ser recusado
  // com JSON-RPC -32602 pela borda HTTP antes de chegar ao SDK.
  for (const method of ["tools/list", "resources/list", "resources/templates/list", "prompts/list"]) {
    const response = await postRpc({
      jsonrpc: "2.0", id: 90, method, params: { cursor: "cursor-inexistente" },
    }, session);
    const payload = readRpcPayload(await response.text());
    if (payload.error?.code !== -32602) {
      throw new Error(`${method}: cursor invalido deveria retornar -32602`);
    }
  }
  console.log("CURSORES INVALIDOS OK (-32602)");

  // Conferir o conteudo real dos catalogos MCP, nao apenas sua listagem.
  for (const [name, count] of [["ufs", 27], ["regioes", 5], ["biomas", 6], ["niveis-territoriais", null], ["tabelas-sidra", null]]) {
    const uri = `ibge://catalogos/${name}`;
    const response = await postRpc({
      jsonrpc: "2.0", id: 110, method: "resources/read", params: { uri },
    }, session);
    if (response.status !== 200) throw new Error(`resources/read ${name}: HTTP ${response.status}`);
    const result = readRpcPayload(await response.text()).result;
    const content = result?.contents?.[0];
    if (content?.uri !== uri || content?.mimeType !== "application/json") {
      throw new Error(`resources/read ${name}: metadados invalidos`);
    }
    const catalog = JSON.parse(content.text);
    if (!Array.isArray(catalog) || catalog.length === 0 || (count !== null && catalog.length !== count)) {
      throw new Error(`resources/read ${name}: esperado ${count} itens`);
    }
  }
  console.log("RESOURCES/READ OK (cinco catalogos)");

  // Testar expansao de prompts: nomes e argumentos conferidos contra registro.
  for (const [name, args, needle] of [
    ["comparar-municipios", { localidades: "3509502,3550308", indicador: "populacao_censo" }, "ibge_comparar"],
    ["perfil-demografico", { localidade: "Campinas" }, "ibge_censo"],
  ]) {
    const response = await postRpc({
      jsonrpc: "2.0", id: 120, method: "prompts/get", params: { name, arguments: args },
    }, session);
    if (response.status !== 200) throw new Error(`prompts/get ${name}: HTTP ${response.status}`);
    const result = readRpcPayload(await response.text()).result;
    if (result?.messages?.[0]?.role !== "user" ||
        !result.messages[0].content?.text?.includes(needle)) {
      throw new Error(`prompts/get ${name}: mensagem ausente ou incorreta`);
    }
  }
  console.log("PROMPTS/GET OK (comparar e perfil)");

  // Consultas invalidas nao podem ser respondidas como recursos ou prompts validos.
  for (const [method, params] of [
    ["resources/read", { uri: "ibge://catalogos/inexistente" }],
    ["prompts/get", { name: "prompt-inexistente", arguments: {} }],
    ["tools/call", { name: "ferramenta-inexistente", arguments: {} }],
  ]) {
    const response = await postRpc({ jsonrpc: "2.0", id: 130, method, params }, session);
    const payload = readRpcPayload(await response.text());
    if (!payload.error && !payload.result?.isError) {
      throw new Error(`${method}: nome ou URI inexistente deveria produzir erro MCP`);
    }
  }
  console.log("ERROS MCP OK (recurso, prompt e tool inexistentes)");

  // Repor tokens apos leitura dos cinco catalogos e chamadas anteriores.
  await sleep(5000);

  // O SDK deve rejeitar argumentos de tipos incompatíveis e preservar o
  // contrato de resposta estruturada para uma chamada válida sem rede externa.
  const invalido = await postRpc({
    jsonrpc: "2.0", id: 140, method: "tools/call",
    params: { name: "ibge_estados", arguments: { regiao: 12345 } },
  }, session);
  const invalidPayload = readRpcPayload(await invalido.text());
  if (!invalidPayload.error && !invalidPayload.result?.isError) {
    throw new Error("tools/call: argumento com tipo incorreto nao foi recusado");
  }
  // Contrato deterministico: recorte oficial versionado, sem consulta externa.
  // Manter a integracao de Localidades como prova independente e opt-in.
  function assertToolContract(payload, label) {
    const result = payload.result;
    if (payload.error || result?.isError || !result) {
      throw new Error(label + ": erro MCP/tool: " + JSON.stringify(payload.error ?? result?.content ?? null).slice(0, 1500));
    }
    if (!result.structuredContent?.provenance?.source_url) {
      throw new Error(label + ": provenance.source_url ausente");
    }
    if (!Array.isArray(result.structuredContent?.attribution) || !result.structuredContent.attribution.length) {
      throw new Error(label + ": attribution ausente ou vazia");
    }
    if (!result.content?.some((item) => item.type === "text" && item.text?.length)) {
      throw new Error(label + ": content textual ausente");
    }
    return result.structuredContent;
  }
  const valido = await postRpc({
    jsonrpc: "2.0", id: 141, method: "tools/call",
    params: { name: "ibge_malhas_tema", arguments: { tema: "biomas", limite: 10 } },
  }, session);
  if (valido.status !== 200) throw new Error(`tools/call biomas: HTTP ${valido.status}`);
  const biomas = assertToolContract(readRpcPayload(await valido.text()), "tools/call biomas");
  if (biomas.tema !== "biomas" || biomas.feicoes !== 6 ||
      !Array.isArray(biomas.registros) || biomas.registros.length !== 6 ||
      biomas.fonte_dados !== biomas.provenance.source_url || !biomas.versao) {
    throw new Error("tools/call biomas: snapshot ou linhagem inconsistente");
  }
  console.log("TOOLS/CALL OK (validacao de entrada, snapshot e proveniencia)");

  if (process.env.INTEGRATION_TESTS === "1" || process.env.INTEGRATION_TESTS === "true") {
    const live = await postRpc({
      jsonrpc: "2.0", id: 142, method: "tools/call",
      params: { name: "ibge_estados", arguments: { regiao: "SE" } },
    }, session);
    if (live.status !== 200) throw new Error(`tools/call estados (live): HTTP ${live.status}`);
    const estados = assertToolContract(readRpcPayload(await live.text()), "tools/call estados (live)");
    const siglas = estados.estados?.map((item) => item.sigla).sort().join(",");
    if (estados.total !== 4 || siglas !== "ES,MG,RJ,SP") {
      throw new Error("tools/call estados (live): composição do Sudeste incorreta");
    }
    console.log("LIVE IBGE LOCALIDADES: PASS");
  } else {
    console.log("LIVE IBGE LOCALIDADES: NOT RUN (INTEGRATION_TESTS=1; smoke remoto independente)");
  }

  // Métodos JSON-RPC desconhecidos devem produzir falha de método, não sucesso.
  // Um descanso anterior evita falsos positivos por HTTP 429.
  await sleep(5000);
  const desconhecido = await postRpc({
    jsonrpc: "2.0", id: 155, method: "censosenso/metodo-inexistente", params: {},
  }, session);
  const desconhecidoPayload = readRpcPayload(await desconhecido.text());
  if (desconhecidoPayload.error?.code !== -32601) {
    throw new Error("Metodo JSON-RPC desconhecido deveria retornar -32601");
  }
  console.log("METODO JSON-RPC INEXISTENTE OK (-32601)");

  // Isolar o transporte HTTP de corpos malformados: usar fetch com texto cru.
  // A fronteira deve recusar JSON sintaticamente inválido; nao pressupor que
  // a resposta seja necessariamente JSON quando o status HTTP e de erro.
  await sleep(3000);
  const malformed = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "mcp-session-id": session,
    },
    body: '{"jsonrpc":"2.0","id":160,"method":"tools/list",',
  });
  const malformedText = await malformed.text();
  if (malformed.status === 429 || malformed.status >= 500) {
    throw new Error(`JSON malformado: falha não atribuível ao protocolo HTTP ${malformed.status}`);
  }
  if (malformed.status < 400) {
    let rejected = false;
    try {
      const payload = readRpcPayload(malformedText);
      rejected = Boolean(payload?.error && typeof payload.error.code === "number");
    } catch {}
    if (!rejected) throw new Error("JSON malformado aceito sem erro de protocolo");
  }
  console.log("JSON MALFORMADO REJEITADO");



  // A negociacao deve aceitar os tipos previstos no cliente MCP Streamable HTTP.
  // Verificar somente um cabeçalho de resposta compativel, sem exigir JSON
  // quando o servidor escolhe o transporte de eventos SSE.
  const negociacao = await postRpc({
    jsonrpc: "2.0", id: 156, method: "tools/list", params: {},
  }, session);
  const tipo = negociacao.headers.get("content-type") || "";
  if (negociacao.status !== 200 ||
      !(tipo.includes("application/json") || tipo.includes("text/event-stream"))) {
    throw new Error(`Resposta MCP com status/tipo incompativel: ${negociacao.status} ${tipo}`);
  }
  console.log("NEGOCIACAO CONTENT-TYPE OK");

  // Verificar comportamento de cabecalhos no transporte Streamable HTTP.
  // Delimitar a afirmacao ao que o servidor realmente retorna; sem tolerar 429.
  await sleep(4000);
  const requisicaoComVersao = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "mcp-session-id": session,
      "MCP-Protocol-Version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 170, method: "tools/list", params: {} }),
  });
  const respostaVersao = await requisicaoComVersao.text();
  if (requisicaoComVersao.status !== 200 ||
      !Array.isArray(readRpcPayload(respostaVersao).result?.tools)) {
    throw new Error(`MCP-Protocol-Version valido recusado: HTTP ${requisicaoComVersao.status}`);
  }
  console.log("MCP-PROTOCOL-VERSION VALIDO OK");

  // Specification 2025-11-25: initialize counter-offers a supported revision;
  // an unsupported HTTP version header is a distinct transport error (400).
  // https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle
  // https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
  await sleep(4000);
  for (const [id, offered, expected] of [
    [181, "2025-06-18", "2025-06-18"],
    [182, "2025-03-26", "2025-03-26"],
    [183, "2099-01-01", "2025-11-25"],
  ]) {
    const response = await postRpc({
      jsonrpc: "2.0", id, method: "initialize",
      params: { protocolVersion: offered, capabilities: {},
        clientInfo: { name: "version-gate-client", version: "0.0.0" } },
    });
    const payload = readRpcPayload(await response.text());
    if (response.status !== 200 || payload.id !== id || payload.error ||
        payload.result?.protocolVersion !== expected) {
      throw new Error("Initialize version negotiation failed: " +
        JSON.stringify({ offered, expected, status: response.status, payload }).slice(0, 1500));
    }
    console.log(JSON.stringify({ event: "mcp_version_negotiation", offered, negotiated: expected }));
    if (offered === expected) {
      const nextSession = response.headers.get("mcp-session-id");
      const headers = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": expected,
      };
      if (nextSession) headers["mcp-session-id"] = nextSession;
      const notification = await fetch(`${BASE}/mcp`, {
        method: "POST", headers, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      });
      await notification.text();
      if (![200, 202].includes(notification.status)) throw new Error("Legacy initialized failed");
      const list = await fetch(`${BASE}/mcp`, {
        method: "POST", headers, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ jsonrpc: "2.0", id: id + 1000, method: "tools/list", params: {} }),
      });
      const result = readRpcPayload(await list.text());
      if (list.status !== 200 || result.id !== id + 1000 || result.result?.tools?.length !== 24) {
        throw new Error("Negotiated legacy revision failed tools/list: " + expected);
      }
    }
  }
  for (const revision of ["2099-01-01", "invalid-version"]) {
    const response = await fetch(`${BASE}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json", Accept: "application/json, text/event-stream",
        "mcp-session-id": session, "MCP-Protocol-Version": revision,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 184, method: "tools/list", params: {} }),
      signal: AbortSignal.timeout(15000),
    });
    await response.text();
    if (response.status !== 400) {
      throw new Error("Unsupported MCP-Protocol-Version expected HTTP 400: " +
        revision + " returned " + response.status);
    }
  }
  console.log("MCP LEGACY VERSION NEGOTIATION AND HEADER REJECTION OK");


  // Aceitar apenas JSON ou SSE no contrato; um Accept de midia nao suportada
  // nao deve produzir um falso sucesso contendo uma lista de ferramentas.
  const acceptInvalido = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "image/png",
      "mcp-session-id": session,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 171, method: "tools/list", params: {} }),
  });
  const acceptTexto = await acceptInvalido.text();
  if (acceptInvalido.status === 429 || acceptInvalido.status >= 500) throw new Error("Teste Accept mascarado pelo rate limit");
  if (acceptInvalido.status < 400) {
    let erro = false;
    try { erro = Boolean(readRpcPayload(acceptTexto).error); } catch {}
    if (!erro) throw new Error("Accept incompatível retornou sucesso de tools/list");
  }
  console.log("ACCEPT INCOMPATIVEL REJEITADO");

  // Corpo JSON correto mas Content-Type incorreto nao pode ser tratado como
  // chamada MCP valida. 429 indica interferencia do rate limit e invalida a prova.
  await sleep(4000);
  const wrongType = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain",
      Accept: "application/json, text/event-stream",
      "mcp-session-id": session,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 175, method: "tools/list", params: {} }),
  });
  const wrongText = await wrongType.text();
  if (wrongType.status === 429 || wrongType.status >= 500) throw new Error("Content-Type: teste mascarado por rate limit");
  if (wrongType.status < 400) {
    let errorResponse = false;
    try { errorResponse = Boolean(readRpcPayload(wrongText).error); } catch {}
    if (!errorResponse) throw new Error("Content-Type text/plain aceito como tools/list valido");
  }
  console.log("CONTENT-TYPE INCORRETO REJEITADO");

  // A bateria agora ultrapassa o burst por cliente (20 requisicoes, reposicao 5/s).
  // Repor tokens antes da prova de concorrencia evita 429 esperado por excesso
  // de chamadas no proprio teste, sem desativar a protecao do Worker.
  await sleep(5000);

  // SDK MCP >=2.3: um transporte stateless nao pode ser reutilizado entre
  // requisicoes. Exigir sucesso tanto em chamadas consecutivas quanto simultaneas.
  const sequencial = await postRpc(
    { jsonrpc: "2.0", id: 3, method: "tools/list", params: {} },
    session,
  );
  if (sequencial.status !== 200 || !(await sequencial.text()).includes("ibge_estados")) {
    throw new Error("SDK HTTP falhou ao atender segunda chamada tools/list sequencial");
  }

  const simultaneas = await Promise.all(
    [4, 5, 6].map((id) =>
      postRpc({ jsonrpc: "2.0", id, method: "tools/list", params: {} }, session),
    ),
  );
  for (const [index, response] of simultaneas.entries()) {
    const body = await response.text();
    if (response.status !== 200 || !body.includes("ibge_estados")) {
      throw new Error(`SDK HTTP falhou na chamada concorrente ${index + 1}: ${response.status}`);
    }
  }
  console.log("HTTP SEQUENCIAL E CONCORRENTE OK");

  await sleep(4000);
  // Stateless session contract and exact JSON-RPC correlation.
  for (const id of [201, "correlation-202"]) {
    const response = await postRpc({ jsonrpc: "2.0", id, method: "tools/list", params: {} }, session);
    const payload = readRpcPayload(await response.text());
    if (response.status !== 200 || payload.jsonrpc !== "2.0" || payload.id !== id ||
        payload.error || payload.result?.tools?.length !== 24) {
      throw new Error("JSON-RPC correlation failed: " + JSON.stringify({ id, status: response.status, received: payload.id }));
    }
  }
  console.log("JSON-RPC NUMERIC AND STRING IDS OK");

  const unknownSession = await postRpc({ jsonrpc: "2.0", id: 203, method: "tools/list", params: {} }, "unknown-session-ci");
  const unknownPayload = readRpcPayload(await unknownSession.text());
  if (unknownSession.status !== 200 || unknownPayload.id !== 203 || unknownPayload.result?.tools?.length !== 24) {
    throw new Error("Stateless session contract failed");
  }
  const deleted = await fetch(`${BASE}/mcp`, {
    method: "DELETE", headers: { "mcp-session-id": session }, signal: AbortSignal.timeout(15000),
  });
  await deleted.text();
  if (deleted.status !== 405) throw new Error(`Stateless DELETE expected 405, got ${deleted.status}`);
  console.log("STATELESS SESSION AND DELETE CONTRACT OK");

  // Optional reproducible local benchmark, isolated from public endpoints.
  // Each wave stays below the configured burst of 20; refill between waves.
  if (process.env.MCP_PERF_OUT) {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { performance } = await import("node:perf_hooks");
    const report = {
      schema_version: 1,
      scope: "local Wrangler, no upstream calls",
      commit: process.env.GITHUB_SHA ?? null,
      run_id: process.env.GITHUB_RUN_ID ?? null,
      node: process.version,
      platform: process.platform,
      generated_at: new Date().toISOString(),
      percentile_method: "nearest rank",
      warmup: "one unmeasured request per scenario",
      repetitions: 4,
      waves: [],
    };
    const scenarios = [
      { name: "catalog", method: "tools/list", params: {} },
      { name: "snapshot", method: "tools/call", params: {
        name: "ibge_malhas_tema", arguments: { tema: "biomas", limite: 10 },
      } },
    ];
    let id = 3000;
    async function measured(scenario) {
      const requestId = id++;
      const start = performance.now();
      let status = null;
      try {
        const res = await postRpc({ jsonrpc: "2.0", id: requestId,
          method: scenario.method, params: scenario.params }, session);
        status = res.status;
        const text = await res.text();
        const elapsed_ms = performance.now() - start;
        const p = readRpcPayload(text);
        const result = p.result;
        const valid = status === 200 && p.id === requestId && !p.error &&
          !result?.isError && (scenario.name === "catalog"
            ? result?.tools?.length === 24
            : result?.structuredContent?.registros?.length === 6 &&
              Boolean(result?.structuredContent?.provenance?.source_url));
        return { id: requestId, status, elapsed_ms, bytes: Buffer.byteLength(text), valid };
      } catch (error) {
        return { id: requestId, status, elapsed_ms: performance.now() - start,
          valid: false, error: String(error).slice(0, 300) };
      }
    }
    const percentile = (sorted, q) => sorted[Math.max(0, Math.ceil(sorted.length * q) - 1)] ?? null;
    let failed = false;
    try {
      for (const scenario of scenarios) {
        await sleep(4500);
        if (!(await measured(scenario)).valid) throw new Error("Warmup failed: " + scenario.name);
        for (const concurrency of [1, 2, 4, 8, 16]) {
          const samples = [];
          for (let repetition = 0; repetition < report.repetitions; repetition++) {
            await sleep(4500);
            samples.push(...await Promise.all(Array.from({ length: concurrency }, () => measured(scenario))));
          }
          const good = samples.filter(s => s.valid);
          const sorted = good.map(s => s.elapsed_ms).sort((a,b) => a-b);
          const row = { scenario: scenario.name, concurrency, count: samples.length,
            success: good.length, failures: samples.length - good.length,
            rate_limited: samples.filter(s => s.status === 429).length,
            p50_ms: percentile(sorted, .5), p95_ms: percentile(sorted, .95),
            p99_ms: percentile(sorted, .99), max_ms: sorted.at(-1) ?? null,
            samples };
          report.waves.push(row);
          if (row.failures) failed = true;
          const { samples: omitted, ...summary } = row;
          console.log(JSON.stringify({ event: "local_perf", ...summary }));
        }
      }
    } finally {
      const output = path.resolve(process.env.MCP_PERF_OUT);
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, JSON.stringify(report, null, 2) + "\n");
    }
    if (failed) throw new Error("Local benchmark returned invalid or throttled responses");
    console.log("LOCAL PERFORMANCE CONTRACT OK");
  }

  console.log("HTTP E2E DEPLOY GATE OK");
} finally {
  if (process.platform === "win32" && child.pid) {
    await new Promise((resolve) => {
      const killer = spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `taskkill /PID ${child.pid} /T /F >NUL 2>&1`], {
        windowsHide: true,
        stdio: "ignore",
      });
      killer.on("exit", resolve);
      killer.on("error", resolve);
    });
  } else if (child.pid) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
    await sleep(300);
    try {
      process.kill(-child.pid, 0);
      process.kill(-child.pid, "SIGKILL");
    } catch {}
  }
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
}

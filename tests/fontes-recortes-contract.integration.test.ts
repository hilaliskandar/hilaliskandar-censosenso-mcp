import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { RECORTES_GERADOS } from "../src/data/recortes-gerados.js";
import { validarSnapshot, type SnapshotRecorte } from "../src/data/recortes-snapshot.js";
import path from "node:path";
import { FalhaDeTransporte, fetchIntegracao } from "./integration-fetch.js";

const LIVE = process.env.INTEGRATION_TESTS === "1" || process.env.INTEGRATION_TESTS === "true";

const manifest = JSON.parse(
  fs.readFileSync(path.resolve("scripts/fontes_recortes_ibge.json"), "utf8")
) as {
  fontes: Record<
    string,
    {
      url?: string;
      versao?: string;
      contagem_esperada_snapshot?: number;
      snapshot_pronto?: boolean;
      contagem_esperada_bruta?: number;
    }
  >;
};

const prontas = Object.entries(manifest.fontes).filter(([, fonte]) => fonte.snapshot_pronto);

const snapshots: Record<string, SnapshotRecorte> = RECORTES_GERADOS;

describe("manifesto estático dos recortes", () => {

  it("os sete recortes com snapshot pronto permanecem declarados", () => {
    expect(prontas.map(([tema]) => tema).sort()).toEqual(
      [
        "amazonia_legal",
        "biomas",
        "costeiro",
        "fronteira",
        "metropolitana",
        "ride",
        "semiarido",
      ].sort()
    );
  });
  for (const [tema, fonte] of prontas) {
    it(`${tema}: snapshot JSON, manifesto e módulo de runtime coerentes`, () => {
      const json = JSON.parse(fs.readFileSync(path.resolve("src/data/recortes", `${tema}.json`), "utf8")) as SnapshotRecorte;
      validarSnapshot(json);
      expect(json.tema).toBe(tema);
      expect(json.fonte_url).toBe(fonte.url);
      expect(json.versao).toBe(fonte.versao);
      expect(json.total_registros).toBe(fonte.contagem_esperada_snapshot ?? fonte.contagem_esperada_bruta);
      expect(snapshots[tema]).toEqual(json);
    });
  }
});

// Circuito por domínio (todas as fontes deste manifesto usam GeoFTP).
// Não transforma bloqueios em aprovação; o job continua vermelho.
let falhasConsecutivas = 0;
const respostas = new Map<string, { status: number; bytes: Uint8Array }>();
describe.skipIf(!LIVE)("contrato real das fontes estáticas de recortes", () => {
  for (const [tema, fonte] of prontas) {
    it(`${tema}: fonte oficial compactada responde e tem assinatura ZIP válida`, async () => {
      expect(fonte.url).toMatch(/^https:\/\/geoftp\.ibge\.gov\.br\//);
      const url = fonte.url!;
      let leitura = respostas.get(url);
      if (!leitura) {
        if (falhasConsecutivas >= 2) {
          throw new Error("BLOCKED_TRANSPORT: circuito GeoFTP aberto após duas requisições esgotadas; fonte não consultada");
        }
        try {
          const response = await fetchIntegracao(url);
          falhasConsecutivas = 0;
          expect(response.status, url).toBe(200);
          leitura = { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
          respostas.set(url, leitura);
        } catch (err) {
          if (err instanceof FalhaDeTransporte) falhasConsecutivas++;
          throw err;
        }
      }
      expect(leitura.status, url).toBe(200);
      const bytes = leitura.bytes;
      expect(bytes.length, `${tema}: arquivo pequeno demais`).toBeGreaterThan(5_000);
      expect(bytes[0]).toBe(0x50);
      expect(bytes[1]).toBe(0x4b);
      expect(fonte.contagem_esperada_bruta).toBeGreaterThan(0);
      const sha = createHash("sha256").update(bytes).digest("hex");
      expect(sha, `${tema}: bytes da fonte oficial divergentes do vintage registrado; investigar antes de atualizar o snapshot`).toBe(snapshots[tema].sha256_fonte);
      const destino = process.env.GEOFTP_VERIFIED_DIR;
      if (destino) {
        fs.mkdirSync(destino, { recursive: true });
        const arquivo = `${sha}${path.extname(new URL(url).pathname)}`;
        fs.writeFileSync(path.join(destino, arquivo), bytes);
        fs.writeFileSync(path.join(destino, `${tema}.json`), JSON.stringify({ tema, url, sha256: sha, arquivo, bytes: bytes.length, versao: fonte.versao, commit: process.env.GITHUB_SHA, run: process.env.GITHUB_RUN_ID }, null, 2) + "\n");
      }
    }, 120000);
  }
});

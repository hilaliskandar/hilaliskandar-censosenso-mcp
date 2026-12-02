import { describe, expect, it } from "vitest";
import fs from "node:fs";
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
      snapshot_pronto?: boolean;
      contagem_esperada_bruta?: number;
    }
  >;
};

const prontas = Object.entries(manifest.fontes).filter(([, fonte]) => fonte.snapshot_pronto);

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
    }, 120000);
  }
});

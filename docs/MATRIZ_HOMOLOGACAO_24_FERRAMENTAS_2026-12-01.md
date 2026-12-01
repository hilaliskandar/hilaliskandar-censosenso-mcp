# Matriz inicial de homologação das 24 ferramentas MCP

Data: 01/12/2026. Issue-mestra: [#48](https://github.com/hilaliskandar/hilaliskandar-censosenso-mcp/issues/48). Baseline observada: [f28cbbb9b5fe70408829112b1643d50f6733da4b](https://github.com/hilaliskandar/hilaliskandar-censosenso-mcp/commit/f28cbbb9b5fe70408829112b1643d50f6733da4b). Esta matriz registra evidência histórica de um SHA específico; não afirma que esse SHA esteja implantado.

## Evidências de execução

- [CI pós-merge 46633963348](https://github.com/hilaliskandar/hilaliskandar-censosenso-mcp/actions/runs/46633963348): PASS, gate 142595473136. Pacote principal: 927 PASS, 97 NOT RUN de 1.024 casos; 63 arquivos aprovados, 14 ignorados de 77. Worker: 89 PASS de 89, 13 arquivos. Total sem repetir a execução de cobertura: 1.016 PASS, 97 NOT RUN, 0 FAIL. HTTP E2E determinístico PASS; integração live dentro desse E2E explicitamente NOT RUN.
- Cobertura V8 do pacote principal: statements 89,16%; branches 76,58%; functions 93,07%; lines 89,87%. Não corresponde à cobertura da matriz semântica.
- [Production smoke 46633963625](https://github.com/hilaliskandar/hilaliskandar-censosenso-mcp/actions/runs/46633963625): PASS, job 142595474001. Endpoint anunciou versão 0.7.2; 24 ferramentas; sessão emitida, ID desconhecido ignorado, DELETE 405; cinco ferramentas exercitadas com consultas reais conforme tabela abaixo. O workflow executa smoke remoto, não deploy; SHA do Worker não consta desse log.
- CI pós-merge das dependências também aprovado: [46630321995](https://github.com/hilaliskandar/hilaliskandar-censosenso-mcp/actions/runs/46630321995), commit 93b44a0434af1db6a6e3eeea3959e3af1cc2d2d3.

## Critérios e convenções

C01 catálogo nominal; C02 esquema de entrada; C03 esquema de saída; C04 consulta válida; C05 consulta inválida; C06 resposta vazia; C07 proveniência e atribuição; C08 semântica; C09 falhas upstream; C10 cache/resiliência; C11 transporte; C12 confronto com fonte oficial. PASS-D significa cenário determinístico aprovado no CI, não verificação ao vivo. PASS-S significa cenário específico aprovado no smoke remoto, não homologação exaustiva. NR = NOT RUN na execução indicada; NC = evidência ainda não classificada (não confundir com ausência de teste). A classificação abaixo limita-se aos critérios auditados nesta rodada.

## Matriz nominal inicial

| Ferramenta | C01 | C02: esquema estrito anunciado | C03/C04: casos de saída/consulta | C07: proveniência no caminho principal | C12: evidência smoke |
|---|---|---|---:|---|---|
| `fetch` | PASS-D | Contrato externo; NC | 5 PASS-D | NC nesta auditoria | PASS-S: sidra:6579 |
| `ibge_calendario` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | NC |
| `ibge_censo` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | PASS-S: agrupamento |
| `ibge_cidades` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | NC |
| `ibge_cnae` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | NC |
| `ibge_comparar` | PASS-D | PASS-D | 1 PASS-D | PASS-D (mock) | NC |
| `ibge_datasaude` | PASS-D | PASS-D | 1 PASS-D | PASS-D (mock) | NC |
| `ibge_estados` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | PASS-S: Sudeste |
| `ibge_geocodigo` | PASS-D | PASS-D | 1 PASS-D | PASS-D (mock) | NC |
| `ibge_indicadores` | PASS-D | PASS-D | 1 PASS-D | PASS-D (mock) | NC |
| `ibge_localidade` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | NC |
| `ibge_malhas` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | NC |
| `ibge_malhas_tema` | PASS-D | PASS-D | 3 PASS-D | PASS-D (mock) | NC |
| `ibge_mapa` | PASS-D | PASS-D | 1 PASS-D | PASS-D (mock) | NC |
| `ibge_municipios` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | NC |
| `ibge_nomes` | PASS-D | PASS-D | 1 PASS-D | PASS-D (mock) | NC |
| `ibge_noticias` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | NC |
| `ibge_paises` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | NC |
| `ibge_pesquisas` | PASS-D | PASS-D | 1 PASS-D | PASS-D (mock) | NC |
| `ibge_sidra` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | PASS-S: estatísticas, página fora do intervalo |
| `ibge_sidra_metadados` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | NC |
| `ibge_sidra_tabelas` | PASS-D | PASS-D | 2 PASS-D | PASS-D (mock) | NC |
| `ibge_vizinhos` | PASS-D | PASS-D | 1 PASS-D | PASS-D (mock) | NC |
| `search` | PASS-D | Contrato externo; NC | 2 PASS-D | NC nesta auditoria | PASS-S: população |

Fontes dos critérios: `tests/server.test.ts` (14 casos aprovados, incluindo catálogo nominal e schemas estritos); `tests/output-contract.test.ts` (46 casos aprovados: 44 parametrizados acima, mais prova de rejeição de schema incorreto e verificação de cobertura nominal); `tests/provenance-wiring.test.ts` (27 casos aprovados, incluindo caminhos principais das 22 ferramentas próprias). Os cenários de saída são executados com transporte em memória e rede controlada. C07 para search/fetch precisa de classificação de testes específicos; não se deve interpretar NC como falha. C05, C06, C08–C11 e modos adicionais de C02–C04/C07/C12 permanecem NC por ferramenta até leitura de asserções específicas. O E2E e smoke comprovam cenários transversais, não todos os transportes para cada ferramenta.

## Testes live ignorados pelo gate padrão

14 arquivos e 97 casos: catálogo SIDRA 31; malhas 22; saúde 10; recortes/fontes 8; auxiliares 5; localidades 4; SIDRA vazio 3; vizinhos 3; consistência populacional 3; Censo socioeconômico 3; raça/deficiência 2; indicadores 1; pirâmide etária 1; estrutura etária 1. Todos NOT RUN nessa execução, não FAIL. O arquivo dates.integration.test.ts tem 6 casos PASS na mesma execução. A árvore da baseline contém workflows CI, production-smoke e sp-645, sem integration.yml, embora comentários de testes mencionem esse workflow. Priorizar execução controlada de integração e decidir periodicidade após verificar custos/limites, sem estresse da API oficial. O smoke remoto já oferece evidência parcial live.

## Inventário nominal de arquivos

Árvore Git completa (não truncada): 90 arquivos .test.ts, 77 no pacote principal, 13 no Worker, 15 com sufixo .integration.test.ts. Os números de arquivos não são números de cenários.

- `tests/auxiliares-contract.integration.test.ts`
- `tests/cache.test.ts`
- `tests/call-shape.test.ts`
- `tests/catalog-contract.integration.test.ts`
- `tests/censo-estrutura-etaria.integration.test.ts`
- `tests/censo-mapa-de-tabelas.test.ts`
- `tests/censo-piramide.integration.test.ts`
- `tests/censo-raca-deficiencia.integration.test.ts`
- `tests/censo-socioeconomico.integration.test.ts`
- `tests/cidades.test.ts`
- `tests/cidades.tool.test.ts`
- `tests/cnae.test.ts`
- `tests/comparar.test.ts`
- `tests/consistencia-populacao.integration.test.ts`
- `tests/contagem-nos-textos.test.ts`
- `tests/datasaude-contract.integration.test.ts`
- `tests/dates.integration.test.ts`
- `tests/discover.test.ts`
- `tests/encoding-recortes.test.ts`
- `tests/errors.test.ts`
- `tests/estatisticas.tool.test.ts`
- `tests/evals/fixtures.test.ts`
- `tests/fontes-recortes-contract.integration.test.ts`
- `tests/fontes-recortes-manifest.test.ts`
- `tests/formatters.test.ts`
- `tests/geocodigo.test.ts`
- `tests/icon-sync.test.ts`
- `tests/indicadores-contract.integration.test.ts`
- `tests/integration.test.ts`
- `tests/localidades-contract.integration.test.ts`
- `tests/m6-hidden-channel.test.ts`
- `tests/m6-security-surface.test.ts`
- `tests/malhas-contract.integration.test.ts`
- `tests/malhas-tema-biomas-runtime.test.ts`
- `tests/malhas-tema-composicao-runtime.test.ts`
- `tests/malhas-tema-metropolitana-runtime.test.ts`
- `tests/malhas-tema-snapshot-real.test.ts`
- `tests/malhas-tema-snapshot.test.ts`
- `tests/malhas-tema.test.ts`
- `tests/malhas.test.ts`
- `tests/mapa.test.ts`
- `tests/nomes.test.ts`
- `tests/noticias.test.ts`
- `tests/openai-chatgpt-contract.test.ts`
- `tests/openai-recortes-discovery.test.ts`
- `tests/openai-search-coverage.test.ts`
- `tests/openai-search-fetch-exact.test.ts`
- `tests/openai-semantic-discovery.test.ts`
- `tests/openai-tool-routing.test.ts`
- `tests/output-contract.test.ts`
- `tests/pagination.test.ts`
- `tests/paises.test.ts`
- `tests/paises.tool.test.ts`
- `tests/pesquisas.test.ts`
- `tests/provenance-wiring.test.ts`
- `tests/provenance.test.ts`
- `tests/recortes-metropolitanos-versionados.test.ts`
- `tests/recortes-snapshot.test.ts`
- `tests/recortes-versionados.test.ts`
- `tests/retry.test.ts`
- `tests/server.test.ts`
- `tests/sidra-agregados.test.ts`
- `tests/sidra-backed-tools.test.ts`
- `tests/sidra-metadados.test.ts`
- `tests/sidra-tabelas.test.ts`
- `tests/sidra-vazio.integration.test.ts`
- `tests/sidra.test.ts`
- `tests/sp-645-gate.test.ts`
- `tests/stats.test.ts`
- `tests/structured.test.ts`
- `tests/territorial.test.ts`
- `tests/toolchain-typescript.test.ts`
- `tests/validation.test.ts`
- `tests/version-sync.test.ts`
- `tests/vizinhos-contract.integration.test.ts`
- `tests/vizinhos.test.ts`
- `tests/vocabulario.test.ts`
- `worker/tests/analytics.test.ts`
- `worker/tests/auth.test.ts`
- `worker/tests/call-shape.test.ts`
- `worker/tests/discovery.test.ts`
- `worker/tests/host-validation.test.ts`
- `worker/tests/landing.test.ts`
- `worker/tests/protocol-methods.test.ts`
- `worker/tests/rate-limit.test.ts`
- `worker/tests/server.test.ts`
- `worker/tests/serverinfo-sync.test.ts`
- `worker/tests/session.test.ts`
- `worker/tests/status.test.ts`
- `worker/tests/usage-core.test.ts`

## Piloto e próximos passos

`scripts/piloto-guararema.mjs` existe e usa o código 3518305; chama funções do próprio servidor, coleta observações e respostas brutas. Não foi localizado produto versionado do piloto na árvore examinada; não se afirma que nunca tenha sido executado. Recuperar evidências anteriores e, se necessário, executar em ambiente controlado com `npm run pilot:guararema`. A validação SP 645 permanece em `validation/sp/0.6.0/` e não substitui auditoria semântica de todas as ferramentas.

Próximas prioridades: (1) classificar asserções dos arquivos específicos e preencher critérios NC; (2) recuperar ou executar casos live não executados, registrar PASS/FAIL/BLOCKED/NOT RUN por SHA e cenário; (3) confirmar /status e correspondência entre implantação, tag e main; (4) reconciliar documentação e issue #48. Não fechar a issue sem evidências e limites declarados.

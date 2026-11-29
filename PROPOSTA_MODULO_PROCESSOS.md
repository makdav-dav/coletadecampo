# Proposta: módulo "Processos" no ColetaCampo

Rascunho de 29/11/2026, para discussão. Base: extração do IPM (90 processos abertos na caixa da Deborah) cruzada com a planilha *Gestão Departamento Arborização (deluxe 1Q)*, que tem 601 linhas. A especificação completa (campos, fluxo, regras, de-para) está em `Arquivos processos/processos_unificado_e_app_2026-11-29.xlsx`, abas **App - …**.

## 1. O que os dados mostram

| Achado | Número | Consequência |
|---|---|---|
| Processos abertos no IPM que não estão na planilha | 66 de 90 | O registro manual está uns 2 meses atrasado (quase tudo de setembro a novembro). |
| Processos "Encerrado" na planilha só porque viraram OS, com a OS ainda "Enviado" | 51 | Ninguém confirma a execução, e o requerente fica sem resposta de "feito". |
| "Encerrado" na planilha, mas aberto no IPM | 2 (70205, 78101) | Falta o passo "encerrar no IPM". |
| Abertos há mais de 90 dias e fora da caixa da Deborah | 27 | Somem do radar quando tramitam para outra pessoa. |
| Protocolos repetidos na planilha | 12 | Sem chave única. |
| Tipo = "Outros" | 78 (13%) | A lista de tipos não cobre a realidade (EIV, TCA, LAI, anuência IAT, Câmara). |
| Complemento vazio | 292 de 601 | No resto, mistura resumo, anotação ("Encaminhado ao Thiago") e duplicidade. |
| O mesmo serviço "Corte/Poda" com ~15 códigos (2805–2831) | — | Agrupar pela descrição, não pelo código. |
| Duplicados na caixa atual | 8 grupos (~10 processos a mais) | A duplicidade é tratada em texto livre. |
| Abertos na planilha por responsável | Gian 80, Deborah 38 | O app precisa servir à equipe toda, não só à Deborah. |

Hoje há **quatro fontes soltas**:
1. o IPM (oficial);
2. a planilha (registro manual);
3. o Emitir OS (`os_solicitacoes.n_processo`, em texto);
4. o ColetaCampo (`arvores_risco.n_processo`, em texto).

O protocolo é a única ligação entre elas, e é digitado à mão.

## 2. Princípios

1. **O IPM continua sendo o oficial.** O app não tramita nem encerra nada no IPM: ele espelha a situação e acompanha o trabalho interno. O espelho fica em `situacao_ipm`, que é só leitura; o acompanhamento fica em `status_interno`.
2. **O processo é o "pai".** Vistoria, ficha de risco, item de OS, doação de mudas e parecer ficam pendurados nele pelo `processo_id`.
3. **O status muda por ação, não por digitação.** Cada botão da ficha grava um evento em `processo_eventos`, que funciona offline pela fila atual.
4. **Mandar para OS não encerra o processo.** A baixa da OS volta para o processo, e daí seguem a resposta e o encerramento no IPM.
5. **LGPD:** não copiar CPF nem RG para o app. O IPM já guarda esses dados.

## 3. Fluxo

```
Recebido ─Triar─▶ Triado ─┬─ Agendar vistoria ─▶ Vistoria agendada ─Vistoriar─▶ Vistoriado ─┐
   (import IPM)            ├─ Mandar para OS / Separar mudas / Emitir documento ───────────────┤
                           ├─ Aguardar (DC, IAT, COCEL, requerente) ─▶ Aguardando ─Retomar─▶ ┘
                           ├─ Duplicado de… ─▶ fecha junto com o principal
                           └─ Encaminhar (não é competência) ─▶ Encaminhado
Em execução ─(baixa da OS / entrega)─▶ Executado ─Responder─▶ Respondido ─Encerrei no IPM─▶ Encerrado
```

- **Câmara, LAI e MP:** não passam de "Executado" sem uma resposta registrada.
- **Requerente sem retorno:** depois de 30 dias "Aguardando requerente", o app sugere encerrar.
- **Na importação:** se o processo sumiu da caixa, o app marca "tramitado". Se o app diz "Encerrado" e o IPM ainda mostra o processo aberto, o app avisa.

## 4. Prioridade (sugerida por regra, confirmada na triagem)

- **CRÍTICO:** laudo da Defesa Civil autorizando corte, árvore caída, risco iminente, prazo legal vencido (LAI), ou queda de galhos em escola ou parquinho.
- **ALTO:** risco de queda sem laudo, rede de energia, pedido de Câmara ou MP, outro setor travado esperando o departamento, ou processo parado há mais de 60 dias.
- **MÉDIO:** poda por trânsito ou visibilidade, compensação ou anuência do IAT, pareceres sem prazo, apoio a outras secretarias.
- **BAIXO:** doação de mudas a cidadão (atendida em lote mensal), poda em terreno particular (só orientação), controles internos.

Os prazos ficam em `os_config`, para poderem ser ajustados. O único prazo legal fixo é o da LAI: 20 dias, prorrogáveis por mais 10.

## 5. Telas (cada uma é uma página inteira, sem painel lateral)

1. **Processos (lista):**
   - chips de filtro: Meus · Críticos · Aguardando terceiro · Vistoria hoje · Câmara · Vencidos · Triagem pendente;
   - busca por protocolo, endereço ou requerente;
   - cada cartão mostra a prioridade, o protocolo, a categoria, os dias em aberto e "aguardando X há N dias".
2. **Ficha do processo:**
   - cabeçalho com o espelho do IPM e o status interno;
   - linha do tempo interna;
   - vínculos (fichas de risco, OS, doações, documentos);
   - botões que mudam conforme o status.
3. **Triagem rápida:** categoria, área, competência, responsável, prioridade e "duplicado de".
4. **Importar do IPM:** recebe o `catalogo_completo_*.json` da extração (Bloco D do guia) e mostra a diferença em relação à última importação: novos, que saíram da caixa e que mudaram de situação.
5. **Roteiro do dia (campo, offline):** vistorias agendadas com mapa, abrindo a ficha de risco já preenchida com o protocolo e o endereço.

## 6. Banco (Supabase), no mesmo padrão das tabelas atuais

- **`processos`:** os campos da aba "App - Campos". RLS igual às outras tabelas: autorizados leem, coletores inserem e editores editam.
- **`processo_eventos`:** id, processo_id, tipo, de_status, para_status, texto, por, em.
- **Vínculos:** adicionar `processo_id` em `arvores_risco`, `os_solicitacoes` (que já tem `origem = 'processo'`), `os_emergencial` e `horto_movimentos`. O `n_processo` em texto continua como está, para o histórico.
- **Fotos:** entidade `processo` na fila de fotos que já existe.

## 7. Ordem sugerida de implementação

1. Criar a tabela `processos` e importar o JSON do IPM e a planilha (Base unificada) uma única vez.
2. Fazer a lista e a ficha com triagem e eventos.
3. Ligar com o Emitir OS: o botão "Mandar para OS" e o retorno da baixa.
4. Ligar com as fichas de risco e o roteiro do dia.
5. Fazer a resposta (modelos por categoria) e o "Encerrei no IPM".
6. Tirar os indicadores do Consolidado Mensal direto da base.

## 7b. Etapa 1 implementada (29/11/2026)

- `processos.sql`: tabelas `processos` e `processo_eventos`, `processo_id` nas fichas de risco, OS emergencial, horto e `os_solicitacoes`, e RLS (a equipe toda edita, só editor/admin exclui).
- `js/processos.js`, com a seção Processos no `index.html`:
  - lista com filtros;
  - ficha em página inteira;
  - triagem com sugestão de categoria, origem e prioridade;
  - 13 ações com eventos (todas pela fila offline);
  - "Vistoriar" abre a ficha de risco já com o vínculo;
  - "Mandar para OS" cria o pedido em `os_solicitacoes` (origem `processo`);
  - importação do JSON do IPM: upsert só dos campos do IPM, com novos, mudados, saídos da caixa e conflitos.
- A migração única da planilha fica fora do git: `Arquivos processos/migracao_processos_2026-11-29.sql`.
- `processos_os_gatilhos.sql` (rodar depois do `processos.sql`): gatilhos no banco, que valem para qualquer app.
  - **Vínculo:** a solicitação com `n_processo` se liga ao processo sozinha, inclusive as recriadas pelo "Devolver".
  - **Item numa OS:** o processo vai para "Em execução".
  - **Baixa** (item de OS ou isolado): o processo vai para "Executado".
  - **Baixa desfeita:** volta para "Em execução".
  - **Devolução:** só grava um evento.

  Processo já respondido ou encerrado não muda de status; só ganha o evento.

## 8. Decisões (29/11/2026)

- **Usuários:** a equipe toda (Deborah, Gian, Eduarda). Cada um vê tudo, e o filtro "Meus" usa o campo responsável.
- **Importação do IPM:** manual. Roda-se a extração (guia em `Arquivos processos/extracao_processo_digital_campo_largo.md`) e sobe-se o `catalogo_completo_*.json` no app.
- **Planilha "1. Processos":** aposentada depois da migração única da Base unificada.

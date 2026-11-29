// ================================================================
//  OS EMERGENCIAL → Google Docs (Web App)
//
//  Um Google Doc MODELO (editável à vontade: texto, layout, tabelas,
//  assinaturas) com marcadores {{ASSIM}}. Para cada OS o app chama
//  este Web App, que copia o modelo, troca os marcadores pelos dados
//  da OS e devolve o link do Doc preenchido (editável; Arquivo →
//  Fazer download → PDF).
//
//  INSTALAR (uma vez):
//   1. script.google.com → Novo projeto → cole este arquivo.
//   2. Configurações do projeto → Propriedades do script → adicione
//      OSE_TOKEN = um segredo qualquer (texto aleatório).
//   3. Rode a função criarModelo() (▶ Executar) e autorize.
//      Ela cria o Doc "MODELO — OS Emergencial" (com o timbrado do
//      modelo oficial de OS) e guarda o ID em OSE_TEMPLATE_ID.
//      O link sai no Registro de execução. Edite esse Doc à vontade,
//      só mantenha os marcadores {{...}} que quiser preenchidos.
//   4. Implantar → Nova implantação → App da Web
//      Executar como: Eu · Quem pode acessar: Qualquer pessoa.
//      Copie a URL (termina em /exec).
//   5. No Supabase rode os_emergencial.sql e preencha, na tabela
//      os_config, OSE_WEBAPP_URL (a URL) e OSE_WEBAPP_TOKEN (o segredo).
//
//  Ao mudar ESTE código: Implantar → Gerenciar implantações → lápis →
//  Nova versão. (Mudar só o Doc modelo não precisa reimplantar.)
//
//  Marcadores disponíveis no modelo:
//   {{NUMERO}} {{DATA_HORA_ACIONAMENTO}} {{QUEM_ACIONOU}} {{ENDERECO}}
//   {{COORDENADAS}} {{UTM}} {{LINK_MAPA}} {{DESCRICAO}} {{SITUACAO}}
//   {{RISCOS}} {{ALERTA_REDE}} {{DATA_EXECUCAO}} {{EQUIPE}}
//   {{EQUIPAMENTOS}} {{SERVICO_REALIZADO}} {{PENDENCIAS}} {{STATUS}}
//   {{DATA_EXTENSO}} {{ABERTO_POR}}
//   {{FOTOS}}  ← sozinho num parágrafo: vira as fotos (antes/depois)
// ================================================================

// Doc timbrado do modelo oficial de OS (o mesmo do Emitir OS, os_config.OS_TEMPLATE_ID).
// Usado só por criarModelo() para aproveitar o cabeçalho/rodapé com o brasão.
var MODELO_BASE_ID = "1llnmc9dLeW_FQxpBJniA8-kww0nk0fFELpvjCHE41ms";

function _props() { return PropertiesService.getScriptProperties(); }

function _json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() { return _json({ ok: true, msg: "OS Emergencial → Google Docs ativo. Use POST." }); }

function doPost(e) {
  try {
    var p = JSON.parse(e.postData.contents);
    var tk = _props().getProperty("OSE_TOKEN") || "";
    if (!tk) return _json({ ok: false, erro: "Web App sem OSE_TOKEN (Propriedades do script)." });
    if (p.token !== tk) return _json({ ok: false, erro: "Token inválido." });
    if (p.action === "gerarDoc") return _json(gerarDoc(p));
    return _json({ ok: false, erro: "Ação desconhecida." });
  } catch (err) {
    return _json({ ok: false, erro: String(err && err.message || err) });
  }
}

// ── Gera o Doc de uma OS a partir do modelo ──────────────────────
// p = { campos: { NUMERO: "101/2026", ... }, fotos: { antes: [url], depois: [url] },
//       nome: "OS Emergencial 101-2026", editor: "email@..." }
function gerarDoc(p) {
  var tplId = _props().getProperty("OSE_TEMPLATE_ID");
  if (!tplId) return { ok: false, erro: "Modelo não criado: rode criarModelo() no Apps Script." };
  var tpl = DriveApp.getFileById(tplId);
  var pastaId = _props().getProperty("OSE_PASTA_ID");
  var pasta = pastaId ? DriveApp.getFolderById(pastaId) : (tpl.getParents().hasNext() ? tpl.getParents().next() : DriveApp.getRootFolder());
  var copia = tpl.makeCopy(p.nome || "OS Emergencial", pasta);
  var doc = DocumentApp.openById(copia.getId());

  var campos = p.campos || {};
  var partes = [doc.getBody()];
  if (doc.getHeader()) partes.push(doc.getHeader());
  if (doc.getFooter()) partes.push(doc.getFooter());
  Object.keys(campos).forEach(function (k) {
    var v = String(campos[k] == null ? "" : campos[k]);
    partes.forEach(function (sec) { sec.replaceText("\\{\\{" + k + "\\}\\}", v); });
  });
  _inserirFotos(doc.getBody(), p.fotos || {});
  // marcador que ficou sem valor não aparece no documento
  partes.forEach(function (sec) { sec.replaceText("\\{\\{[A-Z_]+\\}\\}", ""); });
  doc.saveAndClose();

  try { copia.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  if (p.editor) { try { copia.addEditor(p.editor); } catch (e) {} }
  return { ok: true, url: doc.getUrl(), docId: copia.getId() };
}

function _inserirFotos(body, fotos) {
  var achou = body.findText("\\{\\{FOTOS\\}\\}");
  if (!achou) return;
  var par = achou.getElement().getParent().asParagraph();
  var idx = body.getChildIndex(par);
  par.clear();
  // largura de cada foto em pontos (A4 útil ≈ 450 pt → 220 = duas por linha).
  // Para mudar sem reimplantar: Propriedade do script OSE_FOTO_LARGURA (ex.: 300 = uma por linha, maior).
  var largura = parseInt(_props().getProperty("OSE_FOTO_LARGURA"), 10) || 220;
  var grupos = [["Registro fotográfico — antes", fotos.antes || []], ["Registro fotográfico — depois", fotos.depois || []]];
  grupos.forEach(function (g) {
    if (!g[1].length) return;
    var t = body.insertParagraph(++idx, g[0]);
    t.setBold(true).setFontSize(10).setFontFamily("Arial").setAlignment(DocumentApp.HorizontalAlignment.LEFT);
    var linha = body.insertParagraph(++idx, "");
    linha.setBold(false);
    g[1].forEach(function (url) {
      try {
        var img = linha.appendInlineImage(UrlFetchApp.fetch(url, { muteHttpExceptions: true }).getBlob());
        var w = largura, k = w / img.getWidth();
        img.setWidth(w).setHeight(Math.round(img.getHeight() * k));
        linha.appendText("  ");
      } catch (e) { linha.appendText("(foto indisponível) "); }
    });
  });
}

// ── Cria o Doc MODELO (rode uma vez; depois edite o Doc à vontade) ──
function criarModelo() {
  var base = DriveApp.getFileById(MODELO_BASE_ID);
  var arq = base.makeCopy("MODELO — OS Emergencial (edite este Doc)");
  var doc = DocumentApp.openById(arq.getId());
  var b = doc.getBody();
  b.clear();
  var H = DocumentApp.HorizontalAlignment;
  function par(txt, tam, negrito, alin, italico) {
    var p = b.appendParagraph(txt);
    p.setAlignment(alin || H.CENTER);
    p.editAsText().setFontFamily("Arial").setFontSize(tam || 10).setBold(!!negrito).setItalic(!!italico).setForegroundColor("#000000");
    return p;
  }
  par("SECRETARIA MUNICIPAL DE MEIO AMBIENTE", 12, true);
  par("SUPERINTENDÊNCIA DE PRESERVAÇÃO E SUSTENTABILIDADE AMBIENTAL", 10, true);
  par("DEPARTAMENTO DE PRODUÇÃO VEGETAL E ARBORIZAÇÃO", 10, true);
  par("DIVISÃO DO HORTO MUNICIPAL", 10, true);
  par("");
  par("CONTRATO n° 134/2026", 10);
  par("ORDEM DE SERVIÇO EMERGENCIAL {{NUMERO}}", 10, true);
  par("À Ecosystem Serviços Urbanos Ltda.", 10);
  par("");
  par('O Município de Campo Largo, através da Secretaria Municipal de Meio Ambiente de Campo Largo (SMMA-CL), por meio da Divisão do Horto Municipal, vinculada ao Departamento de Produção Vegetal e Arborização, através da presente ORDEM DE SERVIÇO EMERGENCIAL, orienta que os serviços de "Corte, Poda e Desobstrução de Via" deverão ser realizados em caráter de URGÊNCIA, com atendimento imediato, inclusive fora do horário comercial, para garantia da segurança da população.', 10, false, H.JUSTIFY);
  par("");
  par("Após o atendimento, a empresa deverá informar quanto ao cumprimento da presente Ordem de Serviço para a fiscalização do serviço realizado, com o consequente atestado pelo(a) fiscal de contrato. Conforme especificado abaixo, FAVOR REPASSAR A DATA E A HORA EM QUE A OCORRÊNCIA FOI ATENDIDA E RETORNAR DADOS A ESTA DIVISÃO:", 10, false, H.JUSTIFY);
  par("");
  var tit = par("EMERGÊNCIA", 10, true, H.LEFT); tit.editAsText().setForegroundColor("#1B5E20");

  function tabela(cab, linha, larguras) {
    var t = b.appendTable([cab, linha]);
    t.setBorderWidth(1);
    for (var r = 0; r < 2; r++) {
      for (var c = 0; c < cab.length; c++) {
        var cel = t.getCell(r, c);
        cel.setBackgroundColor(r === 0 ? "#1B5E20" : "#E8F5E9");
        cel.setPaddingTop(3).setPaddingBottom(3).setPaddingLeft(4).setPaddingRight(4);
        var tx = cel.editAsText().setFontFamily("Arial").setFontSize(r === 0 ? 8 : 8.5).setBold(r === 0);
        tx.setForegroundColor(r === 0 ? "#FFFFFF" : "#000000");
        if (r === 0) cel.getChild(0).asParagraph().setAlignment(H.CENTER);
      }
    }
    try { larguras.forEach(function (w, i) { t.setColumnWidth(i, w); }); } catch (e) {}
    return t;
  }
  tabela(["Nº da OS", "Acionamento", "Endereço", "Ponto de Referência / Coordenadas", "Trabalho a ser realizado", "Data de Execução"],
         ["{{NUMERO}}", "{{DATA_HORA_ACIONAMENTO}} · Acionado por: {{QUEM_ACIONOU}}", "{{ENDERECO}}", "{{UTM}} ({{COORDENADAS}})",
          "{{DESCRICAO}} · Situação: {{SITUACAO}} · Riscos: {{RISCOS}}", "{{DATA_EXECUCAO}}"],
         [45, 70, 85, 80, 115, 60]);
  par("{{ALERTA_REDE}}", 10, true, H.LEFT);
  var tit2 = par("RETORNO DA EXECUÇÃO", 10, true, H.LEFT); tit2.editAsText().setForegroundColor("#1B5E20");
  tabela(["Equipe / Responsável", "Equipamentos", "Serviço realizado", "Pendências"],
         ["{{EQUIPE}}", "{{EQUIPAMENTOS}}", "{{SERVICO_REALIZADO}}", "{{PENDENCIAS}}"],
         [100, 100, 150, 105]);
  par("");
  par("{{FOTOS}}", 10, false, H.LEFT);
  par("");
  par("Campo Largo, {{DATA_EXTENSO}}.", 10, false, H.LEFT);
  par(""); par("");
  par("________________________________"); par("Eduarda V. M. B. Gonçalves"); par("Divisão do Horto Municipal", 9, false, H.CENTER, true);
  par(""); par("");
  par("________________________________"); par("Deborah N. S. de Araujo Macarini"); par("Departamento de Produção Vegetal e Arborização", 9, false, H.CENTER, true);
  doc.saveAndClose();

  _props().setProperty("OSE_TEMPLATE_ID", arq.getId());
  Logger.log("Modelo criado: " + doc.getUrl());
  return doc.getUrl();
}

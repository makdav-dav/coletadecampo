/* ================================================================
   MÓDULO: PROCESSOS (acompanhamento interno dos processos do IPM)
   - O IPM é o oficial: os campos *_ipm só mudam pela importação do
     JSON da extração (catalogo_completo_*.json).
   - O status interno muda por AÇÃO (botões da ficha); cada ação grava
     um evento em processo_eventos. Offline-first pela fila do app.
   - Proposta e regras: PROPOSTA_MODULO_PROCESSOS.md
   ================================================================ */

const PROC_STATUS = {
  recebido: 'Recebido', triado: 'Triado', aguardando: 'Aguardando terceiro',
  vistoria_agendada: 'Vistoria agendada', vistoriado: 'Vistoriado',
  em_execucao: 'Em execução', executado: 'Executado', respondido: 'Respondido',
  encerrado: 'Encerrado', duplicado: 'Duplicado', encaminhado: 'Encaminhado'
};
const PROC_FECHADOS = ['encerrado', 'duplicado', 'encaminhado'];
const PROC_PRI = { 1: ['CRÍTICO', 'red'], 2: ['ALTO', 'warn'], 3: ['MÉDIO', 'mid'], 4: ['BAIXO', 'mute'] };

const PROC_CATS = ['Risco de queda / corte', 'Árvore caída', 'Poda', 'Corte (sem risco)', 'Doação de mudas',
  'Doação de terra / material', 'Paisagismo / plantio', 'Roçada / limpeza', 'Parecer técnico (EIV)',
  'Termo de compromisso (TCA)', 'Compensação / anuência IAT', 'Acesso à informação (LAI)', 'Apoio a outra secretaria',
  'Fiscalização / denúncia', 'Ouvidoria', 'Administrativo / pagamento', 'Controle interno', 'Outros'];
const PROC_ORIGENS = ['Munícipe', 'Câmara', 'Secretaria', 'COCEL', 'Defesa Civil', 'MP', 'Ouvidoria', 'Anônimo', 'Instituição'];
const PROC_AREAS = ['Via pública', 'Praça / parque', 'Escola / CMEI', 'Prédio público', 'Particular urbano', 'Particular rural'];
const PROC_ALVOS = ['Rede elétrica', 'Residência', 'Via / trânsito', 'Pedestres', 'Escola / parquinho', 'Veículos'];
const PROC_REDE = ['Não', 'Só telefonia / fibra', 'Energia (baixa tensão)', 'Energia (média tensão)'];
const PROC_COMPET = ['DPVA', 'Horto', 'Defesa Civil', 'IAT', 'Limpeza Urbana', 'COCEL', 'Fiscalização', 'Proprietário', 'Outra secretaria'];
const PROC_EQUIPE = ['Deborah', 'Gian', 'Eduarda'];
const PROC_AGUARDA = ['Defesa Civil', 'IAT', 'COCEL', 'Requerente', 'Outra secretaria', 'Fiscalização', 'Limpeza Urbana', 'Empresa terceirizada'];
const PROC_CONCL = ['Deferido poda', 'Deferido corte', 'Deferido poda e corte', 'Indeferido', 'Orientar IAT', 'Encaminhar à Defesa Civil', 'Encaminhar a outro setor'];
const PROC_RESP = ['Ofício', 'Despacho no IPM', 'E-mail', 'WhatsApp', 'Telefone'];
const PROC_MOTIVOS = ['Atendido', 'Indeferido', 'Duplicado', 'Sem retorno do requerente', 'Não é competência', 'Perdeu o objeto'];
const PROC_NIVEIS_DC = ['R1 (baixo)', 'R2 (médio)', 'R3 (alto)', 'R4 (muito alto / iminente)'];

// colunas lidas para a lista/cache (sem ipm_movs, que é pesado e só aparece na ficha)
const PROC_COLS = 'id,protocolo,numero,ano,cod_verificador,data_abertura,previsao_ipm,subassunto_cod,subassunto,situacao_ipm,fluxo_ipm,' +
  'cc_atual_ipm,usuario_atual_ipm,na_caixa_ipm,ultima_sinc_ipm,ipm_anexos,pedido,requerente_nome,origem,vereador,documento_origem,' +
  'telefone_contato,categoria,resumo,endereco,bairro,ponto_ref,lat,lng,area,alvos,rede_eletrica,qtd_arvores,especies,status_interno,' +
  'prioridade,prioridade_motivo,responsavel,competencia,aguardando,aguardando_desde,prazo_interno,prazo_legal,principal_protocolo,' +
  'relacionados,vistoria_agendada,vistoria_tecnico,laudo_dc_nivel,laudo_dc_autoriza,laudo_dc_data,conclusao,execucao_tipo,execucao_ref,' +
  'executado_em,resposta_tipo,resposta_data,resposta_texto,encerrado_ipm,encerrado_ipm_em,motivo_encerramento,obs,fonte,atualizado_em,atualizado_por';

let procFiltro = 'abertos';
let procAtualId = null;
let procAcaoAtual = null;
let procVinculo = null;     // processo de onde saiu a ficha de risco

/* ── utilidades ── */
function cacheProc() { try { return JSON.parse(LS.get('cache_proc') || '[]'); } catch (e) { return []; } }
function setCacheProc(arr) { LS.set('cache_proc', JSON.stringify(arr)); }
function procPorId(id) { return cacheProc().find(p => p.id === id); }
function procEu() { return LS.get('proc_eu') || ''; }
function hojeISO() { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function procDias(iso) { if (!iso) return null; const t = new Date(String(iso).slice(0, 10) + 'T12:00:00'); return Math.floor((Date.now() - t) / 86400000); }
function procData(iso) { if (!iso) return ''; const s = String(iso).slice(0, 10).split('-'); return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : iso; }
function procAberto(p) { return !PROC_FECHADOS.includes(p.status_interno); }
function procBadgePri(n) { const x = PROC_PRI[n]; return x ? `<span class="badge ${x[1]}">${x[0]}</span>` : '<span class="badge mute">sem prioridade</span>'; }
function procEsc(s) { return escapeHtml(s == null ? '' : String(s)); }
function procOpts(lista, atual, vazio) {
  return (vazio !== false ? '<option value="">—</option>' : '') +
    lista.map(v => `<option value="${procEsc(v)}"${v === atual ? ' selected' : ''}>${procEsc(v)}</option>`).join('') +
    (atual && !lista.includes(atual) ? `<option value="${procEsc(atual)}" selected>${procEsc(atual)}</option>` : '');
}
function procEhCamaraOuLegal(p) { return ['Câmara', 'MP'].includes(p.origem) || p.categoria === 'Acesso à informação (LAI)'; }

/* ── sugestões (a triagem confirma) ── */
function procSugerirCategoria(p) {
  const t = `${p.subassunto || ''} ${p.pedido || ''} ${p.resumo || ''}`.toUpperCase();
  if (/ACESSO À INFORMAÇÃO|ACESSO A INFORMACAO/.test(t)) return 'Acesso à informação (LAI)';
  if (/IMPACTO DE VIZINHANÇA|\bEIV\b/.test(t)) return 'Parecer técnico (EIV)';
  if (/TERMO DE COMPROMISSO|\bTCA\b/.test(t)) return 'Termo de compromisso (TCA)';
  if (/COMPENSA/.test(t) && /MUDA|DOAÇÃO|IAT/.test(t)) return 'Compensação / anuência IAT';
  if (/CAÍDA|CAIU|TOMBAD/.test(t)) return 'Árvore caída';
  if (/DEFESA CIVIL|RISCO|QUEDA|INCLINA/.test(t)) return 'Risco de queda / corte';
  if (/DOAÇÃO DE ÁRVORES|MUDA/.test(t)) return 'Doação de mudas';
  if (/TERRA|MATERIAL VERDE|TRITURADO/.test(t)) return 'Doação de terra / material';
  if (/ROÇADA|ROCADA/.test(t)) return 'Roçada / limpeza';
  if (/DENÚNCIA|DENUNCIA|FISCALIZAÇÃO/.test(t)) return 'Fiscalização / denúncia';
  if (/PODA|GALHO/.test(t)) return 'Poda';
  if (/CORTE|SUPRESS|PINHEIRO|ARAUCÁRIA/.test(t)) return 'Corte (sem risco)';
  return '';
}
function procSugerirOrigem(p) {
  const t = `${p.requerente_nome || ''} ${p.subassunto || ''}`.toUpperCase();
  if (/CAMARA|CÂMARA|VEREADOR/.test(t)) return 'Câmara';
  if (/CAMPOLARGUENSE DE ENERGIA|COCEL/.test(t)) return 'COCEL';
  if (/ANÔNIMO|ANONIMO/.test(t)) return 'Anônimo';
  if (/SECRETARIA/.test(t)) return 'Secretaria';
  if (/ESCOLA|APMF|ASSOCIA|COLÉGIO|COLEGIO|CMEI|UNIÃO/.test(t)) return 'Instituição';
  return 'Munícipe';
}
function procSugerirPrioridade(p) {
  const cat = p.categoria || '', alvos = p.alvos || [], dias = procDias(p.data_abertura) || 0;
  if (p.laudo_dc_autoriza) return [1, 'Defesa Civil autorizou o corte'];
  if (cat === 'Árvore caída') return [1, 'Árvore caída'];
  if (p.prazo_legal && p.prazo_legal < hojeISO()) return [1, 'Prazo legal vencido'];
  if (/Risco/.test(cat) && alvos.includes('Escola / parquinho')) return [1, 'Risco em escola / parquinho'];
  if (/^R4/.test(p.laudo_dc_nivel || '')) return [1, 'Risco iminente (laudo DC)'];
  if (cat === 'Acesso à informação (LAI)') return [2, 'Prazo legal da LAI'];
  if (/Risco/.test(cat)) return [2, 'Risco de queda sem laudo'];
  if (/^Energia/.test(p.rede_eletrica || '') || alvos.includes('Rede elétrica')) return [2, 'Rede de energia'];
  if (['Câmara', 'MP'].includes(p.origem)) return [2, 'Pedido de ' + p.origem];
  if (['Doação de mudas', 'Controle interno', 'Administrativo / pagamento'].includes(cat)) return [4, ''];
  if (dias > 60) return [2, `Aberto há ${dias} dias`];
  return [3, ''];
}

/* ── lista ── */
function abrirProcessos() { showPage('proc'); procMontarEu(); renderProcLista(); atualizarProcOnline(); }

function procMontarEu() {
  const s = document.getElementById('proc-eu');
  s.innerHTML = '<option value="">Eu sou… (para o filtro "Meus")</option>' + PROC_EQUIPE.map(n => `<option${n === procEu() ? ' selected' : ''}>${n}</option>`).join('');
}
function procSetEu(v) { LS.set('proc_eu', v); renderProcLista(); }
function procSetFiltro(f) {
  procFiltro = f;
  document.querySelectorAll('#proc-filtros .chip').forEach(c => c.classList.toggle('on-green', c.dataset.f === f));
  renderProcLista();
}

function procPassaFiltro(p) {
  const hoje = hojeISO();
  switch (procFiltro) {
    case 'abertos': return procAberto(p);
    case 'meus': return procAberto(p) && procEu() && p.responsavel === procEu();
    case 'criticos': return procAberto(p) && p.prioridade && p.prioridade <= 2;
    case 'triagem': return p.status_interno === 'recebido';
    case 'aguardando': return p.status_interno === 'aguardando';
    case 'vistoria': return p.status_interno === 'vistoria_agendada' && (!p.vistoria_agendada || p.vistoria_agendada <= hoje);
    case 'camara': return procAberto(p) && ['Câmara', 'MP'].includes(p.origem);
    case 'vencidos': return procAberto(p) && ((p.prazo_legal && p.prazo_legal < hoje) || (p.prazo_interno && p.prazo_interno < hoje));
    case 'ipm': return p.status_interno === 'encerrado' && !p.encerrado_ipm;
    case 'fechados': return !procAberto(p);
    default: return true;
  }
}

function renderProcLista() {
  const busca = (document.getElementById('proc-busca').value || '').toLowerCase().trim();
  let arr = cacheProc().filter(procPassaFiltro);
  if (busca) arr = arr.filter(p => `${p.protocolo} ${p.resumo || ''} ${p.pedido || ''} ${p.endereco || ''} ${p.bairro || ''} ${p.requerente_nome || ''} ${p.vereador || ''}`.toLowerCase().includes(busca));
  arr.sort((a, b) => (a.prioridade || 9) - (b.prioridade || 9) || (procDias(b.data_abertura) || 0) - (procDias(a.data_abertura) || 0));
  const el = document.getElementById('proc-lista');
  const total = cacheProc().length;
  document.getElementById('proc-contagem').textContent = total ? `${arr.length} de ${total} processos` : '';
  if (!total) { el.innerHTML = '<div class="empty">Nenhum processo ainda. Conecte-se ou importe o JSON do IPM.</div>'; return; }
  if (!arr.length) { el.innerHTML = '<div class="empty">Nada neste filtro.</div>'; return; }
  const LIM = 150;
  el.innerHTML = arr.slice(0, LIM).map(p => {
    const dias = procDias(p.data_abertura);
    const extra = [];
    if (p.status_interno === 'aguardando' && p.aguardando) extra.push(`aguardando ${p.aguardando}${p.aguardando_desde ? ' há ' + procDias(p.aguardando_desde) + ' d' : ''}`);
    if (p.status_interno === 'vistoria_agendada' && p.vistoria_agendada) extra.push('vistoria ' + procData(p.vistoria_agendada));
    if (p.status_interno === 'encerrado' && !p.encerrado_ipm) extra.push('⚠️ falta encerrar no IPM');
    if (p.na_caixa_ipm === false && procAberto(p)) extra.push('saiu da caixa no IPM');
    return `
    <div class="list-item" onclick="abrirProcFicha('${p.id}')">
      <div class="li-main">
        <div class="li-title">${procEsc(p.protocolo)} ${procBadgePri(p.prioridade)}</div>
        <div class="li-sub" style="color:var(--text-primary)">${procEsc(p.resumo || p.categoria || p.subassunto || '(sem resumo)')}</div>
        <div class="li-sub">${procEsc(PROC_STATUS[p.status_interno] || p.status_interno)}${p.responsavel ? ' · ' + procEsc(p.responsavel) : ''}${dias != null ? ' · ' + dias + ' d' : ''}${extra.length ? ' · ' + procEsc(extra.join(' · ')) : ''}</div>
      </div>
    </div>`;
  }).join('') + (arr.length > LIM ? `<div class="empty">Mostrando ${LIM} de ${arr.length}. Use a busca ou os filtros.</div>` : '');
}

async function atualizarProcOnline() {
  atualizarHomeProc();
  if (!sessionValida() || !navigator.onLine) return;
  try {
    const rows = (await sbSelect('processos', 'select=' + PROC_COLS + '&limit=5000')) || [];
    // reaplica o que ainda está na fila (o servidor ainda não tem)
    const pend = (await idbAll('fila')).filter(it => it.tabela === 'processos').sort((a, b) => a.criado_em.localeCompare(b.criado_em));
    for (const it of pend) {
      if (it.tipo === 'update') { const alvo = rows.find(x => 'eq.' + x.id === it.filter.id); if (alvo) Object.assign(alvo, it.patch); }
      if (it.tipo === 'insert' && !rows.some(x => x.id === it.dados.id)) rows.push(it.dados);
    }
    setCacheProc(rows);
    if (document.getElementById('page-proc').classList.contains('active')) renderProcLista();
    atualizarHomeProc();
  } catch (e) { console.warn('processos online:', e.message); }
}

function atualizarHomeProc() {
  const el = document.getElementById('home-proc-desc'); if (!el) return;
  const ab = cacheProc().filter(procAberto);
  if (!ab.length) { el.textContent = 'Triagem e acompanhamento dos processos do IPM'; return; }
  const crit = ab.filter(p => p.prioridade === 1).length, tri = ab.filter(p => p.status_interno === 'recebido').length;
  el.textContent = `${ab.length} abertos` + (crit ? ` · 🔴 ${crit} críticos` : '') + (tri ? ` · ${tri} para triar` : '');
}

/* ── gravação: patch + evento, pela fila ── */
async function procAtualizar(p, patch, evento) {
  patch.atualizado_em = agora(); patch.atualizado_por = userEmail || null;
  const de = p.status_interno;
  await enqueue({ tipo: 'update', tabela: 'processos', filter: { id: 'eq.' + p.id }, patch });
  const ev = {
    id: uuid(), processo_id: p.id, protocolo: p.protocolo,
    tipo: evento.tipo || 'status', de_status: de, para_status: patch.status_interno || de,
    texto: evento.texto || null, criado_em: agora(), criado_por: userEmail
  };
  await enqueue({ tipo: 'insert', tabela: 'processo_eventos', dados: ev });
  const arr = cacheProc(); const i = arr.findIndex(x => x.id === p.id);
  if (i >= 0) { Object.assign(arr[i], patch); setCacheProc(arr); }
  const evs = procEventosLocais(); (evs[p.id] = evs[p.id] || []).push(ev); LS.set('proc_ev_local', JSON.stringify(evs));
}
function procEventosLocais() { try { return JSON.parse(LS.get('proc_ev_local') || '{}'); } catch (e) { return {}; } }

/* ── ficha ── */
async function abrirProcFicha(id) {
  procAtualId = id;
  showPage('proc-ficha');
  const p = procPorId(id);
  if (!p) { document.getElementById('proc-ficha-corpo').innerHTML = '<div class="empty">Processo não encontrado.</div>'; return; }
  renderProcFicha(p, null, null);
  if (!sessionValida() || !navigator.onLine) return;
  try {
    const [full, evs] = await Promise.all([
      sbSelect('processos', 'select=ipm_movs&id=eq.' + id),
      sbSelect('processo_eventos', 'select=*&processo_id=eq.' + id + '&order=criado_em.asc')
    ]);
    let os = [];
    try { os = (await sbSelect('os_solicitacoes', 'select=id,status,tipo_servico,trabalho,criado_em&processo_id=eq.' + id)) || []; } catch (e) { /* sem coluna ainda */ }
    if (procAtualId !== id) return;
    // eventos locais que já chegaram ao servidor saem da lista local
    const loc = procEventosLocais();
    if (loc[id]) { loc[id] = loc[id].filter(e => !(evs || []).some(x => x.id === e.id)); LS.set('proc_ev_local', JSON.stringify(loc)); }
    renderProcFicha(procPorId(id), { movs: full && full[0] ? full[0].ipm_movs : null, eventos: evs || [], os }, null);
  } catch (e) { console.warn('ficha processo:', e.message); }
}

function procKV(pares) {
  const linhas = pares.filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length));
  return linhas.length ? `<dl class="kv">${linhas.map(([k, v]) => `<dt>${procEsc(k)}</dt><dd>${Array.isArray(v) ? procEsc(v.join(', ')) : (typeof v === 'object' ? v.html : procEsc(v))}</dd>`).join('')}</dl>` : '<div class="page-sub" style="margin:0">—</div>';
}

const PROC_ACOES_POR_STATUS = {
  recebido: ['triar', 'duplicado', 'encaminhar'],
  triado: ['agendar', 'vistoriar', 'os', 'execucao', 'aguardar', 'responder', 'encerrar', 'encaminhar', 'duplicado'],
  aguardando: ['retomar', 'responder', 'encerrar'],
  vistoria_agendada: ['vistoriar', 'vistoria', 'aguardar'],
  vistoriado: ['os', 'execucao', 'responder', 'aguardar', 'encerrar'],
  em_execucao: ['executado', 'aguardar'],
  executado: ['responder', 'encerrar'],
  respondido: ['encerrar'],
  encerrado: ['reabrir', 'ipm'], duplicado: ['reabrir'], encaminhado: ['reabrir']
};
const PROC_ACAO_LBL = {
  triar: '🧭 Triar', agendar: '📅 Agendar vistoria', vistoriar: '🌳 Vistoriar (ficha)', vistoria: '✔️ Registrar vistoria',
  os: '📄 Mandar para OS', execucao: '▶️ Iniciar execução', executado: '✅ Registrar execução', aguardar: '⏳ Aguardar terceiro',
  retomar: '↩️ Retomar', responder: '✉️ Responder', encerrar: '🔒 Encerrar', ipm: '🔒 Encerrei no IPM', encaminhar: '➡️ Encaminhar',
  duplicado: '🔁 Duplicado de…', reabrir: '♻️ Reabrir', nota: '📝 Anotação', editar: '✏️ Editar triagem'
};

function renderProcFicha(p, online) {
  const dias = procDias(p.data_abertura);
  const sug = procSugerirPrioridade(p);
  let acoes = (PROC_ACOES_POR_STATUS[p.status_interno] || []).slice();
  if (p.status_interno === 'encerrado' && p.encerrado_ipm) acoes = acoes.filter(a => a !== 'ipm');
  // corte já autorizado pela Defesa Civil (ou vistoria deferida): o próximo passo é executar
  if ((p.laudo_dc_autoriza || /^Deferido/.test(p.conclusao || '')) && acoes.includes('os')) acoes = ['os'].concat(acoes.filter(a => a !== 'os'));
  // pedido de Câmara/MP/LAI executado: o próximo passo é responder
  if (p.status_interno === 'executado' && !procEhCamaraOuLegal(p)) acoes = ['encerrar', 'responder'];
  const extras = ['nota'].concat(p.status_interno !== 'recebido' ? ['editar'] : []);
  const btn = (a, i) => `<button class="btn ${i === 0 ? 'btn-primary' : ''}" onclick="procAbrirAcao('${a}')">${PROC_ACAO_LBL[a]}</button>`;

  const avisos = [];
  if (p.status_interno === 'encerrado' && !p.encerrado_ipm) avisos.push('Encerrado aqui, mas falta encerrar no IPM.');
  if (p.status_interno === 'encerrado' && p.na_caixa_ipm) avisos.push('A última importação ainda viu este processo ABERTO no IPM.');
  if (p.na_caixa_ipm === false && procAberto(p)) avisos.push(`Saiu da caixa no IPM (estava com ${p.usuario_atual_ipm || '?'}). Confira se foi tramitado ou encerrado.`);
  if (p.prazo_legal && p.prazo_legal < hojeISO() && procAberto(p)) avisos.push('Prazo legal vencido em ' + procData(p.prazo_legal) + '.');
  if (procAberto(p) && p.prioridade && sug[0] < p.prioridade) avisos.push(`As regras sugerem ${PROC_PRI[sug[0]][0]} (${sug[1]}). Revise na triagem.`);

  const duplic = cacheProc().filter(x => x.principal_protocolo === p.protocolo);
  const fichas = (typeof cacheRisco === 'function' ? cacheRisco() : []).filter(r => (r.n_processo || '').replace(/\s/g, '') === p.protocolo);
  const evs = ((online && online.eventos) || []).concat((procEventosLocais()[p.id] || []).filter(e => !((online && online.eventos) || []).some(x => x.id === e.id)));
  const movs = online && online.movs;

  document.getElementById('proc-ficha-corpo').innerHTML = `
    <div class="sticky-lev">
      <div>
        <div class="sl-rua">Processo ${procEsc(p.protocolo)}</div>
        <div class="sl-sub">${procEsc(p.categoria || p.subassunto || '')}${dias != null ? ' · aberto há ' + dias + ' dias' : ''}</div>
      </div>
      <div class="sl-badge">${procEsc(PROC_STATUS[p.status_interno] || p.status_interno)}</div>
    </div>
    ${avisos.map(a => `<div class="proc-aviso">${procEsc(a)}</div>`).join('')}

    <div class="card">
      <div class="li-title" style="margin-bottom:10px">${procBadgePri(p.prioridade)} ${procEsc(p.prioridade_motivo || '')}</div>
      <div class="proc-acoes">${acoes.map(btn).join('')}</div>
      <div class="proc-acoes" style="margin-top:8px">${extras.map(a => `<button class="btn btn-sm" onclick="procAbrirAcao('${a}')">${PROC_ACAO_LBL[a]}</button>`).join('')}</div>
    </div>

    <div class="card">
      <div class="action-title" style="margin-bottom:8px">Demanda</div>
      ${procKV([
        ['Resumo', p.resumo], ['Pedido', p.pedido], ['Requerente', p.requerente_nome], ['Origem', p.origem],
        ['Vereador', p.vereador], ['Documento', p.documento_origem], ['Telefone', p.telefone_contato],
        ['Endereço', p.endereco ? { html: procEsc([p.endereco, p.bairro].filter(Boolean).join(' · ')) + (p.lat ? ` <a href="https://www.google.com/maps?q=${p.lat},${p.lng}" target="_blank" rel="noopener">📍 mapa</a>` : ` <a href="https://www.google.com/maps/search/${encodeURIComponent((p.endereco || '') + ' ' + (p.bairro || '') + ' Campo Largo PR')}" target="_blank" rel="noopener">📍 buscar</a>`) } : null],
        ['Ponto de ref.', p.ponto_ref], ['Área', p.area], ['Alvos', p.alvos], ['Rede elétrica', p.rede_eletrica],
        ['Árvores', p.qtd_arvores], ['Espécies', p.especies]
      ])}
    </div>

    <div class="card">
      <div class="action-title" style="margin-bottom:8px">Andamento interno</div>
      ${procKV([
        ['Responsável', p.responsavel], ['Competência', p.competencia],
        ['Aguardando', p.aguardando ? p.aguardando + (p.aguardando_desde ? ' desde ' + procData(p.aguardando_desde) + ' (' + procDias(p.aguardando_desde) + ' d)' : '') : null],
        ['Prazo interno', procData(p.prazo_interno)], ['Prazo legal', procData(p.prazo_legal)],
        ['Vistoria', p.vistoria_agendada ? procData(p.vistoria_agendada) + (p.vistoria_tecnico ? ' · ' + p.vistoria_tecnico : '') : null],
        ['Laudo DC', p.laudo_dc_nivel || p.laudo_dc_autoriza ? [p.laudo_dc_nivel, p.laudo_dc_autoriza ? 'autoriza corte' : null, procData(p.laudo_dc_data)].filter(Boolean).join(' · ') : null],
        ['Conclusão', p.conclusao], ['Execução', [p.execucao_tipo, p.execucao_ref, procData(p.executado_em)].filter(Boolean).join(' · ')],
        ['Resposta', [p.resposta_tipo, procData(p.resposta_data)].filter(Boolean).join(' · ')], ['Texto da resposta', p.resposta_texto],
        ['Encerramento', [p.motivo_encerramento, p.encerrado_ipm ? 'encerrado no IPM ' + procData(p.encerrado_ipm_em) : (p.status_interno === 'encerrado' ? 'NÃO encerrado no IPM' : null)].filter(Boolean).join(' · ')],
        ['Duplicado de', p.principal_protocolo], ['Relacionados', p.relacionados], ['Observações', p.obs]
      ])}
    </div>

    <div class="card">
      <div class="action-title" style="margin-bottom:8px">Vínculos</div>
      ${procKV([
        ['Fichas de risco', fichas.map(f => `${f.tipo_ficha === 'campo' ? 'Ficha de campo' : 'Seitz'} · ${f.especie || ''} · ${procData(f.criado_em)}`)],
        ['Pedidos de OS', ((online && online.os) || []).map(o => `${o.tipo_servico || ''} · ${o.status} · ${procData(o.criado_em)}`)],
        ['Duplicados deste', duplic.map(d => d.protocolo)]
      ])}
    </div>

    <div class="card">
      <div class="action-title" style="margin-bottom:8px">Situação no IPM</div>
      ${procKV([
        ['Situação', [p.situacao_ipm, p.fluxo_ipm].filter(Boolean).join(' · ')],
        ['Com quem', [p.cc_atual_ipm, p.usuario_atual_ipm].filter(Boolean).join(' · ')],
        ['Na caixa', p.na_caixa_ipm == null ? null : (p.na_caixa_ipm ? 'sim' : 'não (saiu na última importação)')],
        ['Aberto em', procData(p.data_abertura)],
        ['Previsão IPM', p.previsao_ipm ? procData(p.previsao_ipm) + (p.previsao_ipm < hojeISO() ? ' (vencida)' : '') : null],
        ['Subassunto', [p.subassunto_cod, p.subassunto].filter(Boolean).join(' · ')],
        ['Cód. verificador', p.cod_verificador], ['Anexos no IPM', p.ipm_anexos],
        ['Última importação', p.ultima_sinc_ipm ? new Date(p.ultima_sinc_ipm).toLocaleString('pt-BR') : null], ['Fonte', p.fonte]
      ])}
      ${movs && movs.length ? `<details class="proc-movs"><summary>Linha do tempo do IPM (${movs.length})</summary>${movs.map(m => `
        <div class="proc-ev"><b>${procEsc(m.t)}</b> · ${procEsc((m.d || '').slice(0, 10))}${m.u ? ' · ' + procEsc(m.u) : ''}
          ${m.para ? `<div class="li-sub">→ ${procEsc(m.para)}</div>` : ''}${m.o ? `<div>${procEsc(m.o)}</div>` : ''}${m.a && m.a.length ? `<div class="li-sub">📎 ${procEsc(m.a.join(' · '))}</div>` : ''}</div>`).join('')}</details>` : ''}
    </div>

    <div class="card">
      <div class="action-title" style="margin-bottom:8px">Linha do tempo interna</div>
      ${evs.length ? evs.map(e => `<div class="proc-ev"><b>${procEsc(new Date(e.criado_em).toLocaleString('pt-BR'))}</b> · ${procEsc((e.criado_por || '').split('@')[0])}
        <div>${e.de_status !== e.para_status ? procEsc((PROC_STATUS[e.de_status] || e.de_status || '—') + ' → ' + (PROC_STATUS[e.para_status] || e.para_status)) + ' · ' : ''}${procEsc(e.texto || e.tipo)}</div></div>`).join('')
        : '<div class="page-sub" style="margin:0">' + (online ? 'Nenhum evento ainda.' : 'Conecte-se para ver o histórico.') + '</div>'}
    </div>

    <div class="btn-row"><button class="btn" onclick="abrirProcessos()">Voltar à lista</button></div>`;
}

/* ── triagem ── */
function procCampo(tipo, id, rotulo, valor, extra) {
  const v = valor == null ? '' : valor;
  if (tipo === 'select') return `<label>${rotulo}</label><select id="${id}">${procOpts(extra, v)}</select>`;
  if (tipo === 'textarea') return `<label>${rotulo}</label><textarea id="${id}" rows="3">${procEsc(v)}</textarea>`;
  if (tipo === 'date') return `<label>${rotulo}</label><input type="date" id="${id}" value="${procEsc(String(v).slice(0, 10))}">`;
  if (tipo === 'number') return `<label>${rotulo}</label><input type="number" id="${id}" inputmode="numeric" value="${procEsc(v)}">`;
  if (tipo === 'chips') return `<label>${rotulo}</label><div class="chips" id="${id}">${extra.map(o => `<span class="chip${(v || []).includes(o) ? ' on' : ''}" data-v="${procEsc(o)}" onclick="this.classList.toggle('on')">${procEsc(o)}</span>`).join('')}</div>`;
  if (tipo === 'check') return `<div class="chips" style="margin-top:12px"><span class="chip${v ? ' on' : ''}" id="${id}" onclick="this.classList.toggle('on')">${rotulo}</span></div>`;
  return `<label>${rotulo}</label><input type="text" id="${id}" value="${procEsc(v)}"${extra ? ` placeholder="${procEsc(extra)}"` : ''}>`;
}
function procLer(tipo, id) {
  const el = document.getElementById(id); if (!el) return undefined;
  if (tipo === 'chips') return [...el.querySelectorAll('.chip.on')].map(c => c.dataset.v);
  if (tipo === 'check') return el.classList.contains('on');
  if (tipo === 'number') { const n = parseInt(el.value, 10); return isNaN(n) ? null : n; }
  return (el.value || '').trim() || null;
}

const PROC_TRIAGEM = [
  ['select', 'categoria', 'Categoria', PROC_CATS], ['text', 'resumo', 'Resumo (uma frase)', 'Ex.: pinheiro inclinado sobre casas'],
  ['select', 'origem', 'Origem', PROC_ORIGENS], ['text', 'vereador', 'Vereador (se Câmara)'], ['text', 'documento_origem', 'Documento de origem', 'Ofício / requerimento nº'],
  ['text', 'endereco', 'Endereço', 'Rua, nº'], ['text', 'bairro', 'Bairro'], ['text', 'ponto_ref', 'Ponto de referência'],
  ['select', 'area', 'Área', PROC_AREAS], ['chips', 'alvos', 'Alvos', PROC_ALVOS], ['select', 'rede_eletrica', 'Rede elétrica', PROC_REDE],
  ['select', 'responsavel', 'Responsável', PROC_EQUIPE], ['select', 'competencia', 'Competência', PROC_COMPET],
  ['select', 'laudo_dc_nivel', 'Laudo da Defesa Civil: nível', PROC_NIVEIS_DC], ['check', 'laudo_dc_autoriza', 'Defesa Civil autorizou o corte'],
  ['date', 'laudo_dc_data', 'Data do laudo'], ['date', 'prazo_interno', 'Prazo interno'], ['date', 'prazo_legal', 'Prazo legal'],
  ['text', 'telefone_contato', 'Telefone de contato'], ['text', 'relacionados', 'Processos relacionados', 'Separe por vírgula'],
  ['textarea', 'obs', 'Observações']
];

function procAbrirTriagem() {
  const p = procPorId(procAtualId); if (!p) return;
  const base = Object.assign({}, p);
  if (!base.categoria) base.categoria = procSugerirCategoria(p);
  if (!base.origem) base.origem = procSugerirOrigem(p);
  if (!base.responsavel && procEu()) base.responsavel = procEu();
  if (!base.prazo_legal && base.categoria === 'Acesso à informação (LAI)' && p.data_abertura) {
    const d = new Date(String(p.data_abertura).slice(0, 10) + 'T12:00:00'); d.setDate(d.getDate() + 20); base.prazo_legal = d.toISOString().slice(0, 10);
  }
  if (Array.isArray(base.relacionados)) base.relacionados = base.relacionados.join(', ');
  const sug = procSugerirPrioridade(base);
  showPage('proc-acao');
  document.getElementById('proc-acao-titulo').textContent = 'Triagem · ' + p.protocolo;
  document.getElementById('proc-acao-sub').textContent = (p.pedido || p.subassunto || '').slice(0, 300);
  document.getElementById('proc-acao-campos').innerHTML =
    PROC_TRIAGEM.map(([t, k, r, x]) => procCampo(t, 'pt_' + k, r, base[k], x)).join('') +
    `<label>Prioridade</label><select id="pt_prioridade">${[1, 2, 3, 4].map(n => `<option value="${n}"${(base.prioridade || sug[0]) === n ? ' selected' : ''}>${PROC_PRI[n][0]}</option>`).join('')}</select>
     <div class="calc-box" id="pt_sug">Sugestão das regras: <b>${PROC_PRI[sug[0]][0]}</b>${sug[1] ? ' — ' + procEsc(sug[1]) : ''} <button class="btn btn-sm" style="margin-left:6px" onclick="procRecalcSug()">recalcular</button></div>
     <label>Motivo da prioridade</label><input type="text" id="pt_prioridade_motivo" value="${procEsc(base.prioridade_motivo || sug[1] || '')}">`;
  procAcaoAtual = 'triar';
  window.scrollTo(0, 0);
}
function procLerTriagem() {
  const o = {};
  PROC_TRIAGEM.forEach(([t, k]) => { o[k] = procLer(t, 'pt_' + k); });
  o.relacionados = o.relacionados ? o.relacionados.split(/[,;\s]+/).filter(Boolean) : null;
  o.prioridade = parseInt(document.getElementById('pt_prioridade').value, 10) || null;
  o.prioridade_motivo = procLer('text', 'pt_prioridade_motivo');
  return o;
}
function procRecalcSug() {
  const p = Object.assign({}, procPorId(procAtualId), procLerTriagem());
  const s = procSugerirPrioridade(p);
  document.getElementById('pt_prioridade').value = s[0];
  if (s[1]) document.getElementById('pt_prioridade_motivo').value = s[1];
  document.getElementById('pt_sug').firstChild.textContent = 'Sugestão das regras: ';
  document.getElementById('pt_sug').querySelector('b').textContent = PROC_PRI[s[0]][0] + (s[1] ? ' — ' + s[1] : '');
}

/* ── ações ── */
const PROC_ACOES = {
  agendar: { titulo: 'Agendar vistoria', campos: [['date', 'vistoria_agendada', 'Data da vistoria'], ['select', 'vistoria_tecnico', 'Técnico', PROC_EQUIPE]], status: 'vistoria_agendada', req: ['vistoria_agendada'] },
  vistoria: { titulo: 'Registrar vistoria', campos: [['select', 'conclusao', 'Conclusão', PROC_CONCL], ['number', 'qtd_arvores', 'Nº de árvores'], ['text', 'especies', 'Espécies'], ['textarea', '_texto', 'Observações da vistoria']], status: 'vistoriado', req: ['conclusao'] },
  os: { titulo: 'Mandar para OS', sub: 'Cria um pedido no Emitir OS (entra na próxima OS).', campos: [['select', '_tipo_servico', 'Tipo de serviço', ['Poda/Corte', 'Jardinagem', 'Arborização']], ['text', '_trabalho', 'Trabalho a ser realizado'], ['text', '_endereco', 'Endereço'], ['text', '_ponto', 'Ponto de referência']], status: 'em_execucao', req: ['_tipo_servico', '_trabalho', '_endereco'] },
  execucao: { titulo: 'Iniciar execução', campos: [['select', 'execucao_tipo', 'Tipo', ['Doação de mudas', 'Documento (parecer/ofício/TC)', 'OS', 'Outro']], ['text', 'execucao_ref', 'Referência', 'Mudas separadas, nº do parecer…']], status: 'em_execucao', req: ['execucao_tipo'] },
  executado: { titulo: 'Registrar execução', campos: [['date', 'executado_em', 'Executado em'], ['text', 'execucao_ref', 'Referência', 'OS nº, mudas entregues, parecer assinado…'], ['textarea', '_texto', 'Observações']], status: 'executado', req: ['executado_em'] },
  aguardar: { titulo: 'Aguardar terceiro', campos: [['select', 'aguardando', 'Aguardando quem', PROC_AGUARDA], ['textarea', '_texto', 'O que foi pedido']], status: 'aguardando', req: ['aguardando'] },
  retomar: { titulo: 'Retomar', campos: [['textarea', '_texto', 'O que chegou / o que mudou']], status: '_retomar' },
  responder: { titulo: 'Responder', campos: [['select', 'resposta_tipo', 'Como', PROC_RESP], ['date', 'resposta_data', 'Data'], ['textarea', 'resposta_texto', 'Resposta (resumo)']], status: 'respondido', req: ['resposta_tipo', 'resposta_data'] },
  encerrar: { titulo: 'Encerrar', campos: [['select', 'motivo_encerramento', 'Motivo', PROC_MOTIVOS], ['check', 'encerrado_ipm', 'Encerrei também no IPM'], ['date', 'encerrado_ipm_em', 'Data do encerramento no IPM'], ['textarea', '_texto', 'Observações']], status: 'encerrado', req: ['motivo_encerramento'] },
  ipm: { titulo: 'Encerrei no IPM', campos: [['date', 'encerrado_ipm_em', 'Data do encerramento no IPM']], status: null, fixo: { encerrado_ipm: true }, req: ['encerrado_ipm_em'] },
  encaminhar: { titulo: 'Encaminhar (não é competência)', campos: [['select', 'competencia', 'Para quem', PROC_COMPET], ['textarea', '_texto', 'Motivo']], status: 'encaminhado', req: ['competencia'] },
  duplicado: { titulo: 'Duplicado de…', campos: [['text', 'principal_protocolo', 'Protocolo principal', 'NNNNN/AAAA'], ['textarea', '_texto', 'Observação']], status: 'duplicado', fixo: { motivo_encerramento: 'Duplicado' }, req: ['principal_protocolo'] },
  reabrir: { titulo: 'Reabrir', campos: [['textarea', '_texto', 'Por quê']], status: 'triado', req: ['_texto'] },
  nota: { titulo: 'Anotação', campos: [['textarea', '_texto', 'Anotação']], status: null, tipoEv: 'nota', req: ['_texto'] }
};

function procAbrirAcao(a) {
  if (a === 'triar' || a === 'editar') return procAbrirTriagem();
  if (a === 'vistoriar') return procVistoriar();
  const p = procPorId(procAtualId); const cfg = PROC_ACOES[a]; if (!p || !cfg) return;
  procAcaoAtual = a;
  const pre = {
    _trabalho: p.resumo || '', _endereco: [p.endereco, p.bairro].filter(Boolean).join(', '), _ponto: p.ponto_ref || '',
    _tipo_servico: /Paisagismo/.test(p.categoria || '') ? 'Jardinagem' : 'Poda/Corte',
    resposta_data: hojeISO(), executado_em: hojeISO(), encerrado_ipm_em: hojeISO(), encerrado_ipm: true
  };
  showPage('proc-acao');
  document.getElementById('proc-acao-titulo').textContent = cfg.titulo + ' · ' + p.protocolo;
  document.getElementById('proc-acao-sub').textContent = cfg.sub || (p.resumo || p.pedido || '').slice(0, 200);
  document.getElementById('proc-acao-campos').innerHTML = cfg.campos.map(([t, k, r, x]) => procCampo(t, 'pa_' + k, r, p[k] != null && !k.startsWith('_') ? p[k] : pre[k], x)).join('');
  window.scrollTo(0, 0);
}

async function procSalvarAcao() {
  const p = procPorId(procAtualId); if (!p) return;
  if (procAcaoAtual === 'triar') {
    const o = procLerTriagem();
    if (!o.categoria) return showToast('Escolha a categoria.', 'error');
    if (!o.responsavel) return showToast('Escolha o responsável.', 'error');
    if (o.prioridade === 1 && !o.prioridade_motivo) return showToast('Diga o motivo da prioridade CRÍTICA.', 'error');
    const patch = Object.assign({}, o);
    if (p.status_interno === 'recebido') patch.status_interno = 'triado';
    await procAtualizar(p, patch, { tipo: 'triagem', texto: `Triagem: ${o.categoria} · ${PROC_PRI[o.prioridade][0]} · ${o.responsavel}` });
    showToast('Triagem salva.', 'success');
    return abrirProcFicha(p.id);
  }
  const cfg = PROC_ACOES[procAcaoAtual]; if (!cfg) return;
  const v = {};
  cfg.campos.forEach(([t, k]) => { v[k] = procLer(t, 'pa_' + k); });
  for (const k of (cfg.req || [])) if (v[k] === null || v[k] === undefined || v[k] === '') return showToast('Preencha: ' + cfg.campos.find(c => c[1] === k)[2], 'error');
  if (procAcaoAtual === 'encerrar' && procEhCamaraOuLegal(p) && !p.resposta_data && !['Duplicado', 'Não é competência'].includes(v.motivo_encerramento))
    return showToast('Pedido de Câmara, MP ou LAI: registre a resposta antes de encerrar.', 'error');
  if (procAcaoAtual === 'duplicado') v.principal_protocolo = procNormProt(v.principal_protocolo);

  const patch = Object.assign({}, cfg.fixo || {});
  Object.entries(v).forEach(([k, val]) => { if (!k.startsWith('_')) patch[k] = val; });
  let status = cfg.status;
  if (status === '_retomar') status = p.conclusao ? 'vistoriado' : 'triado';
  if (status) patch.status_interno = status;
  if (procAcaoAtual === 'aguardar') patch.aguardando_desde = hojeISO();
  if (procAcaoAtual === 'retomar') { patch.aguardando = null; patch.aguardando_desde = null; }
  if (procAcaoAtual === 'encerrar' && !v.encerrado_ipm) patch.encerrado_ipm_em = null;
  if (procAcaoAtual === 'reabrir') { patch.encerrado_ipm = false; patch.encerrado_ipm_em = null; patch.motivo_encerramento = null; }

  if (procAcaoAtual === 'os') {
    patch.execucao_tipo = 'OS'; patch.execucao_ref = 'Pedido no Emitir OS';
    await enqueue({ tipo: 'insert', tabela: 'os_solicitacoes', dados: {
      id: uuid(), n_processo: p.protocolo, processo_id: p.id, endereco: v._endereco,
      data_entrada: p.data_abertura ? String(p.data_abertura).slice(0, 10) : hojeISO(),
      ponto_referencia: v._ponto, trabalho: v._trabalho, tipo_servico: v._tipo_servico,
      prioridade: p.prioridade && p.prioridade <= 2 ? p.prioridade : null,
      lat: p.lat, lng: p.lng, geo_status: p.lat ? 'ok' : 'pendente', status: 'aberta', origem: 'processo', criado_por: userEmail
    } });
  }
  const resumoAcao = {
    agendar: `Vistoria agendada para ${procData(v.vistoria_agendada)}${v.vistoria_tecnico ? ' (' + v.vistoria_tecnico + ')' : ''}`,
    vistoria: `Vistoria: ${v.conclusao}`, os: `Pedido de OS (${v._tipo_servico}): ${v._trabalho}`,
    execucao: `Execução: ${v.execucao_tipo}${v.execucao_ref ? ' · ' + v.execucao_ref : ''}`,
    executado: `Executado em ${procData(v.executado_em)}${v.execucao_ref ? ' · ' + v.execucao_ref : ''}`,
    aguardar: `Aguardando ${v.aguardando}`, responder: `Resposta por ${v.resposta_tipo} em ${procData(v.resposta_data)}`,
    encerrar: `Encerrado: ${v.motivo_encerramento}${v.encerrado_ipm ? ' (também no IPM)' : ' (falta no IPM)'}`,
    ipm: `Encerrado no IPM em ${procData(v.encerrado_ipm_em)}`, encaminhar: `Encaminhado para ${v.competencia}`,
    duplicado: `Duplicado de ${v.principal_protocolo}`, reabrir: 'Reaberto', retomar: 'Retomado', nota: ''
  }[procAcaoAtual];
  const texto = [resumoAcao, v._texto].filter(Boolean).join(' — ');
  await procAtualizar(p, patch, { tipo: cfg.tipoEv || 'status', texto });
  showToast('Registrado.', 'success');
  abrirProcFicha(p.id);
}

function procNormProt(s) {
  const m = String(s || '').match(/(\d{3,7})\s*[\/-]\s*(\d{2,4})/);
  if (!m) return (s || '').trim();
  const ano = m[2].length === 2 ? '20' + m[2] : m[2];
  return `${parseInt(m[1], 10)}/${ano}`;
}

/* ── vistoria pela ficha de risco do app ── */
function procVistoriar() {
  const p = procPorId(procAtualId); if (!p) return;
  const usar = confirm('Abrir a Ficha de Avaliação de Campo?\n\nOK = Ficha de campo · Cancelar = Avaliação Seitz');
  procVinculo = { id: p.id, protocolo: p.protocolo };
  const end = [p.endereco, p.bairro].filter(Boolean).join(', ');
  if (usar) { novaFichaCampo(); document.getElementById('fc-proc').value = p.protocolo; document.getElementById('fc-end').value = end; }
  else { novaAvaliacaoRisco(); document.getElementById('rk-proc').value = p.protocolo; document.getElementById('rk-end').value = end; }
}
// chamado pelo risco.js depois de salvar; devolve true se voltou para o processo
async function procAposFicha(dados) {
  if (!procVinculo || (dados.n_processo || '').replace(/\s/g, '') !== procVinculo.protocolo) { procVinculo = null; return false; }
  const p = procPorId(procVinculo.id); procVinculo = null;
  if (!p) return false;
  const patch = {};
  if (dados.lat && !p.lat) { patch.lat = dados.lat; patch.lng = dados.lng; }
  await procAtualizar(p, patch, { tipo: 'vinculo', texto: `${dados.tipo_ficha === 'campo' ? 'Ficha de campo' : 'Avaliação Seitz'} registrada (${dados.especie || ''})` });
  abrirProcFicha(p.id);
  return true;
}
function procVinculoId(nProc) { return procVinculo && (nProc || '').replace(/\s/g, '') === procVinculo.protocolo ? procVinculo.id : null; }

/* ── importação do JSON do IPM (catalogo_completo_*.json da extração) ── */
function procDataIPM(s, comHora) {
  const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}:\d{2}))?/);
  if (!m) return null;
  return comHora ? `${m[3]}-${m[2]}-${m[1]}T${m[4] || '00:00:00'}-03:00` : `${m[3]}-${m[2]}-${m[1]}`;
}
function procSemCodigo(s) { return String(s || '').replace(/^\s*\d+\s*-\s*/, '').trim(); }

// número e ano: extração da caixa ("Número" + "Ano") ou extração geral ("Número/Ano" = "129/2026")
function procNumAno(g, c) {
  if (g['Número'] && g['Ano']) return [parseInt(g['Número'], 10), parseInt(g['Ano'], 10)];
  const m = String(g['Número/Ano'] || c['Número/Ano'] || '').match(/(\d+)\s*\/\s*(\d{4})/);
  return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [NaN, NaN];
}
function procLinhaIPM(d) {
  const g = d.grade || {}, c = d.campos || {}, movs = d.movs || [];
  const [numero, ano] = procNumAno(g, c);
  const protocolo = `${numero}/${ano}`;
  const sub = String(c['Subassunto'] || g['Subassunto'] || '');
  const ab = movs.find(m => m.campos && m.campos['Observação de Abertura']);
  const primeiro = movs[0] && movs[0].campos ? movs[0].campos['Data do Movimento'] : null;
  return {
    protocolo, numero, ano,
    cod_verificador: c['Cód. Verificador'] || null,
    data_abertura: procDataIPM(/\d{2}:\d{2}/.test(g['Abertura'] || '') ? g['Abertura'] : (primeiro || g['Abertura']), true),
    ultimo_tramite_ipm: procDataIPM(g['Último Trâmite'], true),
    roteiro_ipm: c['Roteiro / Versão'] || null,
    servico_origem: c['Serviço Origem'] || null,
    previsao_ipm: procDataIPM(c['Previsão']),
    assunto: procSemCodigo(c['Assunto'] || g['Assunto']) || null,
    subassunto_cod: (sub.match(/^\s*(\d+)\s*-/) || [])[1] || null,
    subassunto: procSemCodigo(sub).replace(/\.$/, '') || null,
    situacao_ipm: c['Situação Atual'] || g['Situação'] || null,
    fluxo_ipm: g['Situação - Fluxo'] || null,
    cc_atual_ipm: g['Centro de Custo Atual'] || null,
    usuario_atual_ipm: g['Usuário Atual'] || null,
    na_caixa_ipm: true, ultima_sinc_ipm: agora(),
    pedido: ab ? ab.campos['Observação de Abertura'] : (g['Observação de Abertura (grade)'] || null),
    requerente_nome: procSemCodigo(c['Requerente'] || g['Requerente']) || null,
    ipm_anexos: movs.reduce((a, m) => a + (m.anexos || []).length, 0),
    ipm_movs: movs.map(m => {
      const k = m.campos || {};
      return {
        t: (m.titulo || '').replace(/^\d+\s*-\s*/, ''), d: k['Data do Movimento'] || null,
        u: k['Usuário'] || k['Origem Usuário'] || null,
        para: [k['Destino Centro de Custo'], k['Destino Usuário']].filter(Boolean).join(' · ') || null,
        o: [k['Observação de Abertura'] || k['Observação'], k['Parecer']].filter(x => x && !/^Sem Observação$/i.test(x)).join(' · ') || null,
        a: (m.anexos || []).map(x => x.nome)
      };
    })
  };
}

async function procImportar(input) {
  const file = input.files[0]; input.value = '';
  if (!file) return;
  const out = document.getElementById('proc-imp-res');
  if (!sessionValida() || !navigator.onLine) return showToast('A importação precisa de internet e login.', 'error');
  let dados;
  try { dados = JSON.parse(await file.text()); } catch (e) { return showToast('Arquivo não é um JSON válido.', 'error'); }
  if (!Array.isArray(dados) || !dados.length || !dados[0].grade) return showToast('Não parece o catalogo_completo_*.json da extração.', 'error');
  out.innerHTML = '<div class="empty">Importando…</div>';
  try {
    const linhas = dados.filter(d => d.ok !== false && d.grade).map(procLinhaIPM).filter(l => l.numero && l.ano);
    const antes = (await sbSelect('processos', 'select=id,protocolo,situacao_ipm,fluxo_ipm,usuario_atual_ipm,na_caixa_ipm,status_interno,encerrado_ipm&limit=5000')) || [];
    const mapa = Object.fromEntries(antes.map(r => [r.protocolo, r]));
    // dono da caixa importada = usuário atual mais comum
    const cont = {}; linhas.forEach(l => { if (l.usuario_atual_ipm) cont[l.usuario_atual_ipm] = (cont[l.usuario_atual_ipm] || 0) + 1; });
    // "saiu da caixa" só faz sentido quando o arquivo é a caixa de UMA pessoa (só abertos, quase todos com ela);
    // numa extração geral (várias pessoas, encerrados juntos) não se marca nada
    const topo = Object.entries(cont).sort((a, b) => b[1] - a[1])[0];
    const umaCaixa = topo && topo[1] >= linhas.length * 0.9 && !linhas.some(l => /encerrad|arquivad|cancelad/i.test(l.situacao_ipm || ''));
    const dono = umaCaixa ? topo[0] : null;

    const gravados = [];
    for (let i = 0; i < linhas.length; i += 40) {
      const r = await sbFetch('processos?on_conflict=protocolo&select=id,protocolo', {
        method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: JSON.stringify(linhas.slice(i, i + 40))
      });
      gravados.push(...(r || []));
    }
    const idDe = Object.fromEntries(gravados.map(r => [r.protocolo, r.id]));
    const eventos = [], novos = [], mudou = [], saiu = [], conflito = [];
    const ev = (protocolo, id, tipo, texto) => eventos.push({ id: uuid(), processo_id: id, protocolo, tipo, texto, criado_em: agora(), criado_por: userEmail });
    for (const l of linhas) {
      const a = mapa[l.protocolo], id = idDe[l.protocolo];
      if (!id) continue;
      if (!a) { novos.push(l.protocolo); ev(l.protocolo, id, 'importado', `Importado do IPM (${l.situacao_ipm || ''} · ${l.fluxo_ipm || ''})`); continue; }
      if (a.situacao_ipm !== l.situacao_ipm || a.fluxo_ipm !== l.fluxo_ipm || a.usuario_atual_ipm !== l.usuario_atual_ipm) {
        mudou.push(l.protocolo);
        ev(l.protocolo, id, 'ipm', `IPM: ${a.situacao_ipm || '—'} → ${l.situacao_ipm || '—'} · ${l.fluxo_ipm || ''}${a.usuario_atual_ipm !== l.usuario_atual_ipm ? ' · agora com ' + l.usuario_atual_ipm : ''}`);
      }
      if (PROC_FECHADOS.includes(a.status_interno)) conflito.push(l.protocolo);
    }
    const presentes = new Set(linhas.map(l => l.protocolo));
    for (const a of antes) {
      if (dono && a.na_caixa_ipm && a.usuario_atual_ipm === dono && !presentes.has(a.protocolo)) {
        saiu.push(a.protocolo);
        await sbUpdate('processos', { id: 'eq.' + a.id }, { na_caixa_ipm: false, atualizado_em: agora() });
        ev(a.protocolo, a.id, 'saiu_caixa', `Saiu da caixa de ${dono} no IPM (tramitado ou encerrado)`);
      }
    }
    for (let i = 0; i < eventos.length; i += 100) await sbFetch('processo_eventos', { method: 'POST', body: JSON.stringify(eventos.slice(i, i + 100)) });
    const lista = (t, arr) => arr.length ? `<div class="card"><div class="action-title">${t} (${arr.length})</div><div class="page-sub" style="margin:6px 0 0">${arr.map(procEsc).join(' · ')}</div></div>` : '';
    out.innerHTML = `<div class="calc-box">Importados <b>${linhas.length}</b> processos ${dono ? 'da caixa de ' + procEsc(dono) : '(extração geral, várias caixas)'}. Onde o IPM diz encerrado, o status interno acompanhou.</div>` +
      lista('Novos (vão para triagem)', novos) + lista('Mudaram no IPM', mudou) +
      lista('Saíram da caixa (tramitados ou encerrados)', saiu) + lista('⚠️ Encerrados no app, mas ainda abertos no IPM', conflito);
    await atualizarProcOnline();
    showToast('Importação concluída.', 'success');
  } catch (e) {
    out.innerHTML = `<div class="proc-aviso">Falhou: ${procEsc(e.message)}. Já rodou o processos.sql no Supabase?</div>`;
  }
}

window.addEventListener('DOMContentLoaded', atualizarHomeProc);
// a grade (processos.html) manda para cá: index.html#importar-ipm abre direto a importação
window.addEventListener('load', () => { if (location.hash === '#importar-ipm') setTimeout(() => showPage('proc-import'), 300); });

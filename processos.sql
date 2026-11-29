-- ================================================================
-- PROCESSOS — acompanhamento interno dos processos digitais (IPM)
--   O IPM continua sendo o sistema oficial: aqui ficam o ESPELHO da
--   situação no IPM (campos *_ipm, só a importação grava) e o
--   acompanhamento interno do departamento (status_interno, triagem,
--   vistoria, execução, resposta, encerramento).
--   Proposta completa: PROPOSTA_MODULO_PROCESSOS.md
--
-- COMO RODAR:
--   Supabase → SQL Editor → New query → cole tudo → RUN.
--   Rode DEPOIS do acesso_rls.sql (usa as funções de papel).
--   Seguro rodar de novo (usa "if not exists" / recria policies).
-- ================================================================

create table if not exists public.processos (
  id                  uuid primary key default gen_random_uuid(),
  protocolo           text not null unique,        -- "100436/2026"
  numero              int,
  ano                 int,

  -- espelho do IPM (gravado pela importação do JSON da extração)
  cod_verificador     text,
  data_abertura       timestamptz,
  previsao_ipm        date,
  assunto             text,
  subassunto_cod      text,
  subassunto          text,
  situacao_ipm        text,                        -- Em Análise | Tramitando | Processo Paralisado ...
  fluxo_ipm           text,                        -- Análise da Solicitação ...
  cc_atual_ipm        text,                        -- centro de custo atual
  usuario_atual_ipm   text,                        -- com quem está no IPM
  na_caixa_ipm        boolean,                     -- apareceu na última importação de quem está com ele
  ultima_sinc_ipm     timestamptz,
  ipm_movs            jsonb,                       -- linha do tempo do IPM (compacta)
  ipm_anexos          int,
  pedido              text,                        -- observação de abertura
  requerente_nome     text,                        -- LGPD: sem CPF/RG (o IPM já guarda)

  -- triagem
  origem              text,                        -- Munícipe | Câmara | Secretaria | COCEL | Defesa Civil | MP | Ouvidoria | Anônimo | Instituição
  vereador            text,
  documento_origem    text,                        -- Ofício 1.894/2026 · Req. 2.386/2026
  telefone_contato    text,
  categoria           text,
  resumo              text,
  endereco            text,
  bairro              text,
  ponto_ref           text,
  lat double precision, lng double precision,
  area                text,                        -- Via pública | Praça/parque | Escola/CMEI | Particular urbano | Particular rural
  alvos               jsonb,                       -- ["Rede elétrica","Residência",...]
  rede_eletrica       text,                        -- Não | Só telefonia/fibra | Energia (baixa) | Energia (média)
  qtd_arvores         int,
  especies            text,

  -- gestão interna
  status_interno      text not null default 'recebido',
  prioridade          int,                         -- 1 crítico · 2 alto · 3 médio · 4 baixo
  prioridade_motivo   text,
  responsavel         text,                        -- Deborah | Gian | Eduarda | ...
  competencia         text,                        -- DPVA | Horto | Defesa Civil | IAT | Limpeza Urbana | COCEL | Fiscalização | Proprietário
  aguardando          text,                        -- quem
  aguardando_desde    date,
  prazo_interno       date,
  prazo_legal         date,
  principal_protocolo text,                        -- se duplicado: protocolo do principal
  relacionados        jsonb,                       -- ["73079/2026", ...]

  -- vistoria
  vistoria_agendada   date,
  vistoria_tecnico    text,
  laudo_dc_nivel      text,                        -- R1 | R2 | R3 | R4
  laudo_dc_autoriza   boolean,
  laudo_dc_data       date,
  conclusao           text,                        -- Deferido poda | Deferido corte | Indeferido | Orientar IAT | Encaminhar

  -- execução / resposta / encerramento
  execucao_tipo       text,                        -- OS | Doação de mudas | Documento | Outro
  execucao_ref        text,                        -- nº da OS, do parecer, mudas...
  executado_em        date,
  resposta_tipo       text,                        -- Ofício | Despacho no IPM | E-mail | WhatsApp | Telefone
  resposta_data       date,
  resposta_texto      text,
  encerrado_ipm       boolean default false,
  encerrado_ipm_em    date,
  motivo_encerramento text,                        -- Atendido | Indeferido | Duplicado | Sem retorno do requerente | Não é competência

  obs                 text,
  fonte               text,                        -- ipm | planilha | manual
  atualizado_em       timestamptz default now(),
  atualizado_por      text,
  criado_em           timestamptz default now(),
  criado_por          text default (auth.jwt() ->> 'email')
);
create index if not exists idx_proc_status on public.processos(status_interno);
create index if not exists idx_proc_prior  on public.processos(prioridade);
create index if not exists idx_proc_resp   on public.processos(responsavel);

-- linha do tempo interna (cada ação do app grava um evento)
create table if not exists public.processo_eventos (
  id           uuid primary key,
  processo_id  uuid not null references public.processos(id) on delete cascade,
  protocolo    text,
  tipo         text not null,                      -- importado | triagem | status | nota | vinculo | saiu_caixa ...
  de_status    text,
  para_status  text,
  texto        text,
  criado_em    timestamptz default now(),
  criado_por   text default (auth.jwt() ->> 'email')
);
create index if not exists idx_proc_ev on public.processo_eventos(processo_id, criado_em);

-- vínculos: as fichas e OS passam a apontar para o processo
-- (o n_processo em texto continua, para o histórico)
do $$
declare t text;
begin
  foreach t in array array['arvores_risco','os_emergencial','horto_movimentos','os_solicitacoes'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I add column if not exists processo_id uuid', t);
    end if;
  end loop;
end $$;

-- RLS
--   processos: autorizado lê · coletor+ insere e ATUALIZA (a equipe toda
--   trabalha nos mesmos processos) · só editor/admin exclui
--   eventos: autorizado lê · coletor+ insere · só admin altera/exclui
do $$
declare p record;
begin
  for p in select policyname, tablename from pg_policies
           where schemaname = 'public' and tablename in ('processos','processo_eventos') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;
alter table public.processos enable row level security;
create policy "autorizados leem"   on public.processos for select to authenticated using (public.is_autorizado());
create policy "coletores inserem"  on public.processos for insert to authenticated with check (public.pode_coletar());
create policy "equipe atualiza"    on public.processos for update to authenticated using (public.pode_coletar()) with check (public.pode_coletar());
create policy "editores excluem"   on public.processos for delete to authenticated using (public.pode_editar_tudo());

alter table public.processo_eventos enable row level security;
create policy "autorizados leem"   on public.processo_eventos for select to authenticated using (public.is_autorizado());
create policy "coletores inserem"  on public.processo_eventos for insert to authenticated with check (public.pode_coletar());
create policy "admin altera"       on public.processo_eventos for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin exclui"       on public.processo_eventos for delete to authenticated using (public.is_admin());

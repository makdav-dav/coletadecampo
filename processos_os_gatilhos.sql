-- ================================================================
-- PROCESSOS × EMITIR OS — gatilhos no banco
--   Funciona venha a ação de qualquer app (Emitir OS, ColetaCampo,
--   painel), sem mudar o código deles:
--   1) solicitação com n_processo ganha o processo_id sozinha
--      (inclusive as recriadas pelo "Devolver", que não copiam o vínculo);
--   2) item entrou numa OS            → processo "Em execução" + evento;
--   3) baixa do item (ou do isolado)  → processo "Executado" + evento;
--      reabrir a baixa                → volta para "Em execução";
--      devolvido pela empresa         → evento (o pedido volta ao pool).
--   Status de processo já respondido/encerrado não é mexido: só ganha evento.
--
-- COMO RODAR: depois do processos.sql (e com o Emitir OS já instalado).
--   Supabase → SQL Editor → cole tudo → RUN. Seguro rodar de novo.
-- ================================================================

-- "082871-26", "82871 / 2026" → "82871/2026"
create or replace function public._proc_norm(s text) returns text
language sql immutable set search_path = public as $$
  select case when m is null then null
              else (m[1]::bigint)::text || '/' || case when length(m[2]) = 2 then '20' || m[2] else m[2] end end
  from (select regexp_match(coalesce(s, ''), '(\d{3,7})\s*[/-]\s*(\d{4}|\d{2})') as m) x
$$;

-- muda o status (se o processo ainda está em andamento) e grava o evento
create or replace function public._proc_registrar(
  p_proc uuid, p_para text, p_texto text, p_patch jsonb default '{}'::jsonb
) returns void
language plpgsql security definer set search_path = public as $$
declare v_de text; v_prot text; v_muda boolean;
begin
  select status_interno, protocolo into v_de, v_prot from public.processos where id = p_proc;
  if v_prot is null then return; end if;
  v_muda := p_para is not null
            and v_de not in ('respondido', 'encerrado', 'duplicado', 'encaminhado')
            and v_de <> p_para;
  update public.processos set
      status_interno = case when v_muda then p_para else status_interno end,
      execucao_tipo  = coalesce(p_patch ->> 'execucao_tipo', execucao_tipo),
      execucao_ref   = coalesce(p_patch ->> 'execucao_ref', execucao_ref),
      executado_em   = case when p_patch ? 'executado_em' then (p_patch ->> 'executado_em')::date else executado_em end,
      atualizado_em  = now(),
      atualizado_por = coalesce(auth.jwt() ->> 'email', 'gatilho')
    where id = p_proc;
  insert into public.processo_eventos (id, processo_id, protocolo, tipo, de_status, para_status, texto, criado_por)
  values (gen_random_uuid(), p_proc, v_prot, 'os', v_de, case when v_muda then p_para else v_de end, p_texto,
          coalesce(auth.jwt() ->> 'email', 'gatilho'));
end $$;

-- 1) vínculo automático pela coluna n_processo
create or replace function public._os_solic_vincula() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.processo_id is null and new.n_processo is not null then
    select id into new.processo_id from public.processos where protocolo = public._proc_norm(new.n_processo);
  end if;
  return new;
end $$;
drop trigger if exists trg_os_solic_vincula on public.os_solicitacoes;
create trigger trg_os_solic_vincula before insert or update of n_processo, processo_id on public.os_solicitacoes
  for each row execute function public._os_solic_vincula();

-- 2) item entrou numa OS
create or replace function public._os_item_emitido() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_proc uuid; v_os text;
begin
  select processo_id into v_proc from public.os_solicitacoes where id = new.solicitacao_id;
  if v_proc is null then return new; end if;
  select coalesce(numero_formatado, numero) into v_os from public.os_documentos where id = new.os_id;
  perform public._proc_registrar(v_proc, 'em_execucao', 'Incluído na OS ' || coalesce(v_os, '?'),
          jsonb_build_object('execucao_tipo', 'OS', 'execucao_ref', 'OS ' || coalesce(v_os, '?')));
  return new;
end $$;
drop trigger if exists trg_os_item_emitido on public.os_itens;
create trigger trg_os_item_emitido after insert on public.os_itens
  for each row when (new.solicitacao_id is not null) execute function public._os_item_emitido();

-- 3a) baixa / reabertura / devolução de item de OS
create or replace function public._os_item_baixa() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_proc uuid; v_os text;
begin
  select processo_id into v_proc from public.os_solicitacoes where id = new.solicitacao_id;
  if v_proc is null then return new; end if;
  select coalesce(numero_formatado, numero) into v_os from public.os_documentos where id = new.os_id;
  if new.status_execucao = 'executado' then
    perform public._proc_registrar(v_proc, 'executado',
      'Baixa da OS ' || coalesce(v_os, '?') || ' em ' || to_char(coalesce(new.data_execucao, current_date), 'DD/MM/YYYY')
        || coalesce(' — ' || nullif(new.obs_execucao, ''), ''),
      jsonb_build_object('executado_em', coalesce(new.data_execucao, current_date), 'execucao_ref', 'OS ' || coalesce(v_os, '?')));
  elsif new.status_execucao = 'devolvido' then
    perform public._proc_registrar(v_proc, null, 'Devolvido na OS ' || coalesce(v_os, '?') || ' (pedido voltou para a fila de OS)');
  elsif coalesce(old.status_execucao, 'aberto') = 'executado' then
    perform public._proc_registrar(v_proc, 'em_execucao', 'Baixa da OS ' || coalesce(v_os, '?') || ' desfeita (reaberto)',
      jsonb_build_object('executado_em', null));
  end if;
  return new;
end $$;
drop trigger if exists trg_os_item_baixa on public.os_itens;
create trigger trg_os_item_baixa after update of status_execucao on public.os_itens
  for each row when (new.solicitacao_id is not null and new.status_execucao is distinct from old.status_execucao)
  execute function public._os_item_baixa();

-- 3b) baixa de item isolado (direto na solicitação)
create or replace function public._os_isolado_baixa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.processo_id is null then return new; end if;
  if new.executado then
    perform public._proc_registrar(new.processo_id, 'executado',
      'Baixa do item isolado em ' || to_char(coalesce(new.data_execucao, current_date), 'DD/MM/YYYY')
        || coalesce(' — ' || nullif(new.obs_execucao, ''), ''),
      jsonb_build_object('executado_em', coalesce(new.data_execucao, current_date), 'execucao_tipo', 'OS', 'execucao_ref', 'Item isolado'));
  else
    perform public._proc_registrar(new.processo_id, 'em_execucao', 'Baixa do item isolado desfeita (reaberto)',
      jsonb_build_object('executado_em', null));
  end if;
  return new;
end $$;
drop trigger if exists trg_os_isolado_baixa on public.os_solicitacoes;
create trigger trg_os_isolado_baixa after update of executado on public.os_solicitacoes
  for each row when (new.executado is distinct from old.executado) execute function public._os_isolado_baixa();

-- liga as solicitações que já existem (o gatilho 1 preenche o processo_id)
update public.os_solicitacoes set n_processo = n_processo where processo_id is null and n_processo is not null;

select count(*) filter (where processo_id is not null) as solicitacoes_ligadas, count(*) as total from public.os_solicitacoes;

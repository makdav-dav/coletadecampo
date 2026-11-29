-- ================================================================
-- PROCESSOS — regras do IPM e visibilidade (29/11/2026)
--   1) Processos em que a requerente é a Deborah (processos internos
--      dela) ficam RESTRITOS: só admin vê. A equipe vê todo o resto.
--   2) O IPM vence nos conflitos: quando a importação traz a situação
--      do IPM, o status interno acompanha
--        - Encerrado / Arquivado / Cancelado no IPM → "Encerrado" aqui
--          (encerrado_ipm = sim), salvo se já estiver fechado;
--        - aberto no IPM mas fechado aqui (vindo da planilha) → reabre
--          como "Triado".
--      O responsável acompanha quem está com o processo no IPM
--      (Deborah, Gian ou Eduarda).
--   3) Processo novo que chega pela importação se liga sozinho aos
--      pedidos de OS que já citavam o número dele.
--   Toda mudança automática vira evento na linha do tempo.
--
-- COMO RODAR: depois do processos.sql e do processos_os_gatilhos.sql.
--   Supabase → SQL Editor → cole tudo → RUN. Seguro rodar de novo.
-- ================================================================

alter table public.processos add column if not exists restrito boolean not null default false;
alter table public.processos add column if not exists ultimo_tramite_ipm timestamptz;
alter table public.processos add column if not exists roteiro_ipm text;
alter table public.processos add column if not exists servico_origem text;

-- nome do IPM → apelido da equipe
create or replace function public._proc_equipe(nome text) returns text
language sql immutable set search_path = public as $$
  select case
    when upper(coalesce(nome,'')) like '%DEBORAH NATHALIA%' then 'Deborah'
    when upper(coalesce(nome,'')) like '%GIAN LUCAS%' then 'Gian'
    when upper(coalesce(nome,'')) like '%EDUARDA VERONICA%' then 'Eduarda'
  end
$$;

create or replace function public._proc_ipm_antes() returns trigger
language plpgsql security definer set search_path = public as $$
declare fechado_ipm boolean; eq text;
begin
  new.restrito := upper(coalesce(new.requerente_nome,'')) like '%DEBORAH NATHALIA%';

  if tg_op = 'INSERT' or new.usuario_atual_ipm is distinct from old.usuario_atual_ipm then
    eq := public._proc_equipe(new.usuario_atual_ipm);
    if eq is not null then new.responsavel := eq; end if;
  end if;

  if new.situacao_ipm is not null and (tg_op = 'INSERT' or new.situacao_ipm is distinct from old.situacao_ipm) then
    fechado_ipm := new.situacao_ipm ilike any (array['encerrad%','arquivad%','cancelad%']);
    if fechado_ipm then
      new.encerrado_ipm := true;
      new.encerrado_ipm_em := coalesce(new.encerrado_ipm_em, new.ultimo_tramite_ipm::date, current_date);
      if new.status_interno not in ('encerrado','duplicado','encaminhado') then
        new.status_interno := 'encerrado';
        new.motivo_encerramento := coalesce(new.motivo_encerramento, 'Encerrado no IPM');
      end if;
    elsif new.status_interno in ('encerrado','duplicado','encaminhado') then
      new.status_interno := 'triado';
      new.encerrado_ipm := false;
      new.encerrado_ipm_em := null;
      new.motivo_encerramento := null;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_proc_ipm_antes on public.processos;
create trigger trg_proc_ipm_antes before insert or update on public.processos
  for each row execute function public._proc_ipm_antes();

create or replace function public._proc_ipm_depois() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.os_solicitacoes set processo_id = new.id
     where processo_id is null and public._proc_norm(n_processo) = new.protocolo;
    if new.status_interno = 'encerrado' and new.situacao_ipm is not null then
      insert into public.processo_eventos (id, processo_id, protocolo, tipo, de_status, para_status, texto, criado_por)
      values (gen_random_uuid(), new.id, new.protocolo, 'ipm', null, 'encerrado', 'Importado já ' || new.situacao_ipm || ' no IPM',
              coalesce(auth.jwt() ->> 'email', 'importacao'));
    end if;
  elsif new.status_interno is distinct from old.status_interno and new.situacao_ipm is distinct from old.situacao_ipm then
    insert into public.processo_eventos (id, processo_id, protocolo, tipo, de_status, para_status, texto, criado_por)
    values (gen_random_uuid(), new.id, new.protocolo, 'ipm', old.status_interno, new.status_interno,
            'Status ajustado pelo IPM: ' || coalesce(old.situacao_ipm, '—') || ' → ' || new.situacao_ipm,
            coalesce(auth.jwt() ->> 'email', 'importacao'));
  end if;
  return null;
end $$;
drop trigger if exists trg_proc_ipm_depois on public.processos;
create trigger trg_proc_ipm_depois after insert or update on public.processos
  for each row execute function public._proc_ipm_depois();

revoke execute on function public._proc_equipe(text) from public, anon, authenticated;
revoke execute on function public._proc_ipm_antes() from public, anon, authenticated;
revoke execute on function public._proc_ipm_depois() from public, anon, authenticated;

-- marca os que já existem
update public.processos set restrito = true
 where upper(coalesce(requerente_nome,'')) like '%DEBORAH NATHALIA%' and not restrito;

-- RLS: restrito só para admin
drop policy if exists "autorizados leem" on public.processos;
create policy "autorizados leem" on public.processos for select to authenticated
  using (public.is_autorizado() and (not restrito or public.is_admin()));
drop policy if exists "equipe atualiza" on public.processos;
create policy "equipe atualiza" on public.processos for update to authenticated
  using (public.pode_coletar() and (not restrito or public.is_admin()))
  with check (public.pode_coletar());

drop policy if exists "autorizados leem" on public.processo_eventos;
create policy "autorizados leem" on public.processo_eventos for select to authenticated
  using (public.is_autorizado() and exists (select 1 from public.processos p where p.id = processo_id));

select count(*) filter (where restrito) as restritos, count(*) as total from public.processos;

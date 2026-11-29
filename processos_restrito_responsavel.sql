-- ================================================================
-- PROCESSOS — restrito = responsável Deborah (corrige a regra de 29/11)
--   Restrito (só admin vê) é o processo que está com a Deborah como
--   RESPONSÁVEL (e não o que ela abriu como requerente). Como o
--   responsável acompanha quem está com o processo no IPM, quando ele
--   sai da caixa dela deixa de ser restrito sozinho.
--   Rode depois do processos_ipm_regras.sql. Seguro rodar de novo.
-- ================================================================

create or replace function public._proc_ipm_antes() returns trigger
language plpgsql security definer set search_path = public as $$
declare fechado_ipm boolean; eq text;
begin
  if tg_op = 'INSERT' or new.usuario_atual_ipm is distinct from old.usuario_atual_ipm then
    eq := public._proc_equipe(new.usuario_atual_ipm);
    if eq is not null then new.responsavel := eq; end if;
  end if;

  new.restrito := coalesce(new.responsavel, '') = 'Deborah';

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

-- recalcula os que já existem
update public.processos set restrito = (coalesce(responsavel, '') = 'Deborah')
 where restrito is distinct from (coalesce(responsavel, '') = 'Deborah');

select count(*) filter (where restrito) as restritos, count(*) as total from public.processos;

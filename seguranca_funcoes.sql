-- ================================================================
-- SEGURANÇA — funções SECURITY DEFINER fora do alcance de quem não
-- está logado (papel anon). Apontado pelo Security Advisor do Supabase
-- em 29/11/2026. Quem está logado continua podendo chamar (o app usa).
-- _os_recalc_status e as funções _proc_* são internas (só gatilhos e
-- outras funções chamam): ficam sem acesso pela API também para logados.
-- Seguro rodar de novo.
-- ================================================================
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.proname like '\_%' then
      execute format('revoke execute on function %s from authenticated', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as logado
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef order by 1;

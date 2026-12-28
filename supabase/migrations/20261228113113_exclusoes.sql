-- Exclusão de provas e de temas pelo admin.

-- As questões saem junto com a prova, e com elas as respostas em simulados (cascade).
grant delete on public.provas to authenticated;
create policy "admin exclui" on public.provas for delete to authenticated using ((select private.eh_admin()));

-- Simulado que ficou sem nenhuma questão não serve para nada e sumiria só da lista.
-- security definer: o admin não enxerga os simulados dos outros.
create function private.limpar_simulados_vazios() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.simulados s
  where s.id in (select simulado_id from removidas)
    and not exists (select 1 from public.simulado_questoes sq where sq.simulado_id = s.id);
  return null;
end $$;
revoke all on function private.limpar_simulados_vazios() from public;
create trigger ao_perder_questoes after delete on public.simulado_questoes
  referencing old table as removidas
  for each statement execute function private.limpar_simulados_vazios();

-- Imagem só pode ser apagada depois que a prova dela saiu do banco.
create policy "questoes: admin apaga de prova excluida" on storage.objects for delete to authenticated
  using (bucket_id = 'questoes' and (select private.eh_admin())
         and not exists (select 1 from public.provas p where p.slug = split_part(name, '/', 1)));

-- Tema só sai se nenhuma questão o usa. A chave estrangeira protege o tema principal;
-- os secundários ficam num array, então a regra confere os dois.
grant delete on public.temas to authenticated;
create policy "admin exclui sem uso" on public.temas for delete to authenticated
  using ((select private.eh_admin()) and not exists (
    select 1 from public.questoes q where q.tema_id = temas.id or temas.id = any (q.temas_secundarios)));

create view public.temas_resumo with (security_invoker = true) as
select t.id, t.especialidade, t.area, t.nome, t.ordem,
       count(q.id) filter (where q.tema_id = t.id)::int as principais,
       count(q.id) filter (where q.tema_id <> t.id)::int as secundarias
from public.temas t left join public.questoes q on q.tema_id = t.id or t.id = any (q.temas_secundarios)
group by t.id;
revoke all on public.temas_resumo from anon, authenticated;
grant select on public.temas_resumo to authenticated;

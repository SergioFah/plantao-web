-- Edição de questões pelo admin: o banco mantém a coerência e registra quem revisou.
create function private.ao_editar_questao() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.gabarito, new.alternativas) is distinct from (old.gabarito, old.alternativas) then
    if new.gabarito is not null and not exists (
      select 1 from jsonb_array_elements(new.alternativas) a where a ->> 'letra' = new.gabarito) then
      raise exception 'O gabarito não corresponde a nenhuma alternativa.';
    end if;
    -- "correta" repete o gabarito dentro do JSON; aqui os dois nunca divergem.
    select jsonb_agg(a || jsonb_build_object('correta', coalesce(a ->> 'letra' = new.gabarito, false)) order by a ->> 'letra')
      into new.alternativas from jsonb_array_elements(new.alternativas) a;
  end if;
  if new.status_revisao = 'nao_revisada' then
    new.revisado_por := null;
    new.revisado_em := null;
  elsif new is distinct from old then
    new.revisado_por := auth.uid();
    new.revisado_em := now();
  end if;
  return new;
end $$;
revoke all on function private.ao_editar_questao() from public;
create trigger ao_editar before update on public.questoes
  for each row execute function private.ao_editar_questao();

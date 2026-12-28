-- Simulados e respostas. Cada pessoa só enxerga os próprios, inclusive o admin.
-- O acerto não é gravado: sai da comparação com o gabarito atual, então uma
-- correção de gabarito ou anulação vale também para o histórico.

create table public.simulados (
  id bigint generated always as identity primary key,
  usuario_id uuid not null default auth.uid() references public.perfis (id) on delete cascade,
  modo text not null check (modo in ('estudo', 'prova')),   -- estudo corrige a cada questão; prova, só no fim
  descricao text not null check (length(descricao) between 1 and 300),
  criado_em timestamptz not null default now(),
  finalizado_em timestamptz
);
create index on public.simulados (usuario_id, criado_em desc);

create table public.simulado_questoes (
  simulado_id bigint not null references public.simulados (id) on delete cascade,
  questao_id bigint not null references public.questoes (id) on delete cascade,
  ordem int not null check (ordem > 0),
  letra text check (letra in ('A', 'B', 'C', 'D', 'E')),
  segundos int check (segundos between 0 and 86400),
  respondida_em timestamptz,
  primary key (simulado_id, questao_id),
  unique (simulado_id, ordem)
);
create index on public.simulado_questoes (questao_id);

create function private.marcar_resposta() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.respondida_em := case when new.letra is null then null else now() end;
  return new;
end $$;
revoke all on function private.marcar_resposta() from public;
create trigger ao_responder before update on public.simulado_questoes
  for each row execute function private.marcar_resposta();

-- ----------------------------------------------------------------- acesso

alter table public.simulados enable row level security;
alter table public.simulado_questoes enable row level security;
revoke all on public.simulados, public.simulado_questoes from anon, authenticated;
grant select, delete on public.simulados to authenticated;
grant insert (modo, descricao), update (finalizado_em) on public.simulados to authenticated;
grant select on public.simulado_questoes to authenticated;
grant insert (simulado_id, questao_id, ordem), update (letra, segundos) on public.simulado_questoes to authenticated;

create policy "dono le" on public.simulados for select to authenticated
  using (usuario_id = (select auth.uid()) and (select private.eh_ativo()));
create policy "dono cria" on public.simulados for insert to authenticated
  with check (usuario_id = (select auth.uid()) and (select private.eh_ativo()));
create policy "dono finaliza" on public.simulados for update to authenticated
  using (usuario_id = (select auth.uid()) and (select private.eh_ativo()) and finalizado_em is null)
  with check (usuario_id = (select auth.uid()));
create policy "dono descarta em andamento" on public.simulados for delete to authenticated
  using (usuario_id = (select auth.uid()) and (select private.eh_ativo()) and finalizado_em is null);

-- As subconsultas passam pelo RLS de simulados, então já valem só para o dono.
create policy "dono le" on public.simulado_questoes for select to authenticated
  using (exists (select 1 from public.simulados s where s.id = simulado_id));
create policy "dono monta" on public.simulado_questoes for insert to authenticated
  with check (exists (select 1 from public.simulados s where s.id = simulado_id and s.finalizado_em is null));
-- No modo estudo a resposta é definitiva, porque a correção já apareceu.
create policy "dono responde" on public.simulado_questoes for update to authenticated
  using (exists (select 1 from public.simulados s where s.id = simulado_id and s.finalizado_em is null
                 and (s.modo = 'prova' or simulado_questoes.letra is null)))
  with check (exists (select 1 from public.simulados s where s.id = simulado_id and s.finalizado_em is null));

-- ---------------------------------------------------------------- consultas

-- Respostas que já podem ser corrigidas. Anuladas não contam.
create view private.respostas with (security_invoker = true) as
select sq.simulado_id, sq.questao_id, q.tema_id, q.habilidade, sq.segundos, sq.respondida_em, sq.letra = q.gabarito as acertou
from public.simulado_questoes sq
join public.simulados s on s.id = sq.simulado_id
join public.questoes q on q.id = sq.questao_id
where sq.letra is not null and q.gabarito is not null and (s.modo = 'estudo' or s.finalizado_em is not null);
grant select on private.respostas to authenticated;

create view public.simulados_resumo with (security_invoker = true) as
select s.id, s.modo, s.descricao, s.criado_em, s.finalizado_em,
       count(q.gabarito)::int as total,
       count(sq.letra) filter (where q.gabarito is not null)::int as respondidas,
       case when s.modo = 'estudo' or s.finalizado_em is not null
            then count(*) filter (where sq.letra = q.gabarito)::int end as acertos
from public.simulados s
join public.simulado_questoes sq on sq.simulado_id = s.id
join public.questoes q on q.id = sq.questao_id
group by s.id;
revoke all on public.simulados_resumo from anon, authenticated;
grant select on public.simulados_resumo to authenticated;

-- Catálogo enxuto para montar o simulado; a situação vem da última resposta da pessoa.
create function public.mapa_questoes() returns jsonb
language sql stable security invoker set search_path = '' as $$
  with ultima as (
    select distinct on (questao_id) questao_id, acertou from private.respostas order by questao_id, respondida_em desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id, 'prova', q.prova_id, 'tema', q.tema_id, 'habilidade', q.habilidade,
    'situacao', case when u.acertou is null then 'nova' when u.acertou then 'certa' else 'errada' end)), '[]')
  from public.questoes q left join ultima u on u.questao_id = q.id
  where q.gabarito is not null
$$;

create function public.criar_simulado(p_modo text, p_descricao text, p_questoes bigint[]) returns bigint
language plpgsql security invoker set search_path = '' as $$
declare
  v_id bigint;
  n int;
begin
  if coalesce(cardinality(p_questoes), 0) not between 1 and 200 then
    raise exception 'Um simulado tem de 1 a 200 questões.';
  end if;
  insert into public.simulados (modo, descricao) values (p_modo, p_descricao) returning id into v_id;
  insert into public.simulado_questoes (simulado_id, questao_id, ordem)
  select v_id, q.id, row_number() over (order by x.ordem)
  from unnest(p_questoes) with ordinality x (id, ordem) join public.questoes q on q.id = x.id
  where q.gabarito is not null;
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'Nenhuma questão disponível.';
  end if;
  return v_id;
end $$;

-- No modo prova, gabarito e justificativas só saem depois de finalizar.
create function public.abrir_simulado(p_id bigint) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'modo', s.modo, 'descricao', s.descricao, 'criado_em', s.criado_em, 'finalizado_em', s.finalizado_em,
    'questoes', (
      select jsonb_agg(jsonb_build_object(
          'id', q.id, 'numero', q.numero, 'prova', p.nome, 'enunciado', q.enunciado,
          'area', t.area, 'tema', t.nome, 'habilidade', q.habilidade, 'anulada', q.anulada,
          'letra', sq.letra, 'segundos', sq.segundos
        ) || case when s.modo = 'estudo' or s.finalizado_em is not null
          then jsonb_build_object('gabarito', q.gabarito, 'ponto_chave', q.ponto_chave, 'ressalva', q.ressalva,
                                  'status_revisao', q.status_revisao, 'alternativas', q.alternativas)
          else jsonb_build_object('alternativas',
            (select jsonb_agg(jsonb_build_object('letra', a -> 'letra', 'texto', a -> 'texto') order by a ->> 'letra')
             from jsonb_array_elements(q.alternativas) a))
        end order by sq.ordem)
      from public.simulado_questoes sq
      join public.questoes q on q.id = sq.questao_id
      join public.provas p on p.id = q.prova_id
      join public.temas t on t.id = q.tema_id
      where sq.simulado_id = s.id))
  from public.simulados s where s.id = p_id
$$;

create function public.finalizar_simulado(p_id bigint) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  update public.simulados set finalizado_em = now() where id = p_id and finalizado_em is null;
  return found;
end $$;

create function public.desempenho() returns jsonb
language sql stable security invoker set search_path = '' as $$
  with r as materialized (select * from private.respostas)
  select jsonb_build_object(
    'geral', (select jsonb_build_object('respostas', count(*), 'acertos', count(*) filter (where acertou),
                'questoes', count(distinct questao_id), 'segundos', round(avg(segundos))) from r),
    'temas', (select coalesce(jsonb_agg(x order by x.ordem), '[]') from (
                select t.id, t.area, t.nome, t.ordem, count(*) as respostas, count(*) filter (where r.acertou) as acertos
                from r join public.temas t on t.id = r.tema_id group by t.id) x),
    'habilidades', (select coalesce(jsonb_agg(x order by x.habilidade), '[]') from (
                select habilidade, count(*) as respostas, count(*) filter (where acertou) as acertos from r group by habilidade) x),
    'semanas', (select coalesce(jsonb_agg(x order by x.inicio), '[]') from (
                select date_trunc('week', respondida_em at time zone 'America/Sao_Paulo')::date as inicio,
                       count(*) as respostas, count(*) filter (where acertou) as acertos
                from r group by 1 order by 1 desc limit 12) x))
$$;

revoke all on function public.mapa_questoes(), public.criar_simulado(text, text, bigint[]), public.abrir_simulado(bigint),
  public.finalizar_simulado(bigint), public.desempenho() from public, anon;
grant execute on function public.mapa_questoes(), public.criar_simulado(text, text, bigint[]), public.abrir_simulado(bigint),
  public.finalizar_simulado(bigint), public.desempenho() to authenticated;

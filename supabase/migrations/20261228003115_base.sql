-- Base: perfis com aprovação, provas, temas e questões.
-- Regra geral: o front fala direto com o banco, então quem protege os dados é o RLS.

create schema if not exists private;

-- ------------------------------------------------------------------ perfis

create table public.perfis (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  nome text,
  papel text not null default 'aluno' check (papel in ('aluno', 'admin')),
  status text not null default 'pendente' check (status in ('pendente', 'ativo', 'bloqueado')),
  criado_em timestamptz not null default now()
);

-- Toda conta nova nasce pendente. Quem libera é um admin.
create function private.criar_perfil() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.perfis (id, email, nome)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'));
  return new;
end $$;

create trigger ao_criar_usuario after insert on auth.users
  for each row execute function private.criar_perfil();

-- security definer: consultam perfis sem passar pelo RLS de perfis (evita recursão).
create function private.eh_ativo() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.perfis where id = (select auth.uid()) and status = 'ativo')
$$;

create function private.eh_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.perfis where id = (select auth.uid()) and status = 'ativo' and papel = 'admin')
$$;

revoke all on all functions in schema private from public;
grant usage on schema private to authenticated;
grant execute on function private.eh_ativo(), private.eh_admin() to authenticated;

-- ---------------------------------------------------------------- conteúdo

create table public.temas (
  id text primary key,                 -- especialidade/area/tema
  especialidade text not null,
  area text not null,
  nome text not null,
  ordem int not null
);

create table public.provas (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  nome text not null,
  banca text,
  orgao text,
  ano int,
  edicao text,
  data_aplicacao date,
  especialidade text not null,
  area text,
  tipo_caderno text,
  gabarito_status text not null check (gabarito_status in ('preliminar', 'definitivo', 'desconhecido')),
  areas_com_gabarito_identico jsonb not null default '[]',
  arquivos jsonb not null default '[]',
  importada_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now()
);

create table public.questoes (
  id bigint generated always as identity primary key,
  chave text not null unique,
  prova_id bigint not null references public.provas (id) on delete cascade,
  numero int not null check (numero > 0),
  pagina int,
  secao text,
  enunciado text not null,
  imagens jsonb not null default '[]',
  alternativas jsonb not null check (jsonb_typeof(alternativas) = 'array'),
  gabarito text check (gabarito in ('A', 'B', 'C', 'D', 'E')),
  anulada boolean not null,
  tema_id text not null references public.temas (id),
  temas_secundarios text[] not null default '{}',
  habilidade text not null check (habilidade in ('diagnostico', 'tratamento', 'exames', 'conceito', 'etica-legal')),
  ponto_chave text not null,
  ressalva text,
  concordancia text not null check (concordancia in ('concorda', 'incerta', 'diverge')),
  fontes jsonb not null default '[]',
  origem_justificativa text not null check (origem_justificativa in ('material_de_apoio', 'conhecimento_geral')),
  status_revisao text not null default 'nao_revisada' check (status_revisao in ('nao_revisada', 'aprovada', 'corrigida')),
  revisado_por uuid references public.perfis (id) on delete set null,
  revisado_em timestamptz,
  unique (prova_id, numero),
  check (anulada = (gabarito is null))
);
create index on public.questoes (tema_id);

-- security_invoker: a view respeita o RLS de quem consulta.
create view public.provas_resumo with (security_invoker = true) as
select p.id, p.slug, p.nome, p.banca, p.ano, p.especialidade, p.area, p.gabarito_status, p.atualizada_em,
       count(q.id)::int as total,
       count(q.id) filter (where q.anulada)::int as anuladas,
       count(q.id) filter (where q.status_revisao <> 'nao_revisada')::int as revisadas,
       count(q.id) filter (where q.ressalva is not null)::int as com_ressalva
from public.provas p left join public.questoes q on q.prova_id = p.id
group by p.id;

-- ----------------------------------------------------------------- acesso

alter table public.perfis enable row level security;
alter table public.temas enable row level security;
alter table public.provas enable row level security;
alter table public.questoes enable row level security;

-- Permissões explícitas: não depender do padrão do projeto Supabase.
revoke all on public.perfis, public.temas, public.provas, public.questoes, public.provas_resumo from anon, authenticated;
grant select on public.perfis, public.temas, public.provas, public.questoes, public.provas_resumo to authenticated;
grant update (papel, status) on public.perfis to authenticated;
grant insert, update on public.provas, public.questoes to authenticated;

create policy "cada um ve o proprio perfil; admin ve todos" on public.perfis for select to authenticated
  using (id = (select auth.uid()) or (select private.eh_admin()));
-- Admin não altera a si mesmo: evita que o único admin se tranque para fora.
create policy "admin altera os outros" on public.perfis for update to authenticated
  using ((select private.eh_admin()) and id <> (select auth.uid()))
  with check ((select private.eh_admin()) and id <> (select auth.uid()));

create policy "ativos leem" on public.temas for select to authenticated using ((select private.eh_ativo()));
create policy "ativos leem" on public.provas for select to authenticated using ((select private.eh_ativo()));
create policy "ativos leem" on public.questoes for select to authenticated using ((select private.eh_ativo()));

create policy "admin insere" on public.provas for insert to authenticated with check ((select private.eh_admin()));
create policy "admin altera" on public.provas for update to authenticated
  using ((select private.eh_admin())) with check ((select private.eh_admin()));
create policy "admin insere" on public.questoes for insert to authenticated with check ((select private.eh_admin()));
create policy "admin altera" on public.questoes for update to authenticated
  using ((select private.eh_admin())) with check ((select private.eh_admin()));

-- -------------------------------------------------------------- importação

create function private.textos(alternativas jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_agg(jsonb_build_array(a ->> 'letra', a ->> 'texto') order by a ->> 'letra')
  from jsonb_array_elements(alternativas) a
$$;
grant execute on function private.textos(jsonb) to authenticated;

-- Importa o questoes.json da skill extrair-prova. Tudo ou nada.
-- simular = true devolve o que mudaria, sem gravar.
-- Reimportar atualiza a prova, mas preserva a revisão humana das questões cujo
-- texto e gabarito continuam iguais.
create function public.importar_prova(dados jsonb, simular boolean default true) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  p jsonb := dados -> 'prova';
  esp text := p ->> 'especialidade';
  v_prova bigint;
  faltando text;
  r jsonb;
begin
  if not private.eh_admin() then
    raise exception 'Só admin importa provas.' using errcode = '42501';
  end if;
  if dados ->> 'versao_schema' is distinct from '1.0' then
    raise exception 'Versão do arquivo não suportada: %', coalesce(dados ->> 'versao_schema', 'ausente');
  end if;
  if coalesce(jsonb_array_length(dados -> 'questoes'), 0) = 0 then
    raise exception 'O arquivo não tem questões.';
  end if;
  if exists (select 1 from jsonb_array_elements(dados -> 'questoes') q where jsonb_array_length(q -> 'imagens') > 0) then
    raise exception 'A prova tem questões com imagem, e a importação ainda não envia imagens.';
  end if;
  if exists (select 1 from jsonb_array_elements(dados -> 'questoes') q
             where q ->> 'chave' is distinct from (p ->> 'slug') || '-q' || lpad(q ->> 'numero', 3, '0')) then
    raise exception 'Há questão com chave que não corresponde à prova e ao número.';
  end if;

  select string_agg(distinct t, ', ') into faltando
  from jsonb_array_elements(dados -> 'questoes') q,
       lateral (select q ->> 'tema' union all select jsonb_array_elements_text(q -> 'temas_secundarios')) x (t)
  where not exists (select 1 from public.temas where id = esp || '/' || t);
  if faltando is not null then
    raise exception 'Temas não cadastrados em %: %', esp, faltando;
  end if;

  select id into v_prova from public.provas where slug = p ->> 'slug';

  with nova as (
    select (q ->> 'numero')::int as numero, q ->> 'gabarito' as gabarito, q ->> 'enunciado' as enunciado,
           private.textos(q -> 'alternativas') as textos
    from jsonb_array_elements(dados -> 'questoes') q
  ), comp as (
    select coalesce(n.numero, a.numero) as numero, n.numero is null as sobra, a.id is null as inedita,
           a.gabarito is distinct from n.gabarito as gab,
           (a.enunciado, private.textos(a.alternativas)) is distinct from (n.enunciado, n.textos) as txt,
           a.status_revisao <> 'nao_revisada' as revisada
    from nova n full join (select * from public.questoes where prova_id = v_prova) a on a.numero = n.numero
  )
  select jsonb_build_object(
    'prova_existente', v_prova is not null,
    'total', count(*) filter (where not sobra),
    'novas', count(*) filter (where inedita),
    'gabarito_mudou', coalesce(jsonb_agg(numero order by numero) filter (where not inedita and not sobra and gab), '[]'),
    'texto_mudou', coalesce(jsonb_agg(numero order by numero) filter (where not inedita and not sobra and txt), '[]'),
    'revisoes_preservadas', count(*) filter (where not inedita and not sobra and revisada and not gab and not txt),
    'revisoes_refazer', coalesce(jsonb_agg(numero order by numero) filter (where not inedita and not sobra and revisada and (gab or txt)), '[]'),
    'fora_do_arquivo', coalesce(jsonb_agg(numero order by numero) filter (where sobra), '[]'),
    'gravado', not simular
  ) into r from comp;

  if simular then
    return r;
  end if;
  if r -> 'fora_do_arquivo' <> '[]' then
    raise exception 'O arquivo não traz questões que já existem nesta prova: %', r -> 'fora_do_arquivo';
  end if;

  insert into public.provas as x (slug, nome, banca, orgao, ano, edicao, data_aplicacao, especialidade, area,
                                  tipo_caderno, gabarito_status, areas_com_gabarito_identico, arquivos)
  values (p ->> 'slug', p ->> 'nome', p ->> 'banca', p ->> 'orgao', (p ->> 'ano')::int, p ->> 'edicao',
          (p ->> 'data_aplicacao')::date, esp, p ->> 'area', p ->> 'tipo_caderno', p ->> 'gabarito_status',
          p -> 'areas_com_gabarito_identico', p -> 'arquivos')
  on conflict (slug) do update set
    nome = excluded.nome, banca = excluded.banca, orgao = excluded.orgao, ano = excluded.ano, edicao = excluded.edicao,
    data_aplicacao = excluded.data_aplicacao, especialidade = excluded.especialidade, area = excluded.area,
    tipo_caderno = excluded.tipo_caderno, gabarito_status = excluded.gabarito_status,
    areas_com_gabarito_identico = excluded.areas_com_gabarito_identico, arquivos = excluded.arquivos, atualizada_em = now()
  returning x.id into v_prova;

  insert into public.questoes as a (chave, prova_id, numero, pagina, secao, enunciado, imagens, alternativas, gabarito,
    anulada, tema_id, temas_secundarios, habilidade, ponto_chave, ressalva, concordancia, fontes, origem_justificativa, status_revisao)
  select q ->> 'chave', v_prova, (q ->> 'numero')::int, (q ->> 'pagina')::int, q ->> 'secao', q ->> 'enunciado',
         q -> 'imagens', q -> 'alternativas', q ->> 'gabarito', (q ->> 'anulada')::boolean, esp || '/' || (q ->> 'tema'),
         array(select esp || '/' || t from jsonb_array_elements_text(q -> 'temas_secundarios') t),
         q ->> 'habilidade', q ->> 'ponto_chave', q ->> 'ressalva', q ->> 'concordancia', q -> 'fontes',
         q ->> 'origem_justificativa', q ->> 'status_revisao'
  from jsonb_array_elements(dados -> 'questoes') q
  on conflict (chave) do update set
    pagina = excluded.pagina, secao = excluded.secao, enunciado = excluded.enunciado, imagens = excluded.imagens,
    alternativas = excluded.alternativas, gabarito = excluded.gabarito, anulada = excluded.anulada,
    tema_id = excluded.tema_id, temas_secundarios = excluded.temas_secundarios, habilidade = excluded.habilidade,
    ponto_chave = excluded.ponto_chave, ressalva = excluded.ressalva, concordancia = excluded.concordancia,
    fontes = excluded.fontes, origem_justificativa = excluded.origem_justificativa,
    status_revisao = excluded.status_revisao, revisado_por = null, revisado_em = null
  where a.status_revisao = 'nao_revisada'
     or (a.gabarito, a.enunciado, private.textos(a.alternativas))
        is distinct from (excluded.gabarito, excluded.enunciado, private.textos(excluded.alternativas));

  return r;
end $$;

revoke all on function public.importar_prova(jsonb, boolean) from public, anon;
grant execute on function public.importar_prova(jsonb, boolean) to authenticated;

-- A importação cadastra sozinha os temas que o arquivo descreve e o banco não tem.
-- Tema usado numa questão mas não descrito continua recusado: seria erro de digitação.
grant insert on public.temas to authenticated;
create policy "admin insere" on public.temas for insert to authenticated with check ((select private.eh_admin()));

create or replace function public.importar_prova(dados jsonb, simular boolean default true) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  p jsonb := dados -> 'prova';
  esp text := p ->> 'especialidade';
  v_prova bigint;
  faltando text;
  temas_novos jsonb;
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
  if exists (select 1 from jsonb_array_elements(dados -> 'questoes') q
             where q ->> 'chave' is distinct from (p ->> 'slug') || '-q' || lpad(q ->> 'numero', 3, '0')) then
    raise exception 'Há questão com chave que não corresponde à prova e ao número.';
  end if;
  if exists (select 1 from jsonb_array_elements(dados -> 'questoes') q, jsonb_array_elements(q -> 'imagens') i
             where coalesce(i ->> 'arquivo', '') !~ ('^' || (p ->> 'slug') || '/[0-9a-f]{64}\.(png|jpg|webp)$')) then
    raise exception 'As imagens precisam ser enviadas pela tela de importação.';
  end if;

  -- Temas que o arquivo descreve e o banco ainda não tem. Os que já existem ficam como estão.
  select coalesce(jsonb_agg(jsonb_build_object('id', esp || '/' || (t ->> 'id'), 'area', t ->> 'area', 'nome', t ->> 'nome') order by n), '[]')
    into temas_novos
  from jsonb_array_elements(dados -> 'temas') with ordinality x (t, n)
  where not exists (select 1 from public.temas where id = esp || '/' || (t ->> 'id'));
  if exists (select 1 from jsonb_array_elements(temas_novos) t
             where t ->> 'id' !~ '^[a-z-]+/[a-z-]+/[a-z-]+$' or coalesce(trim(t ->> 'area'), '') = '' or coalesce(trim(t ->> 'nome'), '') = '') then
    raise exception 'Há tema novo sem código, área ou nome válido.';
  end if;

  select string_agg(distinct t, ', ') into faltando
  from jsonb_array_elements(dados -> 'questoes') q,
       lateral (select q ->> 'tema' union all select jsonb_array_elements_text(q -> 'temas_secundarios')) x (t)
  where not exists (select 1 from public.temas where id = esp || '/' || t)
    and not exists (select 1 from jsonb_array_elements(temas_novos) z where z ->> 'id' = esp || '/' || t);
  if faltando is not null then
    raise exception 'O arquivo usa temas de % que não estão cadastrados nem descritos nele: %. Gere o .zip de novo com a skill atualizada.', esp, faltando;
  end if;

  select id into v_prova from public.provas where slug = p ->> 'slug';

  with nova as (
    select (q ->> 'numero')::int as numero, q ->> 'gabarito' as gabarito, q ->> 'enunciado' as enunciado,
           private.textos(q -> 'alternativas') as textos, private.arquivos(q -> 'imagens') as arquivos
    from jsonb_array_elements(dados -> 'questoes') q
  ), comp as (
    select coalesce(n.numero, a.numero) as numero, n.numero is null as sobra, a.id is null as inedita,
           a.gabarito is distinct from n.gabarito as gab,
           (a.enunciado, private.textos(a.alternativas)) is distinct from (n.enunciado, n.textos) as txt,
           private.arquivos(a.imagens) is distinct from n.arquivos as img,
           a.status_revisao <> 'nao_revisada' as revisada
    from nova n full join (select * from public.questoes where prova_id = v_prova) a on a.numero = n.numero
  )
  select jsonb_build_object(
    'prova_existente', v_prova is not null,
    'total', count(*) filter (where not sobra),
    'novas', count(*) filter (where inedita),
    'gabarito_mudou', coalesce(jsonb_agg(numero order by numero) filter (where not inedita and not sobra and gab), '[]'),
    'texto_mudou', coalesce(jsonb_agg(numero order by numero) filter (where not inedita and not sobra and txt), '[]'),
    'imagem_mudou', coalesce(jsonb_agg(numero order by numero) filter (where not inedita and not sobra and img), '[]'),
    'revisoes_preservadas', count(*) filter (where not inedita and not sobra and revisada and not (gab or txt or img)),
    'revisoes_refazer', coalesce(jsonb_agg(numero order by numero) filter (where not inedita and not sobra and revisada and (gab or txt or img)), '[]'),
    'fora_do_arquivo', coalesce(jsonb_agg(numero order by numero) filter (where sobra), '[]'),
    'temas_novos', temas_novos,
    'gravado', not simular
  ) into r from comp;

  if simular then
    return r;
  end if;
  if r -> 'fora_do_arquivo' <> '[]' then
    raise exception 'O arquivo não traz questões que já existem nesta prova: %', r -> 'fora_do_arquivo';
  end if;
  if exists (select 1 from jsonb_array_elements(dados -> 'questoes') q, jsonb_array_elements(q -> 'imagens') i
             where not exists (select 1 from storage.objects o where o.bucket_id = 'questoes' and o.name = i ->> 'arquivo')) then
    raise exception 'Há imagem que ainda não foi enviada.';
  end if;

  insert into public.temas (id, especialidade, area, nome, ordem)
  select t ->> 'id', esp, t ->> 'area', t ->> 'nome', (select coalesce(max(ordem), 0) from public.temas) + n
  from jsonb_array_elements(temas_novos) with ordinality x (t, n)
  on conflict (id) do nothing;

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
     or (a.gabarito, a.enunciado, private.textos(a.alternativas), private.arquivos(a.imagens))
        is distinct from (excluded.gabarito, excluded.enunciado, private.textos(excluded.alternativas), private.arquivos(excluded.imagens));

  return r;
end $$;

-- Imagens das questões: ficam no Storage, em área privada. O caminho leva o hash do
-- conteúdo (<slug>/<sha256>.png), então um arquivo nunca muda depois de enviado e
-- uma importação interrompida não altera o que já está no ar.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('questoes', 'questoes', false, 5242880, '{image/png,image/jpeg,image/webp}');

create policy "questoes: ativos leem" on storage.objects for select to authenticated
  using (bucket_id = 'questoes' and (select private.eh_ativo()));
create policy "questoes: admin envia" on storage.objects for insert to authenticated
  with check (bucket_id = 'questoes' and (select private.eh_admin()));

create function private.arquivos(imagens jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_agg(i.valor ->> 'arquivo' order by i.ordem)
  from jsonb_array_elements(imagens) with ordinality i (valor, ordem)
$$;
revoke all on function private.arquivos(jsonb) from public;
grant execute on function private.arquivos(jsonb) to authenticated;

-- Mesma função da base, agora aceitando imagens já enviadas ao Storage.
create or replace function public.importar_prova(dados jsonb, simular boolean default true) returns jsonb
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
  if exists (select 1 from jsonb_array_elements(dados -> 'questoes') q
             where q ->> 'chave' is distinct from (p ->> 'slug') || '-q' || lpad(q ->> 'numero', 3, '0')) then
    raise exception 'Há questão com chave que não corresponde à prova e ao número.';
  end if;
  if exists (select 1 from jsonb_array_elements(dados -> 'questoes') q, jsonb_array_elements(q -> 'imagens') i
             where coalesce(i ->> 'arquivo', '') !~ ('^' || (p ->> 'slug') || '/[0-9a-f]{64}\.(png|jpg|webp)$')) then
    raise exception 'As imagens precisam ser enviadas pela tela de importação.';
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

-- O simulado passa a trazer as imagens. No modo prova elas vão sem a descrição,
-- que pode entregar a resposta.
create or replace function public.abrir_simulado(p_id bigint) returns jsonb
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
                                  'status_revisao', q.status_revisao, 'alternativas', q.alternativas, 'imagens', q.imagens)
          else jsonb_build_object(
            'imagens', (select coalesce(jsonb_agg(jsonb_build_object('arquivo', i -> 'arquivo')), '[]') from jsonb_array_elements(q.imagens) i),
            'alternativas',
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

-- Tenta burlar as regras como cada tipo de usuário. Falha com exceção se conseguir.
\set ON_ERROR_STOP on
\set QUIET on
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@teste', '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-00000000000b', 'ativo@teste', '{}'),
  ('00000000-0000-0000-0000-00000000000c', 'pendente@teste', '{}'),
  ('00000000-0000-0000-0000-00000000000d', 'bloqueado@teste', '{}'),
  ('00000000-0000-0000-0000-00000000000e', 'outro@teste', '{}');
update perfis set papel = 'admin', status = 'ativo' where email = 'admin@teste';
update perfis set status = 'ativo' where email in ('ativo@teste', 'outro@teste');
update perfis set status = 'bloqueado', papel = 'admin' where email = 'bloqueado@teste';

insert into storage.buckets (id) values ('outro');
insert into storage.objects (bucket_id, name) values ('questoes', 'outra-prova/' || repeat('a', 64) || '.png');
create schema t;
grant usage on schema t to anon, authenticated;
create table t.json (d jsonb);
\set conteudo `cat "$QUESTOES"`
insert into t.json values (:'conteudo');
grant select on t.json to authenticated, anon;

create function t.como(letra text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || letra)::text, false) $$;
create function t.nega(cmd text, msg text) returns void language plpgsql as $$
declare n int;
begin
  begin
    execute cmd; get diagnostics n = row_count;
  exception when others then return;
  end;
  if n > 0 then raise exception 'FUROU: % (% linhas)', msg, n; end if;
end $$;
create function t.igual(a anyelement, b anyelement, msg text) returns void language plpgsql as $$
begin if a is distinct from b then raise exception 'FALHOU: % (veio %, esperado %)', msg, a, b; end if; end $$;
create function t.com_imagem(letra text) returns jsonb language sql as $$
  select jsonb_set(d, '{questoes,1,imagens}', jsonb_build_array(jsonb_build_object('arquivo', d #>> '{prova,slug}' || '/' || repeat(letra, 64) || '.png', 'descricao', 'figura'))) from t.json $$;
grant execute on all functions in schema t to anon, authenticated;

select t.igual((select status || papel from perfis where email = 'pendente@teste'), 'pendentealuno', 'conta nova nasce pendente');

-- admin importa
set role authenticated;
select t.como('a');
select t.igual((select importar_prova(d) ->> 'novas' from t.json), '80', 'simulação conta 80 novas');
select t.igual((select count(*) from questoes), 0::bigint, 'simulação não grava');
select t.igual((select importar_prova(d, false) ->> 'total' from t.json), '80', 'importa 80');
select t.igual((select (total, anuladas, revisadas, com_ressalva)::text from provas_resumo), '(80,1,0,16)', 'resumo da prova');
select t.igual((select importar_prova(d, false) ->> 'novas' from t.json), '0', 'reimportar não duplica');
select t.igual((select count(*) from questoes), 80::bigint, 'continuam 80');

-- revisão humana sobrevive à reimportação, exceto se o gabarito mudar
update questoes set status_revisao = 'aprovada', ponto_chave = 'revisado pelo medico' where numero in (1, 2);
select t.igual((select importar_prova(jsonb_set(d, '{questoes,0,gabarito}', '"C"')) -> 'revisoes_refazer' from t.json), '[1]'::jsonb, 'prévia avisa a revisão perdida');
select importar_prova(jsonb_set(d, '{questoes,0,gabarito}', '"C"'), false) from t.json \g /dev/null
select t.igual((select string_agg(status_revisao || (ponto_chave = 'revisado pelo medico'), ',' order by numero) from questoes where numero in (1, 2)), 'nao_revisadafalse,aprovadatrue', 'preserva só a revisão ainda válida');
select t.igual((select importar_prova(d, false) -> 'gabarito_mudou' from t.json), '[1]'::jsonb, 'volta ao original');

-- edição: banco registra o revisor e mantém "correta" igual ao gabarito
select t.igual((select revisado_por::text from questoes where numero = 2), '00000000-0000-0000-0000-00000000000a', 'registra quem revisou');
update questoes set gabarito = 'D', status_revisao = 'corrigida' where numero = 5;
select t.igual((select string_agg(a ->> 'letra', '') from questoes, jsonb_array_elements(alternativas) a where numero = 5 and (a ->> 'correta')::boolean), 'D', 'correta acompanha o gabarito');
update questoes set gabarito = null, anulada = true where numero = 5;
select t.igual((select count(*) from questoes, jsonb_array_elements(alternativas) a where numero = 5 and (a ->> 'correta')::boolean), 0::bigint, 'anulada não tem correta');
select t.nega($$update questoes set alternativas = alternativas - 0 where numero = 6 and gabarito = 'A' or numero = 7 and gabarito = 'A'$$, 'gabarito sem alternativa');
select importar_prova(d, false) from t.json \g /dev/null
select t.igual((select (status_revisao, revisado_por is null)::text from questoes where numero = 5), '(nao_revisada,t)', 'reimportar com outro gabarito zera a revisão');

-- arquivos ruins não entram, nem pela metade
select t.nega($$select importar_prova(jsonb_set(d, '{questoes,5,tema}', '"humor/inventado"'), false) from t.json$$, 'tema inexistente');

-- temas novos: só entram os descritos no arquivo; a prévia avisa e não grava
create function pg_temp.com_tema(nome text) returns jsonb language sql as $$
  select jsonb_set(d, '{questoes,5,tema}', '"area-nova/tema-novo"') || jsonb_build_object('temas', jsonb_build_array(
    jsonb_build_object('id', 'area-nova/tema-novo', 'area', 'Área nova', 'nome', nome),
    jsonb_build_object('id', 'humor/depressao', 'area', 'Outra', 'nome', 'Renomeado'))) from t.json $$;
select t.igual((importar_prova(pg_temp.com_tema('Tema novo')) #>> '{temas_novos,0,id}'), 'psiquiatria/area-nova/tema-novo', 'prévia avisa tema novo');
select t.igual((select count(*) from temas where area = 'Área nova'), 0::bigint, 'prévia não cadastra tema');
select t.nega($$select importar_prova(pg_temp.com_tema(' '), false)$$, 'tema novo sem nome');
select t.igual(jsonb_array_length(importar_prova(pg_temp.com_tema('Tema novo'), false) -> 'temas_novos'), 1, 'cadastra só o que falta');
select t.igual((select nome from temas where id = 'psiquiatria/area-nova/tema-novo'), 'Tema novo', 'tema cadastrado');
select t.igual((select nome from temas where id = 'psiquiatria/humor/depressao'), 'Depressão', 'importação não renomeia tema');
select t.igual((select ordem = (select max(ordem) from temas) from temas where id = 'psiquiatria/area-nova/tema-novo'), true, 'tema novo vai para o fim');
select t.nega($$update temas set nome = 'x'$$, 'admin renomear tema');
-- excluir tema: só sem questão, contando também os temas secundários
select t.nega($$delete from temas where id = 'psiquiatria/area-nova/tema-novo'$$, 'apagar tema usado');
select t.igual((select (principais, secundarias)::text from temas_resumo where id = 'psiquiatria/area-nova/tema-novo'), '(1,0)', 'resumo conta o uso');
select importar_prova(d, false) from t.json \g /dev/null
update questoes set temas_secundarios = temas_secundarios || 'psiquiatria/area-nova/tema-novo'::text where numero = 7;
select t.igual((select (principais, secundarias)::text from temas_resumo where id = 'psiquiatria/area-nova/tema-novo'), '(0,1)', 'resumo conta o uso secundário');
select t.nega($$delete from temas where id = 'psiquiatria/area-nova/tema-novo'$$, 'apagar tema usado como secundário');
select importar_prova(d, false) from t.json \g /dev/null
select t.como('b');
select t.nega($$delete from temas where id = 'psiquiatria/area-nova/tema-novo'$$, 'ativo apagar tema');
select t.como('a');
delete from temas where id = 'psiquiatria/area-nova/tema-novo';
select t.igual((select count(*) from temas where id = 'psiquiatria/area-nova/tema-novo'), 0::bigint, 'admin apaga tema sem uso');
select t.nega($$select importar_prova(d #- '{questoes,3}', false) from t.json$$, 'arquivo sem uma questão que já existe');
select t.nega($$select importar_prova(jsonb_set(d, '{questoes,79,habilidade}', '"x"'), false) from t.json$$, 'habilidade inválida');
select t.nega($$select importar_prova(jsonb_set(d, '{questoes,3,imagens}', '[{"arquivo":"imagens/q004-1.png","descricao":"figura"}]'), false) from t.json$$, 'imagem fora do Storage');
select t.nega($$select importar_prova(jsonb_set(d, '{questoes,3,imagens}', jsonb_build_array(jsonb_build_object('arquivo', 'outra-prova/' || repeat('a', 64) || '.png', 'descricao', 'figura'))), false) from t.json$$, 'imagem de outra prova');
select t.nega($$select importar_prova(jsonb_set(d, '{versao_schema}', '"2.0"'), false) from t.json$$, 'versão desconhecida');

-- imagens: enviar antes, importar depois; trocar a imagem refaz a revisão
select t.igual((importar_prova(t.com_imagem('a')) -> 'imagem_mudou'), '[2]'::jsonb, 'prévia avisa imagem nova');
select t.nega($$select importar_prova(t.com_imagem('a'), false)$$, 'imagem que não foi enviada');
insert into storage.objects (bucket_id, name) select 'questoes', d #>> '{prova,slug}' || '/' || repeat(l, 64) || '.png' from t.json, unnest(array['a', 'b']) l;
select importar_prova(t.com_imagem('a'), false) \g /dev/null
select t.igual((select jsonb_array_length(imagens) from questoes where numero = 2), 1, 'imagem gravada');
update questoes set status_revisao = 'aprovada' where numero = 2;
select t.igual(importar_prova(t.com_imagem('a')) ->> 'revisoes_preservadas', '1', 'mesma imagem preserva revisão');
select t.igual(importar_prova(t.com_imagem('b')) -> 'revisoes_refazer', '[2]'::jsonb, 'imagem nova refaz revisão');
select t.nega($$insert into storage.objects (bucket_id, name) values ('outro', 'x')$$, 'admin enviar para outra área');
select t.nega($$delete from storage.objects where name not like 'outra-prova/%'$$, 'admin apagar imagem de prova que existe');
select t.nega($$update storage.objects set name = 'x'$$, 'admin trocar imagem');

-- admin gerencia os outros, não a si mesmo
select t.igual((select count(*) from perfis), 5::bigint, 'admin vê todos os perfis');
select t.nega($$update perfis set papel = 'aluno' where email = 'admin@teste'$$, 'admin se rebaixar');
select t.nega($$update perfis set email = 'x' where email = 'ativo@teste'$$, 'admin trocar e-mail');

-- imagens no simulado: a descrição só aparece quando a questão pode ser corrigida
create temp table fig as select m as modo, criar_simulado(m, 'figura', array[(select id from questoes where numero = 2)]) as id from unnest(array['estudo', 'prova']) m;
select t.igual((select abrir_simulado(id) #>> '{questoes,0,imagens,0,descricao}' from fig where modo = 'estudo'), 'figura', 'estudo mostra a descrição');
select t.igual((select abrir_simulado(id) #> '{questoes,0,imagens,0}' ? 'arquivo' from fig where modo = 'prova'), true, 'prova traz a imagem');
select t.igual((select abrir_simulado(id) #> '{questoes,0,imagens,0}' ? 'descricao' from fig where modo = 'prova'), false, 'prova não entrega a descrição');
delete from simulados where id in (select id from fig);

-- aluno ativo lê, não escreve nem se promove
select t.como('b');
select t.igual((select count(*) from questoes), 80::bigint, 'ativo lê questões');
select t.igual((select count(*) from perfis), 1::bigint, 'ativo só vê o próprio perfil');
select t.igual((select count(*) from storage.objects), 3::bigint, 'ativo vê imagens');
select t.nega($$insert into storage.objects (bucket_id, name) values ('questoes', 'x')$$, 'ativo enviar imagem');
select t.nega($$update perfis set papel = 'admin' where email = 'ativo@teste'$$, 'ativo virar admin');
select t.nega($$update questoes set gabarito = 'A'$$, 'ativo alterar questão');
select t.nega($$delete from questoes$$, 'ativo apagar questões');
select t.nega($$delete from provas$$, 'ativo apagar prova');
select t.nega($$delete from storage.objects$$, 'ativo apagar imagem');
select t.nega($$insert into provas (slug, nome, especialidade, gabarito_status) values ('x', 'x', 'x', 'definitivo')$$, 'ativo criar prova');
select t.nega($$insert into temas (id, especialidade, area, nome, ordem) values ('x', 'x', 'x', 'x', 1)$$, 'ativo criar tema');
select t.nega($$select importar_prova(d, false) from t.json$$, 'ativo importar');
select t.nega($$insert into perfis (id, email) values (gen_random_uuid(), 'x')$$, 'ativo criar perfil');

-- simulado em modo prova: gabarito escondido até finalizar, resposta pode mudar
select t.igual((select jsonb_array_length(mapa_questoes())), 79, 'mapa sem a anulada');
create temp table s as select criar_simulado('prova', 'teste', (select array_agg(id order by numero) from questoes where numero <= 20)) as id;
grant select on s to public;
select t.igual((select total from simulados_resumo), 19, 'simulado sem a anulada');
select t.igual((select count(*) from s, jsonb_array_elements(abrir_simulado(s.id) -> 'questoes') q
  where q ? 'gabarito' or q ? 'ponto_chave' or (q -> 'alternativas')::text ~ 'correta|justificativa'), 0::bigint, 'prova aberta não entrega gabarito');
update simulado_questoes set letra = 'A', segundos = 10;
update simulado_questoes sq set letra = q.gabarito from questoes q where q.id = questao_id and ordem <= 10;
update simulado_questoes sq set letra = case q.gabarito when 'A' then 'B' else 'A' end from questoes q where q.id = questao_id and ordem > 10;
update simulado_questoes set letra = null where ordem = 19;
select t.igual((select (respondidas, acertos)::text from simulados_resumo), '(18,)', 'acertos escondidos com a prova aberta');
select t.igual((select desempenho() -> 'geral' ->> 'respostas'), '0', 'prova aberta não entra no desempenho');
select t.nega($$update simulado_questoes set respondida_em = now() - interval '1 year'$$, 'falsificar data');
select t.nega($$insert into simulados (usuario_id, modo, descricao) values ('00000000-0000-0000-0000-00000000000e', 'prova', 'x')$$, 'criar simulado para outro');
select t.nega($$select criar_simulado('prova', 'x', '{}')$$, 'simulado vazio');
select t.nega($$select criar_simulado('prova', 'x', array(select g::bigint from generate_series(1, 201) g))$$, 'simulado grande demais');

-- outra pessoa e o admin não alcançam o simulado alheio
select t.como('e');
select t.igual((select count(*) from simulados) + (select count(*) from simulado_questoes) + (select count(*) from simulados_resumo), 0::bigint, 'outro não vê simulado alheio');
select t.igual((select abrir_simulado(id) from s), null::jsonb, 'outro não abre simulado alheio');
select t.igual((select finalizar_simulado(id) from s), false, 'outro não finaliza simulado alheio');
select t.nega($$update simulado_questoes set letra = 'C'$$, 'outro responder');
select t.nega($$delete from simulados$$, 'outro descartar');
select t.nega($$insert into simulado_questoes (simulado_id, questao_id, ordem) select s.id, q.id, 99 from s, questoes q where numero = 50$$, 'outro acrescentar questão');
select t.como('a');
select t.igual((select count(*) from simulados), 0::bigint, 'admin não vê simulado alheio');

select t.como('b');
select t.igual((select finalizar_simulado(id) from s), true, 'dono finaliza');
select t.igual((select (respondidas, acertos)::text from simulados_resumo), '(18,10)', 'nota depois de finalizar');
select t.igual((select (desempenho() -> 'geral' ->> 'respostas') || '/' || (desempenho() -> 'geral' ->> 'acertos')), '18/10', 'desempenho geral');
select t.igual((select sum((x ->> 'respostas')::int) from jsonb_array_elements(desempenho() -> 'temas') x), 18::bigint, 'temas somam o total');
select t.igual((select string_agg(x ->> 'situacao', ',' order by x ->> 'situacao') from (select distinct on (x ->> 'situacao') x from jsonb_array_elements(mapa_questoes()) x) y), 'certa,errada,nova', 'mapa traz a situação');
select t.igual((select count(*) from s, jsonb_array_elements(abrir_simulado(s.id) -> 'questoes') q where q ? 'gabarito'), 19::bigint, 'finalizado mostra gabarito');
select t.nega($$update simulado_questoes set letra = 'C'$$, 'responder depois de finalizar');
select t.nega($$update simulados set finalizado_em = null$$, 'reabrir simulado');
select t.nega($$delete from simulados$$, 'descartar simulado finalizado');

-- modo estudo: primeira resposta é definitiva
create temp table e as select criar_simulado('estudo', 'estudo', (select array_agg(id) from questoes where numero in (30, 31))) as id;
update simulado_questoes set letra = 'A' where simulado_id = (select id from e) and ordem = 1;
select t.nega($$update simulado_questoes set letra = 'B' where simulado_id = (select id from e) and ordem = 1$$, 'trocar resposta no estudo');
select t.igual((select desempenho() -> 'geral' ->> 'respostas'), '19', 'estudo conta na hora');
delete from simulados where id = (select id from e);
select t.igual((select count(*) from simulado_questoes), 19::bigint, 'descartar leva as respostas');

-- anular uma questão depois corrige o histórico
reset role;
update questoes set gabarito = null, anulada = true where numero = 1;
set role authenticated;
select t.igual((select (total, acertos)::text from simulados_resumo), '(18,9)', 'anulação posterior sai da nota');

-- pendente e bloqueado (mesmo com papel admin) não veem nada
select t.como('c');
select t.igual((select count(*) from questoes) + (select count(*) from provas) + (select count(*) from provas_resumo) + (select count(*) from temas) + (select count(*) from storage.objects), 0::bigint, 'pendente não lê conteúdo');
select t.igual((select status from perfis), 'pendente', 'pendente vê o próprio status');
select t.nega($$update perfis set status = 'ativo'$$, 'pendente se aprovar');
select t.como('d');
select t.igual((select count(*) from questoes) + (select count(*) from provas_resumo) + (select count(*) from storage.objects), 0::bigint, 'bloqueado não lê');
select t.nega($$select importar_prova(d, false) from t.json$$, 'admin bloqueado importar');
select t.nega($$delete from provas$$, 'admin bloqueado apagar prova');
select t.nega($$update perfis set status = 'ativo'$$, 'bloqueado se desbloquear');
select t.nega($$insert into simulados (modo, descricao) values ('prova', 'x')$$, 'bloqueado criar simulado');
reset role;
update perfis set status = 'bloqueado' where email = 'ativo@teste';
set role authenticated;
select t.como('b');
select t.igual((select count(*) from simulados), 0::bigint, 'suspenso perde o próprio histórico');

-- sem login
set role anon;
select set_config('request.jwt.claims', '', false) \g /dev/null
select t.nega('select * from ' || x, 'anônimo ler ' || x) from unnest(array['perfis','temas','provas','questoes','provas_resumo','simulados','simulado_questoes','simulados_resumo','temas_resumo','storage.objects']) x;
select t.nega($$select importar_prova(d) from t.json$$, 'anônimo importar');
select t.nega('select ' || f, 'anônimo ' || f) from unnest(array['mapa_questoes()', 'desempenho()', 'abrir_simulado(1)', 'finalizar_simulado(1)', $$criar_simulado('prova', 'x', '{1}')$$]) f;

reset role;
-- excluir prova leva questões, respostas e simulados que ficaram vazios; os mistos continuam
insert into provas (slug, nome, especialidade, gabarito_status) values ('outra-prova', 'Outra', 'psiquiatria', 'definitivo');
insert into questoes (chave, prova_id, numero, enunciado, alternativas, gabarito, anulada, tema_id, habilidade, ponto_chave, concordancia, origem_justificativa)
  select 'outra-prova-q001', p.id, 1, 'x', '[{"letra":"A","texto":"x"}]', 'A', false, 'psiquiatria/humor/depressao', 'conceito', 'x', 'concorda', 'conhecimento_geral'
  from provas p where slug = 'outra-prova';
set role authenticated;
select t.como('e');
select criar_simulado('prova', 'misto', array(select id from questoes where chave = 'outra-prova-q001' or numero = 2)) \g /dev/null
select criar_simulado('prova', 'só da excluída', array(select id from questoes where numero in (2, 3))) \g /dev/null
select t.como('a');
select t.nega($$delete from storage.objects$$, 'apagar imagem com a prova no ar');
delete from provas where slug <> 'outra-prova';
select t.igual((select string_agg(chave, ',') from questoes), 'outra-prova-q001', 'questões saem com a prova');
delete from storage.objects;
select t.igual((select string_agg(split_part(name, '/', 1), ',') from storage.objects), 'outra-prova', 'apaga só as imagens da prova excluída');
reset role;
select t.igual((select string_agg(descricao, ',') from simulados), 'misto', 'simulado vazio sai, misto fica');
select t.igual((select count(*) from simulado_questoes), 1::bigint, 'respostas da prova excluída saem');

\echo OK: todas as regras de acesso passaram

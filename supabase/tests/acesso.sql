-- Tenta burlar as regras como cada tipo de usuário. Falha com exceção se conseguir.
\set ON_ERROR_STOP on
\set QUIET on
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@teste', '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-00000000000b', 'ativo@teste', '{}'),
  ('00000000-0000-0000-0000-00000000000c', 'pendente@teste', '{}'),
  ('00000000-0000-0000-0000-00000000000d', 'bloqueado@teste', '{}');
update perfis set papel = 'admin', status = 'ativo' where email = 'admin@teste';
update perfis set status = 'ativo' where email = 'ativo@teste';
update perfis set status = 'bloqueado', papel = 'admin' where email = 'bloqueado@teste';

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

-- arquivos ruins não entram, nem pela metade
select t.nega($$select importar_prova(jsonb_set(d, '{questoes,5,tema}', '"humor/inventado"'), false) from t.json$$, 'tema inexistente');
select t.nega($$select importar_prova(d #- '{questoes,3}', false) from t.json$$, 'arquivo sem uma questão que já existe');
select t.nega($$select importar_prova(jsonb_set(d, '{questoes,79,habilidade}', '"x"'), false) from t.json$$, 'habilidade inválida');
select t.nega($$select importar_prova(jsonb_set(d, '{questoes,3,imagens}', '[{"arquivo":"a","descricao":"b"}]'), false) from t.json$$, 'imagem sem suporte');
select t.nega($$select importar_prova(jsonb_set(d, '{versao_schema}', '"2.0"'), false) from t.json$$, 'versão desconhecida');

-- admin gerencia os outros, não a si mesmo
select t.igual((select count(*) from perfis), 4::bigint, 'admin vê todos os perfis');
select t.nega($$update perfis set papel = 'aluno' where email = 'admin@teste'$$, 'admin se rebaixar');
select t.nega($$update perfis set email = 'x' where email = 'ativo@teste'$$, 'admin trocar e-mail');

-- aluno ativo lê, não escreve nem se promove
select t.como('b');
select t.igual((select count(*) from questoes), 80::bigint, 'ativo lê questões');
select t.igual((select count(*) from perfis), 1::bigint, 'ativo só vê o próprio perfil');
select t.nega($$update perfis set papel = 'admin' where email = 'ativo@teste'$$, 'ativo virar admin');
select t.nega($$update questoes set gabarito = 'A'$$, 'ativo alterar questão');
select t.nega($$delete from questoes$$, 'ativo apagar questões');
select t.nega($$insert into provas (slug, nome, especialidade, gabarito_status) values ('x', 'x', 'x', 'definitivo')$$, 'ativo criar prova');
select t.nega($$select importar_prova(d, false) from t.json$$, 'ativo importar');
select t.nega($$insert into perfis (id, email) values (gen_random_uuid(), 'x')$$, 'ativo criar perfil');

-- pendente e bloqueado (mesmo com papel admin) não veem nada
select t.como('c');
select t.igual((select count(*) from questoes) + (select count(*) from provas) + (select count(*) from provas_resumo) + (select count(*) from temas), 0::bigint, 'pendente não lê conteúdo');
select t.igual((select status from perfis), 'pendente', 'pendente vê o próprio status');
select t.nega($$update perfis set status = 'ativo'$$, 'pendente se aprovar');
select t.como('d');
select t.igual((select count(*) from questoes) + (select count(*) from provas_resumo), 0::bigint, 'bloqueado não lê');
select t.nega($$select importar_prova(d, false) from t.json$$, 'admin bloqueado importar');
select t.nega($$update perfis set status = 'ativo'$$, 'bloqueado se desbloquear');

-- sem login
set role anon;
select set_config('request.jwt.claims', '', false) \g /dev/null
select t.nega('select * from ' || x, 'anônimo ler ' || x) from unnest(array['perfis','temas','provas','questoes','provas_resumo']) x;
select t.nega($$select importar_prova(d) from t.json$$, 'anônimo importar');

reset role;
\echo OK: todas as regras de acesso passaram

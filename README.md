# Anamnese

Banco de questões de residência médica comentadas. O nome exibido fica em `web/vite.config.ts`; o repositório e o projeto no Supabase ainda se chamam `plantao`.

| Pasta | O que é |
|---|---|
| `.claude/skills/extrair-prova/` | Skill que transforma prova e gabarito em PDF no `.zip` que o site importa |
| `provas/` | Provas já extraídas |
| `supabase/` | Migrações do banco e testes das regras de acesso |
| `web/` | Front (React + Vite), publicado como arquivos estáticos |

Não há servidor próprio: o navegador fala com o Supabase, e as regras de acesso (RLS) ficam no banco. Por isso toda tabela nova precisa de RLS, `grant` explícito e um caso em `supabase/tests/acesso.sql`.

## Supabase

O projeto se chama `plantao` (ref `kgdcpmafnmaksjkpjhhm`, São Paulo, plano gratuito). As migrações de `supabase/migrations/` já foram aplicadas nele, e `web/.env` já tem a URL e a chave **publicável**. A chave secreta nunca entra no front.

Para recriar em outro projeto, rode as migrações em ordem de nome no SQL Editor e ajuste `web/.env` a partir de `web/.env.example`.

### Contas

O acesso é por e-mail e senha, sem cadastro público e sem envio de e-mails. O admin cria a conta em Usuários, copia os dados e entrega à pessoa, que pode trocar a senha em Minha senha. Quem esquecer a senha pede uma nova ao admin.

Criar conta e redefinir senha passam pela função `supabase/functions/usuarios`, porque exigem a chave secreta. Ela já está publicada, com `verify_jwt` ligado, e confere se quem chama é admin ativo.

Em [Authentication > Sign In / Providers](https://supabase.com/dashboard/project/kgdcpmafnmaksjkpjhhm/auth/providers), desligue "Allow new users to sign up". Mesmo que fique ligado, uma conta criada por fora nasce pendente e não vê nada.

### Primeiro admin

Em [Authentication > Users](https://supabase.com/dashboard/project/kgdcpmafnmaksjkpjhhm/auth/users), use Add user > Create new user, com e-mail, senha e a confirmação automática marcada. Depois execute uma única vez no SQL Editor:

```sql
update public.perfis set papel = 'admin', status = 'ativo' where email = 'seu@email.com';
```

## Simulados e desempenho

- Cada pessoa só vê os próprios simulados e respostas; nem o admin vê os dos outros.
- No modo estudo, a correção aparece a cada questão e a resposta é definitiva. No modo prova, `abrir_simulado` só entrega gabarito e comentários depois de finalizar.
- O acerto não é gravado: é calculado contra o gabarito atual. Se a banca mudar o gabarito ou anular uma questão, reimporte a prova e o histórico se corrige.

## Revisão das questões

Em Provas, abra uma prova para ver, buscar e filtrar as questões. O admin pode editar ou aprovar cada uma, e o banco registra quem revisou e quando.

Reimportar a prova mantém a revisão só quando enunciado, alternativas e gabarito são iguais aos do arquivo. Se você corrigiu um desses no site, corrija também no `questoes.json`; a prévia da importação avisa quais revisões seriam refeitas.

## Excluir uma prova

Abra a prova e use Excluir prova (só admin). Saem as questões, as imagens e as respostas de todos os usuários a elas; simulado que fica sem questões também some. Não dá para desfazer.

## Temas


O `.zip` da skill leva a lista de temas da especialidade, e a importação cadastra os que faltam. A prévia mostra quais áreas entram. Tema que já existe não é renomeado pela importação. Tema usado numa questão e ausente da lista é recusado.

Em Temas, o admin exclui os que não têm nenhuma questão, nem como tema secundário. Um tema excluído volta se uma importação posterior o trouxer na lista.

## Imagens

A skill gera `provas/<slug>/<slug>.zip`, com o `questoes.json` e as imagens. Envie esse arquivo em Importar, sem descompactar. As imagens vão para a área privada `questoes` do Storage: só usuário ativo lê, só admin envia, ninguém altera. O admin só apaga as de prova já excluída.

- O caminho é `<slug>/<sha256>.<ext>`. Imagem trocada vira arquivo novo, e a questão volta a precisar de revisão.
- No modo prova, a descrição da imagem só chega ao navegador depois de finalizar, porque pode entregar a resposta.
- O navegador só calcula o hash em HTTPS ou em `localhost`; publique o site com HTTPS.

## Rodar e publicar

```bash
cd web && npm install && npm run dev
```

```bash
cd web && npm run build
```

O build sai em `web/dist/`. As variáveis do `.env` são embutidas nele, então mudou o `.env`, gere de novo. No nginx da VPS:

```nginx
server {
    server_name seu-dominio.com;
    root /var/www/plantao;
    location / { try_files $uri /index.html; }
    location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; }
}
```

## Testes

Precisam de um Postgres local, informado por `PGHOST`, `PGPORT` e `PGUSER`. Criam um banco temporário e o apagam no fim. Com Docker:

```bash
docker run -d --rm --name plantao-teste -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1:5499:5432 postgres:16
```

```bash
./supabase/tests/rodar.sh
```

```bash
cd web && npm test
```

O primeiro também precisa do `psql`. O segundo usa o Chrome instalado na máquina e o Deno (instalado pelo npm) e imita só a API do Supabase; as regras do banco e a função `usuarios` são as reais.

## Limites atuais

- O plano gratuito pausa o projeto após uma semana sem uso e não faz backup. Agende um `pg_dump` na VPS antes de haver dados que importem.

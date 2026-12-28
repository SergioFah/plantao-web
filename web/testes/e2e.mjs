// Fluxo completo no navegador. Precisa de Postgres local (PGHOST, PGPORT, PGUSER) e do Chrome instalado (ou CHROME=caminho).
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import pg from 'pg'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { CHAVE_SECRETA, subir } from './supabase-falso.mjs'

const raiz = join(import.meta.dirname, '../..')
const fotos = process.env.FOTOS ?? join(tmpdir(), 'simulados-fotos')
mkdirSync(fotos, { recursive: true })
const banco = `e2e_simulados_${process.pid}`
const API = 54399, WEB = 54398, FUNCAO = 54397
const jsonProva = join(raiz, 'provas/enare-2025-2026-psicoterapia/questoes.json')

async function sql(database, texto) {
  const c = new pg.Client({ database })
  await c.connect()
  try { await c.query(texto) } finally { await c.end() }
}
const pastaDeno = join(import.meta.dirname, '../node_modules/@deno')
const exeDeno = readdirSync(pastaDeno).flatMap((d) => ['deno', 'deno.exe'].map((n) => join(pastaDeno, d, n))).find(existsSync)

await sql('postgres', `create database ${banco}`)
let api, web, navegador, deno
try {
  const arquivos = [join(raiz, 'supabase/tests/supabase_local.sql'),
    ...readdirSync(join(raiz, 'supabase/migrations')).sort().map((m) => join(raiz, 'supabase/migrations', m))]
  for (const f of arquivos) await sql(banco, readFileSync(f, 'utf8'))
  api = await subir({ porta: API, banco, funcoes: `http://127.0.0.1:${FUNCAO}` })
  deno = spawn(exeDeno, ['run', '--no-config', '--node-modules-dir=none', '--allow-net', '--allow-env', join(raiz, 'supabase/functions/usuarios/index.ts')], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${FUNCAO}`, SUPABASE_URL: `http://127.0.0.1:${API}`, SUPABASE_SECRET_KEYS: JSON.stringify({ default: CHAVE_SECRETA }) },
  })
  for (let i = 0; ; i++) {
    if (await fetch(`http://127.0.0.1:${FUNCAO}`).then((r) => r.status === 405, () => false)) break
    if (i > 150) throw new Error('a função não subiu')
    await new Promise((ok) => setTimeout(ok, 200))
  }

  process.env.VITE_SUPABASE_URL = `http://127.0.0.1:${API}`
  process.env.VITE_SUPABASE_KEY = 'sb_publishable_teste'
  const outDir = join(tmpdir(), `simulados-dist-${process.pid}`)
  await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
  web = await preview({ logLevel: 'error', build: { outDir }, preview: { port: WEB, host: '127.0.0.1', strictPort: true } })
  navegador = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' })

  const URL_WEB = `http://127.0.0.1:${WEB}`
  async function abrir(opcoes = {}) {
    const ctx = await navegador.newContext({ viewport: { width: 1280, height: 800 }, ...opcoes })
    const p = await ctx.newPage()
    p.setDefaultTimeout(8000)
    p.erros = []
    p.on('pageerror', (e) => p.erros.push(e.message))
    await p.goto(URL_WEB)
    return p
  }
  const botao = (p, nome) => p.locator('form').getByRole('button', { name: nome })
  async function entrar(p, email, senha) {
    await p.getByLabel('E-mail').fill(email)
    await p.getByLabel('Senha').fill(senha)
    await botao(p, 'Entrar').click()
  }
  const titulo = (p, t) => p.getByRole('heading', { level: 1, name: t }).waitFor({ timeout: 5000 })
  const semRolagemLateral = async (p) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'rolagem lateral')

  // Login
  const visitante = await abrir()
  await titulo(visitante, 'Anamnese')
  assert.equal(await visitante.title(), 'Anamnese')
  await visitante.screenshot({ path: join(fotos, 'login.png') })
  await entrar(visitante, 'ninguem@teste.com', 'qualquer-senha')
  await visitante.getByText('E-mail ou senha incorretos.').waitFor()
  const celular = await abrir({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })
  await semRolagemLateral(celular)
  await celular.screenshot({ path: join(fotos, 'login-celular-escuro.png') })
  await celular.setViewportSize({ width: 820, height: 1000 })
  await celular.screenshot({ path: join(fotos, 'login-tablet.png') })

  // Conta criada por fora do painel fica pendente
  await api.criarConta('admin@teste.com', 'senha-da-ana', { full_name: 'Ana Admin' })
  const admin = await abrir({ permissions: ['clipboard-read', 'clipboard-write'] })
  await entrar(admin, 'admin@teste.com', 'senha-da-ana')
  await titulo(admin, 'Falta liberar seu acesso')
  await admin.screenshot({ path: join(fotos, 'aguardando.png') })
  await api.pool.query(`update perfis set papel = 'admin', status = 'ativo' where email = 'admin@teste.com'`)
  await admin.getByRole('button', { name: 'Verificar de novo' }).click()
  await titulo(admin, 'Simulados')

  // Admin importa: arquivo ruim é recusado, o bom passa pela prévia
  await admin.getByRole('link', { name: 'Provas', exact: true }).click()
  await titulo(admin, 'Provas')
  await admin.getByRole('link', { name: 'Importar a primeira' }).click()
  const ruim = JSON.parse(readFileSync(jsonProva))
  ruim.questoes[4].alternativas[1].justificativa = 'curta'
  delete ruim.questoes[9].tema
  const enviar = (o) => admin.locator('input[type=file]').setInputFiles({ name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)) })
  await enviar('{quebrado')
  await admin.getByText('não é um JSON válido').waitFor()
  await enviar(ruim)
  await admin.getByText('Questão 5 › alternativa B › justificativa: texto vazio ou curto demais').waitFor()
  await admin.getByText('Questão 10: falta o campo "tema"').waitFor()
  await admin.screenshot({ path: join(fotos, 'importar-erro.png') })
  await enviar(readFileSync(jsonProva, 'utf8'))
  await titulo(admin, 'Conferir antes de importar')
  assert.equal((await api.pool.query('select count(*)::int n from questoes')).rows[0].n, 0, 'prévia gravou')
  await admin.screenshot({ path: join(fotos, 'importar-previa.png') })
  await admin.getByRole('button', { name: 'Importar 80 questões' }).click()
  await titulo(admin, 'Prova importada')
  assert.equal((await api.pool.query('select count(*)::int n from questoes')).rows[0].n, 80)
  await admin.getByRole('link', { name: 'Ver provas' }).click()
  await admin.getByText('80 questões em 1 prova.').waitFor()
  await admin.screenshot({ path: join(fotos, 'provas.png') })

  // Admin busca, edita e aprova questões
  await admin.getByRole('link', { name: 'ENARE 2025/2026' }).click()
  await admin.getByText('80 questões, 0 revisadas.').waitFor()
  await admin.getByLabel('Buscar').fill('wernicke')
  const q33 = admin.locator('.comentada').filter({ hasText: 'Álcool' }).first()
  await q33.locator('summary').click()
  await admin.screenshot({ path: join(fotos, 'prova-questao.png'), fullPage: true })
  await q33.getByRole('button', { name: 'Editar' }).click()
  await q33.getByLabel('Justificativa').first().fill('Justificativa escrita pelo médico.')
  await q33.getByLabel('Gabarito').selectOption('C')
  await q33.getByText('recalcula a nota').waitFor()
  await q33.getByLabel('Gabarito').selectOption('B')
  await q33.getByLabel('Para lembrar').fill('   ')
  await q33.getByRole('button', { name: 'Salvar' }).click()
  await q33.getByText('Preencha o enunciado').waitFor()
  await q33.getByLabel('Para lembrar').fill('Tiamina antes da glicose.')
  await admin.screenshot({ path: join(fotos, 'prova-editar.png'), fullPage: true })
  await q33.getByRole('button', { name: 'Salvar' }).click()
  await q33.getByText('Justificativa escrita pelo médico.').waitFor()
  assert.equal(await q33.getByText('sem revisão médica').count(), 0)
  const editada = (await api.pool.query('select * from questoes where numero = 33')).rows[0]
  assert.deepEqual([editada.status_revisao, editada.ponto_chave, editada.gabarito, editada.alternativas.length, editada.alternativas.filter((a) => a.correta).map((a) => a.letra).join()],
    ['corrigida', 'Tiamina antes da glicose.', 'B', 5, 'B'])
  await admin.getByLabel('Buscar').fill('34')
  await admin.locator('.comentada summary').click()
  await admin.getByRole('button', { name: 'Aprovar como está' }).click()
  await admin.getByText('80 questões, 2 revisadas.').waitFor()
  await admin.getByLabel('Buscar').fill('')
  await admin.getByLabel('Mostrar').selectOption('revisada')
  assert.equal(await admin.locator('.comentada').count(), 2)

  // Admin cria a conta do médico e entrega os dados
  await admin.getByRole('link', { name: 'Usuários' }).click()
  await admin.getByRole('button', { name: 'Novo usuário' }).click()
  await admin.getByLabel('Nome').fill('Caio Médico')
  await admin.getByLabel('E-mail').fill('admin@teste.com')
  await admin.getByRole('button', { name: 'Criar usuário' }).click()
  await admin.getByText('Já existe uma conta com este e-mail.').waitFor()
  await admin.getByLabel('E-mail').fill('Medico@teste.com')
  await admin.screenshot({ path: join(fotos, 'novo-usuario.png') })
  await admin.getByRole('button', { name: 'Criar usuário' }).click()
  await admin.getByRole('button', { name: 'Copiar acesso' }).click()
  const copiado = await admin.evaluate(() => navigator.clipboard.readText())
  const senhaDada = copiado.match(/^Senha: (\S{14})$/m)[1]
  assert.match(copiado, /^E-mail: medico@teste.com$/m)
  await admin.getByText('Caio Médico').waitFor()
  await admin.screenshot({ path: join(fotos, 'usuarios.png'), fullPage: true })

  // Médico entra direto e troca a senha
  const medico = await abrir()
  await entrar(medico, 'medico@teste.com', senhaDada)
  await titulo(medico, 'Simulados')
  await medico.getByRole('link', { name: 'Minha senha' }).click()
  await medico.getByLabel('Senha nova').fill('curta')
  await medico.getByRole('button', { name: 'Trocar senha' }).click()
  assert.equal(api.contas.get('medico@teste.com').senha, senhaDada, 'aceitou senha curta')
  await medico.getByLabel('Senha nova').fill('senha-do-caio')
  await medico.getByRole('button', { name: 'Trocar senha' }).click()
  await medico.getByText('Senha trocada.').waitFor()
  assert.equal(api.contas.get('medico@teste.com').senha, 'senha-do-caio')

  // A função recusa quem não é admin, sem depender da tela
  const chamar = (token, corpo) => fetch(`http://127.0.0.1:${API}/functions/v1/usuarios`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(corpo) })
  const tokenDe = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('sb-127-auth-token')).access_token)
  const idAdmin = api.contas.get('admin@teste.com').id
  const invasao = { acao: 'senha', id: idAdmin, senha: 'senha-roubada' }
  for (const t of [await tokenDe(medico), 'sb_publishable_teste', '']) assert.equal((await chamar(t, invasao)).status, 403)
  await api.pool.query(`update perfis set status = 'bloqueado' where id = $1`, [idAdmin])
  assert.equal((await chamar(await tokenDe(admin), invasao)).status, 403, 'admin suspenso usou a função')
  await api.pool.query(`update perfis set status = 'ativo' where id = $1`, [idAdmin])
  assert.equal(api.contas.get('admin@teste.com').senha, 'senha-da-ana')
  const doAdmin = await tokenDe(admin)
  for (const ruim of [null, { acao: 'senha', id: idAdmin, senha: 'curta' }, { acao: 'senha', id: '../x', senha: 'senha-longa-ok' }, { acao: 'apagar', senha: 'senha-longa-ok' }])
    assert.equal((await chamar(doAdmin, ruim)).status, 400)
  assert.equal(await medico.getByRole('link', { name: 'Importar' }).count(), 0)
  await medico.goto(`http://127.0.0.1:${WEB}/importar`)
  await titulo(medico, 'Simulados')
  await medico.setViewportSize({ width: 390, height: 844 })
  await semRolagemLateral(medico)
  await medico.setViewportSize({ width: 1280, height: 800 })

  await medico.getByRole('link', { name: 'Provas', exact: true }).click()
  await medico.getByRole('link', { name: 'ENARE 2025/2026' }).click()
  await medico.locator('.comentada summary').first().click()
  await medico.getByText('Resposta certa').waitFor()
  assert.equal(await medico.getByRole('button', { name: 'Editar' }).count(), 0, 'aluno vê edição')
  await medico.getByRole('link', { name: 'Simulados' }).click()

  // Modo estudo: filtra por área, responde e vê o comentário na hora
  const foto = (p, nome) => p.screenshot({ path: join(fotos, `${nome}.png`), fullPage: true, animations: 'disabled' })
  const gabaritos = new Map((await api.pool.query('select numero, gabarito from questoes')).rows.map((q) => [q.numero, q.gabarito]))
  const numeroAtual = async (p) => Number((await p.locator('.questao .nota').first().textContent()).match(/questão (\d+)/)[1])
  const marcar = (p, letra) => p.locator(`.alternativa .opcao:has(input[value=${letra}])`).click()
  const outra = (l) => (l === 'A' ? 'B' : 'A')
  await medico.getByRole('link', { name: 'Novo simulado' }).click()
  await medico.getByText('79 questões disponíveis.').waitFor()
  await medico.getByLabel('Psicofarmacologia').check()
  await foto(medico, 'novo-simulado')
  await medico.getByLabel('Quantidade').fill('3')
  await medico.getByRole('button', { name: 'Começar com 3 questões' }).click()
  await titulo(medico, 'Questão 1 de 3')
  await marcar(medico, outra(gabaritos.get(await numeroAtual(medico))))
  assert.equal(await medico.getByText('Para lembrar:').count(), 0, 'comentou antes de responder')
  await medico.getByRole('button', { name: 'Responder' }).click()
  await medico.getByText('Resposta certa').waitFor()
  await medico.getByText('Sua resposta', { exact: true }).waitFor()
  await foto(medico, 'estudo-corrigida')
  await medico.getByRole('button', { name: 'Próxima' }).click()
  await marcar(medico, gabaritos.get(await numeroAtual(medico)))
  await medico.getByRole('button', { name: 'Responder' }).click()
  await medico.getByText('Você acertou').waitFor()
  await medico.getByRole('link', { name: 'Simulados' }).click()
  await medico.getByRole('link', { name: 'Continuar (2/3)' }).click()
  await titulo(medico, 'Questão 3 de 3')
  let aviso
  medico.on('dialog', (d) => { aviso = d.message(); void d.accept() })
  await medico.getByRole('button', { name: 'Finalizar' }).click()
  await titulo(medico, '33% de acerto')
  assert.match(aviso, /1 questão ficou em branco/)

  // Modo prova no celular: gabarito não chega ao navegador, dá para trocar, nota só no fim
  await medico.setViewportSize({ width: 390, height: 844 })
  await medico.getByRole('link', { name: 'Novo simulado' }).click()
  await medico.getByLabel('Só no final').check()
  await medico.getByLabel('Que ainda não respondi').check()
  await medico.getByText('77 questões disponíveis.').waitFor()
  await semRolagemLateral(medico)
  await medico.getByLabel('Quantidade').fill('10')
  const aberta = medico.waitForResponse((r) => r.url().includes('abrir_simulado') && r.request().method() === 'POST')
  await medico.getByRole('button', { name: 'Começar com 10 questões' }).click()
  assert.doesNotMatch(await (await aberta).text(), /"(gabarito|justificativa|correta|ponto_chave)":/)
  for (let i = 1; i <= 10; i++) {
    await titulo(medico, `Questão ${i} de 10`)
    const certa = gabaritos.get(await numeroAtual(medico))
    await marcar(medico, outra(certa))
    if (i <= 7) await marcar(medico, certa)
    if (i === 3) { await semRolagemLateral(medico); await foto(medico, 'prova-celular') }
    if (i < 10) await medico.getByRole('button', { name: 'Próxima' }).click()
  }
  await medico.getByRole('button', { name: 'Finalizar' }).click()
  await titulo(medico, '70% de acerto')
  await semRolagemLateral(medico)
  await medico.setViewportSize({ width: 1280, height: 800 })
  await medico.getByLabel('Só as que errei').check()
  assert.equal(await medico.locator('.comentada').count(), 3)
  await medico.locator('.comentada summary').first().click()
  await foto(medico, 'resultado')

  // Falha ao salvar volta atrás e avisa
  await medico.getByRole('link', { name: 'Novo simulado' }).click()
  await medico.getByLabel('Só no final').check()
  await medico.getByLabel('Que errei na última vez').check()
  await medico.getByText('4 questões disponíveis.').waitFor()
  await medico.getByRole('button', { name: 'Começar com 4 questões' }).click()
  await titulo(medico, 'Questão 1 de 4')
  await medico.route('**/rest/v1/simulado_questoes*', (r) => r.abort())
  await marcar(medico, 'A')
  await medico.getByText('A resposta não foi salva').waitFor()
  assert.equal(await medico.locator('.bolha.marcada').count(), 0)
  await medico.unroute('**/rest/v1/simulado_questoes*')
  await medico.getByRole('link', { name: 'Simulados' }).click()
  await foto(medico, 'simulados')
  await medico.getByRole('button', { name: 'Descartar' }).click()
  await medico.getByRole('button', { name: 'Descartar' }).waitFor({ state: 'detached' })

  // Desempenho soma os dois simulados finalizados, só da própria pessoa
  await medico.getByRole('link', { name: 'Desempenho' }).click()
  await titulo(medico, 'Desempenho')
  await medico.locator('dl').getByText('67%').waitFor()
  await medico.locator('.barras details').first().locator('summary').click()
  await foto(medico, 'desempenho')
  await medico.setViewportSize({ width: 390, height: 844 })
  await semRolagemLateral(medico)
  await foto(medico, 'desempenho-celular')
  await medico.emulateMedia({ colorScheme: 'dark' })
  await medico.setViewportSize({ width: 1280, height: 800 })
  await medico.getByRole('link', { name: 'Simulados' }).click()
  await medico.getByRole('link', { name: 'Psicofarmacologia' }).click()
  await medico.locator('.comentada summary').first().click()
  await foto(medico, 'resultado-escuro')
  await medico.emulateMedia({ colorScheme: 'light' })
  await medico.getByRole('link', { name: 'Desempenho', exact: true }).click()
  const vista = await abrir()
  await entrar(vista, 'admin@teste.com', 'senha-da-ana')
  await vista.getByRole('link', { name: 'Desempenho' }).click()
  await vista.getByText('aparecem aqui depois das primeiras respostas').waitFor()

  // Prova com imagens: pede as que faltam, envia, grava e mostra
  const comFigura = JSON.parse(readFileSync(jsonProva))
  comFigura.prova.slug = 'prova-com-figura'
  comFigura.prova.nome = 'Prova com figura'
  comFigura.questoes = comFigura.questoes.slice(0, 3)
  for (const q of comFigura.questoes) q.chave = q.chave.replace(/^.*-q/, 'prova-com-figura-q')
  // Especialidade que o banco não conhece: os temas entram pela importação
  comFigura.prova.especialidade = 'especialidade-nova'
  comFigura.temas = [...new Set(comFigura.questoes.flatMap((q) => [q.tema, ...q.temas_secundarios]))].map((id, i) => ({ id, area: 'Área inédita', nome: `Tema inédito ${i + 1}` }))
  comFigura.questoes[1].imagens = [{ arquivo: 'imagens/q002-1.png', descricao: 'Traçado de eletroencefalograma' }]
  comFigura.questoes[2].imagens = [{ arquivo: 'imagens/q003-1.png', descricao: 'Corte de ressonância' }]
  const png = (cor) => vista.evaluate((c) => { const t = document.createElement('canvas'); t.width = 900; t.height = 360; const x = t.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 360); x.strokeStyle = c; x.lineWidth = 3; x.beginPath(); for (let i = 0; i < 900; i++) x.lineTo(i, 180 + 90 * Math.sin(i / 14) * Math.sin(i / 90)); x.stroke(); return t.toDataURL('image/png').split(',')[1] }, cor).then((b) => Buffer.from(b, 'base64'))
  const figura = async (name, cor) => ({ name, mimeType: 'image/png', buffer: await png(cor) })
  const arquivoJson = { name: 'questoes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(comFigura)) }
  const seletor = vista.locator('input[type=file]')
  await vista.getByRole('link', { name: 'Importar', exact: true }).click()
  await seletor.setInputFiles([{ name: 'q002-1.gif', mimeType: 'image/gif', buffer: Buffer.from('x') }])
  await vista.getByText('Envie o .zip gerado pela skill.').waitFor()
  await seletor.setInputFiles([arquivoJson, await figura('q002-1.png', '#111')])
  await vista.getByText('Falta 1: q003-1.png').waitFor()
  await vista.screenshot({ path: join(fotos, 'importar-imagens.png') })
  await seletor.setInputFiles([await figura('q003-1.png', '#a00')])
  await titulo(vista, 'Conferir antes de importar')
  assert.equal(api.arquivos.size, 0, 'prévia enviou imagem')
  await vista.getByText(`Temas que serão cadastrados: ${comFigura.temas.length} (Área inédita)`).waitFor()
  await vista.screenshot({ path: join(fotos, 'importar-temas.png') })
  api.falharEnvio.ligado = true
  await vista.getByRole('button', { name: 'Importar 3 questões' }).click()
  await vista.getByText('A prova não foi gravada.').waitFor()
  assert.equal((await api.pool.query('select count(*)::int n from provas')).rows[0].n, 1, 'gravou sem as imagens')
  api.falharEnvio.ligado = false
  const pacote = (arquivos) => ({ name: 'prova-com-figura.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(arquivos)) })
  const conteudo = { 'questoes.json': strToU8(JSON.stringify(comFigura)), 'imagens/q002-1.png': await png('#111'), 'imagens/q003-1.png': await png('#a00') }
  await seletor.setInputFiles([{ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('quebrado') }])
  await vista.getByText('não deu para abrir o .zip').waitFor()
  await seletor.setInputFiles([pacote({ 'outro.json': strToU8('{}') })])
  await vista.getByText('não tem o questoes.json').waitFor()
  await seletor.setInputFiles([pacote({ 'a/questoes.json': strToU8('{}'), 'b/questoes.json': strToU8('{}') })])
  await vista.getByText('tem mais de uma prova').waitFor()
  // O .zip da skill e, depois, a pasta inteira compactada à mão: a segunda vez encontra as imagens já enviadas
  const pasta = { 'p/prova.base.json': strToU8('{}'), 'p/relatorio.md': strToU8('x'), '__MACOSX/p/._q002-1.png': strToU8('x'),
    ...Object.fromEntries(Object.entries(conteudo).map(([n, d]) => [`p/${n}`, d])) }
  for (const [zip, botaoFinal] of [[conteudo, 'Importar 3 questões'], [pasta, 'Atualizar prova']]) {
    await seletor.setInputFiles([pacote(zip)])
    await vista.getByRole('button', { name: botaoFinal }).click()
    await titulo(vista, 'Prova importada')
    await vista.getByRole('button', { name: 'Importar outra' }).click()
  }
  assert.equal(api.arquivos.size, 2)
  await seletor.setInputFiles([arquivoJson, await figura('q002-1.png', '#0a0'), await figura('q003-1.png', '#a00')])
  await vista.getByText('Mudou a imagem: 2').waitFor()
  await vista.getByRole('button', { name: 'Cancelar' }).click()
  await vista.getByRole('link', { name: 'Provas', exact: true }).click()
  await vista.getByRole('link', { name: 'Prova com figura' }).click()
  await titulo(vista, 'Prova com figura')
  await vista.getByText('Tema inédito 1').first().waitFor()
  await vista.locator('.comentada summary').nth(0).click()
  await vista.getByText('Resposta certa').waitFor()
  assert.equal(await vista.locator('.figura').count(), 0, 'questão 1 não tem figura')
  await vista.locator('.comentada summary').nth(1).click()
  const carregou = () => vista.waitForFunction(() => document.querySelector('.figura img')?.naturalWidth === 900)
  await vista.getByAltText('Traçado de eletroencefalograma').waitFor()
  await carregou()
  await foto(vista, 'questao-com-figura')
  await vista.setViewportSize({ width: 390, height: 844 })
  await semRolagemLateral(vista)
  await vista.setViewportSize({ width: 1280, height: 800 })
  await vista.locator('.comentada').nth(1).getByRole('button', { name: 'Editar' }).click()
  await vista.locator('.editor').getByAltText('Traçado de eletroencefalograma').waitFor()

  // Modo prova: a figura aparece, a descrição só depois de finalizar
  const idFigura = (await api.pool.query(`select id from questoes where chave = 'prova-com-figura-q002'`)).rows[0].id
  const idSimulado = (await vista.evaluate(async ([api, questao]) => {
    const token = JSON.parse(localStorage.getItem('sb-127-auth-token')).access_token
    const r = await fetch(`${api}/rest/v1/rpc/criar_simulado`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ p_modo: 'prova', p_descricao: 'Figura', p_questoes: [questao] }) })
    return r.json()
  }, [`http://127.0.0.1:${API}`, Number(idFigura)]))
  const comImagem = vista.waitForResponse((r) => r.url().includes('abrir_simulado') && r.request().method() === 'POST')
  await vista.goto(`${URL_WEB}/simulado/${idSimulado}`)
  assert.doesNotMatch(await (await comImagem).text(), /eletroencefalograma/)
  await vista.getByAltText('Imagem 1 da questão').waitFor()
  await carregou()
  await foto(vista, 'prova-com-figura')
  vista.on('dialog', (d) => void d.accept())
  await vista.getByRole('button', { name: 'Finalizar' }).click()
  await titulo(vista, '0% de acerto')
  await vista.locator('.comentada summary').click()
  await vista.getByAltText('Traçado de eletroencefalograma').waitFor()

  // Temas: só os sem questão podem sair
  await vista.getByRole('link', { name: 'Temas' }).click()
  await titulo(vista, 'Temas')
  await vista.getByRole('heading', { name: 'Tema inédito 1', exact: true }).waitFor()
  assert.equal(await vista.getByRole('button', { name: 'Excluir Tema inédito 1', exact: true }).count(), 0, 'ofereceu excluir tema em uso')
  await foto(vista, 'temas')
  await vista.setViewportSize({ width: 390, height: 844 })
  await semRolagemLateral(vista)
  await vista.setViewportSize({ width: 1280, height: 800 })

  // Excluir prova: leva questões e imagens; se as imagens falharem, dá para repetir
  await vista.getByRole('link', { name: 'Provas', exact: true }).click()
  await vista.getByRole('link', { name: 'Prova com figura' }).click()
  await vista.getByRole('button', { name: 'Excluir prova' }).waitFor()
  await foto(vista, 'prova-excluir')
  api.falharEnvio.ligado = true
  await vista.getByRole('button', { name: 'Excluir prova' }).click()
  await vista.getByText('algumas imagens dela continuam guardadas').waitFor()
  api.falharEnvio.ligado = false
  await vista.getByRole('button', { name: 'Apagar as imagens' }).click()
  await vista.getByText('80 questões em 1 prova.').waitFor()
  assert.equal(api.arquivos.size, 0, 'sobrou imagem')
  assert.equal((await api.pool.query(`select count(*)::int n from simulados where descricao = 'Figura'`)).rows[0].n, 0, 'sobrou simulado vazio')
  await vista.getByRole('link', { name: 'Temas' }).click()
  await vista.getByLabel('Mostrar só os sem questões').check()
  await vista.getByRole('button', { name: 'Excluir Tema inédito 1', exact: true }).click()
  await vista.getByRole('heading', { name: 'Tema inédito 1', exact: true }).waitFor({ state: 'detached' })
  assert.equal((await api.pool.query(`select count(*)::int n from temas where nome = 'Tema inédito 1'`)).rows[0].n, 0)
  await medico.goto(`${URL_WEB}/provas`)
  await medico.getByRole('link', { name: 'ENARE 2025/2026' }).click()
  await medico.getByText('80 questões, 2 revisadas.').waitFor()
  assert.equal(await medico.getByRole('button', { name: 'Excluir prova' }).count(), 0, 'aluno vê exclusão')
  await medico.getByRole('link', { name: 'Desempenho' }).click()
  await titulo(medico, 'Desempenho')

  // Suspenso perde o acesso
  await admin.getByRole('button', { name: 'Suspender' }).click()
  await admin.getByRole('button', { name: 'Reativar' }).waitFor()
  await medico.reload()
  await titulo(medico, 'Acesso suspenso')

  // Admin define senha nova: a antiga para de funcionar
  await medico.getByRole('button', { name: 'Sair' }).click()
  await admin.getByRole('button', { name: 'Fechar' }).click()
  await admin.getByRole('button', { name: 'Reativar' }).click()
  await admin.getByRole('button', { name: 'Suspender' }).waitFor()
  await admin.getByRole('button', { name: 'Nova senha' }).click()
  await admin.getByLabel('Senha').fill('senha-refeita')
  await admin.getByRole('button', { name: 'Definir senha' }).click()
  await admin.getByText('Envie estes dados à pessoa').waitFor()
  await entrar(medico, 'medico@teste.com', 'senha-do-caio')
  await medico.getByText('E-mail ou senha incorretos.').waitFor()
  await entrar(medico, 'medico@teste.com', 'senha-refeita')
  await titulo(medico, 'Desempenho')

  for (const p of [visitante, celular, medico, admin, vista]) assert.deepEqual(p.erros, [])
  console.log('OK: fluxo completo passou. Fotos em', fotos)
} finally {
  await navegador?.close()
  deno?.kill()
  await web?.close()
  await api?.fechar()
  await sql('postgres', `drop database if exists ${banco} with (force)`)
}

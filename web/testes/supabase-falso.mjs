// Imita só as rotas do Supabase que o app usa, sobre um Postgres real com as
// migrações aplicadas. Senhas ficam só em memória; as regras de acesso (RLS) rodam de verdade.
import { createServer } from 'node:http'
import pg from 'pg'

const id = (nome) => `"${nome.replaceAll('"', '""')}"`

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
function sessaoDe({ id, email }) {
  const exp = Math.floor(Date.now() / 1000) + 3600
  return {
    access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, exp, role: 'authenticated' })}.c2ln`, refresh_token: 'r', token_type: 'bearer',
    expires_in: 3600, expires_at: exp, user: { id, email, aud: 'authenticated' },
  }
}

export const CHAVE_SECRETA = 'sb_secret_teste'

export function subir({ porta, banco, funcoes }) {
  const pool = new pg.Pool({ database: banco })
  const contas = new Map()
  const arquivos = new Map()
  async function criarConta(email, senha, dados) {
    const r = await pool.query('insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id', [email, dados])
    contas.set(email, { id: r.rows[0].id, email, senha })
    return contas.get(email)
  }
  const falharEnvio = { ligado: false }
  const servidor = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const responder = (codigo, corpo) => {
      res.writeHead(codigo, {
        'content-type': 'application/json', 'access-control-allow-origin': '*',
        'access-control-allow-headers': '*', 'access-control-allow-methods': '*',
      })
      res.end(corpo === undefined ? '' : JSON.stringify(corpo))
    }
    if (req.method === 'OPTIONS') return responder(200)
    const partes = []
    for await (const p of req) partes.push(p)
    const bruto = Buffer.concat(partes)
    // A função roda de verdade, no Deno; aqui só repassamos o pedido.
    if (url.pathname.startsWith('/functions/v1/')) {
      const r = await fetch(funcoes, { method: req.method, headers: { authorization: req.headers.authorization, 'content-type': 'application/json' }, body: bruto })
      return responder(r.status, await r.json())
    }
    const assinada = url.pathname.match(/^\/storage\/v1\/object\/sign\/questoes\/(.+)$/)
    if (assinada && req.method === 'GET') {
      if (url.searchParams.get('token') !== 'ok') return responder(400, {})
      res.writeHead(200, { 'content-type': 'image/png' })
      return res.end(arquivos.get(assinada[1]))
    }
    const envio = url.pathname.match(/^\/storage\/v1\/object\/questoes\/(.+)$/)
    const corpo = partes.length && !envio ? JSON.parse(bruto) : null
    const secreta = req.headers.apikey === CHAVE_SECRETA
    const sub = JSON.parse(Buffer.from(req.headers.authorization?.split('.')[1] || 'e30', 'base64url')).sub
    const rota = url.pathname.replace('/auth/v1/', '')
    if (rota !== url.pathname) {
      const porId = (id) => [...contas.values()].find((c) => c.id === id)
      const usuario = ({ id, email }) => ({ id, email, aud: 'authenticated' })
      if (rota === 'token') {
        const conta = contas.get(corpo.email)
        if (!conta || conta.senha !== corpo.password) return responder(400, { error_code: 'invalid_credentials', msg: 'x' })
        return responder(200, sessaoDe(conta))
      }
      if (rota === 'user') {
        if (!porId(sub)) return responder(403, { error_code: 'bad_jwt', msg: 'x' })
        if (req.method === 'PUT') porId(sub).senha = corpo.password
        return responder(200, usuario(porId(sub)))
      }
      if (rota.startsWith('admin/users')) {
        if (!secreta) return responder(403, { error_code: 'not_admin', msg: 'x' })
        if (req.method === 'POST') {
          if (contas.has(corpo.email)) return responder(422, { error_code: 'email_exists', msg: 'x' })
          return responder(200, usuario(await criarConta(corpo.email, corpo.password, corpo.user_metadata)))
        }
        const conta = porId(rota.split('/')[2])
        if (!conta) return responder(404, { error_code: 'user_not_found', msg: 'x' })
        conta.senha = corpo.password
        return responder(200, usuario(conta))
      }
      return responder(204)
    }
    const c = await pool.connect()
    try {
      await c.query('begin')
      if (!secreta) await c.query(`set local role ${sub ? 'authenticated' : 'anon'}`)
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [sub ? JSON.stringify({ sub }) : ''])
      const [, , , alvo, funcao] = url.pathname.split('/')
      let saida
      if (envio) {
        if (falharEnvio.ligado) throw Object.assign(new Error('fora do ar'), { code: 'XX000' })
        const form = await new Response(bruto, { headers: { 'content-type': req.headers['content-type'] } }).formData()
        await c.query(`insert into storage.objects (bucket_id, name) values ('questoes', $1)`, [envio[1]])
        arquivos.set(envio[1], Buffer.from(await form.get('').arrayBuffer()))
        saida = { Key: `questoes/${envio[1]}` }
      } else if (url.pathname === '/storage/v1/object/sign/questoes') {
        const { rows } = await c.query('select name from storage.objects where name = any($1)', [corpo.paths])
        saida = corpo.paths.map((path) => rows.some((r) => r.name === path)
          ? { path, error: null, signedURL: `/object/sign/questoes/${path}?token=ok` }
          : { path, error: 'Either the object does not exist or you do not have access to it', signedURL: null })
      } else if (url.pathname === '/storage/v1/object/list/questoes') {
        const { rows } = await c.query(`select name from storage.objects where bucket_id = 'questoes' and split_part(name, '/', 1) = $1 limit $2`, [corpo.prefix, corpo.limit])
        saida = rows.map((r) => ({ name: r.name.split('/')[1] }))
      } else if (url.pathname === '/storage/v1/object/questoes' && req.method === 'DELETE') {
        if (falharEnvio.ligado) throw Object.assign(new Error('fora do ar'), { code: 'XX000' })
        saida = (await c.query(`delete from storage.objects where bucket_id = 'questoes' and name = any($1) returning name`, [corpo.prefixes])).rows
        for (const r of saida) arquivos.delete(r.name)
      } else
      if (alvo === 'rpc') {
        const nomes = Object.keys(corpo)
        const r = await c.query(`select public.${id(funcao)}(${nomes.map((n, i) => `${id(n)} => $${i + 1}`)}) as r`,
          nomes.map((n) => (typeof corpo[n] === 'object' && !Array.isArray(corpo[n]) ? JSON.stringify(corpo[n]) : corpo[n])))
        saida = r.rows[0].r
      } else {
        const filtros = [...url.searchParams].filter(([k, v]) => v.startsWith('eq.') && k !== 'select')
        const onde = filtros.length ? ` where ${filtros.map(([k], i) => `${id(k)}::text = $${i + 1}`).join(' and ')}` : ''
        const vals = filtros.map(([, v]) => v.slice(3))
        if (req.method === 'PATCH') {
          const campos = Object.keys(corpo)
          saida = (await c.query(`update public.${id(alvo)} set ${campos.map((k, i) => `${id(k)} = $${vals.length + i + 1}`)}${onde} returning *`,
            [...vals, ...Object.values(corpo).map((v) => (v && typeof v === 'object' ? JSON.stringify(v) : v))])).rows
        } else if (req.method === 'DELETE') {
          saida = (await c.query(`delete from public.${id(alvo)}${onde} returning *`, vals)).rows
        } else {
          const ordem = (url.searchParams.get('order') ?? '').split(',').filter(Boolean).map((o) => o.split('.'))
            .map(([k, d]) => `${id(k)}${d === 'desc' ? ' desc' : ''}`)
          saida = (await c.query(`select * from public.${id(alvo)}${onde}${ordem.length ? ` order by ${ordem}` : ''}`, vals)).rows
        }
      }
      await c.query('commit')
      responder(200, saida)
    } catch (e) {
      await c.query('rollback')
      if (envio && e.code === '23505') return responder(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
      responder(e.code === '42501' ? 403 : 400, { message: e.message, code: e.code })
    } finally {
      c.release()
    }
  })
  return new Promise((ok) => servidor.listen(porta, '127.0.0.1', () => ok({
    pool, contas, criarConta, arquivos, falharEnvio, fechar: async () => { servidor.closeAllConnections(); servidor.close(); await pool.end() },
  })))
}

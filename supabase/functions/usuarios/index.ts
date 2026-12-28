// Cria contas e redefine senhas. Precisa da chave secreta, que o Supabase injeta
// aqui e que nunca pode ir para o navegador. Só atende admin ativo.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0'

const SENHA_MINIMA = 10
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const responder = (status: number, corpo: unknown) => Response.json(corpo, { status, headers: cors })

const banco = createClient(
  Deno.env.get('SUPABASE_URL')!,
  JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!)['default'],
  { auth: { persistSession: false, autoRefreshToken: false } },
)

async function ehAdmin(req: Request): Promise<boolean> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer /i, '')
  if (!token) return false
  const { data } = await banco.auth.getUser(token)
  if (!data?.user) return false
  const { data: perfil } = await banco.from('perfis').select('papel, status').eq('id', data.user.id).maybeSingle()
  return perfil?.papel === 'admin' && perfil?.status === 'ativo'
}

const MENSAGENS: Record<string, string> = {
  email_exists: 'Já existe uma conta com este e-mail.',
  weak_password: 'Senha fraca. Use uma mais longa ou menos comum.',
  validation_failed: 'Confira o e-mail digitado.',
  email_address_invalid: 'Confira o e-mail digitado.',
  user_not_found: 'Esta conta não existe mais.',
}

function falha(acao: string, e: { code?: string; message: string }) {
  console.error(acao, e.code, e.message)
  return responder(400, { erro: MENSAGENS[e.code ?? ''] ?? 'Não deu para concluir. Tente de novo.' })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return responder(405, { erro: 'Método não aceito.' })
  if (!(await ehAdmin(req))) return responder(403, { erro: 'Só admin gerencia contas.' })

  const corpo = await req.json().catch(() => null)
  const senha = corpo?.senha
  if (typeof senha !== 'string' || senha.length < SENHA_MINIMA || new TextEncoder().encode(senha).length > 72)
    return responder(400, { erro: `A senha precisa ter de ${SENHA_MINIMA} a 72 caracteres.` })

  if (corpo.acao === 'criar') {
    const email = String(corpo.email ?? '').trim().toLowerCase()
    const nome = String(corpo.nome ?? '').trim().slice(0, 80)
    if (!email || !nome) return responder(400, { erro: 'Informe nome e e-mail.' })
    const { data, error } = await banco.auth.admin.createUser({
      email, password: senha, email_confirm: true, user_metadata: { full_name: nome },
    })
    if (error) return falha('criar', error)
    // O gatilho do banco cria o perfil como pendente; conta feita pelo admin já nasce liberada.
    const { data: perfil, error: e2 } = await banco.from('perfis').update({ status: 'ativo' }).eq('id', data.user.id).select()
    if (e2 || !perfil?.length) {
      await banco.auth.admin.deleteUser(data.user.id)
      return falha('liberar', e2 ?? { message: 'perfil não foi criado' })
    }
    return responder(200, { email })
  }

  if (corpo.acao === 'senha') {
    if (!/^[0-9a-f-]{36}$/i.test(String(corpo.id))) return responder(400, { erro: 'Conta inválida.' })
    const { data, error } = await banco.auth.admin.updateUserById(corpo.id, { password: senha })
    if (error) return falha('senha', error)
    return responder(200, { email: data.user.email })
  }

  return responder(400, { erro: 'Ação desconhecida.' })
})

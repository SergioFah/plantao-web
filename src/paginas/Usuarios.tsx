import { FunctionsHttpError } from '@supabase/supabase-js'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { gerarSenha, SENHA_MINIMA } from '../auth'
import { useSessao } from '../sessao'
import { supabase, type Perfil } from '../supabase'

const ORDEM = { pendente: 0, ativo: 1, bloqueado: 2 }

type Pedido = { acao: 'criar'; nome: string; email: string; senha: string } | { acao: 'senha'; id: string; senha: string }
type Acesso = { email: string; senha: string }

async function gerenciarConta(pedido: Pedido): Promise<{ acesso?: Acesso; erro?: string }> {
  const { data, error } = await supabase.functions.invoke('usuarios', { body: pedido })
  if (!error) return { acesso: { email: data.email, senha: pedido.senha } }
  const corpo = error instanceof FunctionsHttpError ? await error.context.json().catch(() => null) : null
  return { erro: corpo?.erro ?? 'Não deu para concluir. Confira sua conexão e tente de novo.' }
}

// alvo = null cria uma conta; com alvo, define uma senha nova para ela.
function FormularioConta({ alvo, aoConcluir, aoCancelar }: { alvo: Perfil | null; aoConcluir: (a: Acesso) => void; aoCancelar: () => void }) {
  const [senha, setSenha] = useState(gerarSenha)
  const [indo, setIndo] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const campos = new FormData(e.currentTarget)
    setIndo(true)
    setErro(null)
    const r = await gerenciarConta(alvo
      ? { acao: 'senha', id: alvo.id, senha }
      : { acao: 'criar', nome: String(campos.get('nome')), email: String(campos.get('email')), senha })
    setIndo(false)
    if (r.acesso) aoConcluir(r.acesso)
    else setErro(r.erro!)
  }

  return (
    <form className="previa" onSubmit={enviar}>
      <h2>{alvo ? `Nova senha para ${alvo.nome || alvo.email}` : 'Novo usuário'}</h2>
      {!alvo && <label>Nome<input name="nome" autoComplete="off" required maxLength={80} /></label>}
      {!alvo && <label>E-mail<input name="email" type="email" autoComplete="off" required /></label>}
      <label>
        Senha
        <span className="campo-acao">
          <input value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="off" spellCheck={false} required minLength={SENHA_MINIMA} maxLength={72} />
          <button type="button" onClick={() => setSenha(gerarSenha())}>Gerar outra</button>
        </span>
      </label>
      {alvo && <p className="nota">A senha atual deixa de funcionar.</p>}
      {erro && <p className="erro" role="alert">{erro}</p>}
      <div className="acoes">
        <button className="principal" disabled={indo}>{indo ? 'Salvando…' : alvo ? 'Definir senha' : 'Criar usuário'}</button>
        <button type="button" disabled={indo} onClick={aoCancelar}>Cancelar</button>
      </div>
    </form>
  )
}

function DadosDeAcesso({ acesso, aoFechar }: { acesso: Acesso; aoFechar: () => void }) {
  const [copiado, setCopiado] = useState(false)
  async function copiar() {
    await navigator.clipboard.writeText(`${location.origin}\nE-mail: ${acesso.email}\nSenha: ${acesso.senha}`)
    setCopiado(true)
  }
  return (
    <section className="previa acesso">
      <h2>Envie estes dados à pessoa</h2>
      <dl>
        <div><dt>E-mail</dt><dd>{acesso.email}</dd></div>
        <div><dt>Senha</dt><dd>{acesso.senha}</dd></div>
      </dl>
      <p className="nota">A senha não aparece de novo depois que você fechar.</p>
      <div className="acoes">
        <button className="principal" onClick={copiar}>{copiado ? 'Copiado' : 'Copiar acesso'}</button>
        <button onClick={aoFechar}>Fechar</button>
      </div>
    </section>
  )
}

export function Usuarios() {
  const eu = useSessao().perfil
  const [lista, setLista] = useState<Perfil[] | null>(null)
  const [salvando, setSalvando] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [form, setForm] = useState<{ alvo: Perfil | null } | null>(null)
  const [acesso, setAcesso] = useState<Acesso | null>(null)

  function abrir(alvo: Perfil | null) {
    setAcesso(null)
    setForm({ alvo })
    scrollTo({ top: 0 })
  }

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from('perfis').select('*').order('criado_em')
    if (error) setErro('Não deu para carregar os usuários. Recarregue a página.')
    else setLista((data as Perfil[]).sort((a, b) => ORDEM[a.status] - ORDEM[b.status]))
  }, [])
  useEffect(() => void carregar(), [carregar])

  async function mudar(p: Perfil, campos: Partial<Pick<Perfil, 'status' | 'papel'>>) {
    setSalvando(p.id)
    setErro(null)
    // select(): sem linha de volta, o banco recusou em silêncio (RLS).
    const { data, error } = await supabase.from('perfis').update(campos).eq('id', p.id).select()
    if (error || !data?.length) setErro(`A mudança em ${p.email} não foi salva.`)
    await carregar()
    setSalvando(null)
  }

  return (
    <>
      <h1>Usuários</h1>
      {form ? (
        <FormularioConta key={form.alvo?.id ?? 'nova'} alvo={form.alvo} aoCancelar={() => setForm(null)}
          aoConcluir={(a) => { setForm(null); setAcesso(a); void carregar() }} />
      ) : acesso ? (
        <DadosDeAcesso key={acesso.senha} acesso={acesso} aoFechar={() => setAcesso(null)} />
      ) : (
        <button className="principal" onClick={() => abrir(null)}>Novo usuário</button>
      )}
      {erro && <p className="erro" role="alert">{erro}</p>}
      {!lista ? !erro && <p role="status">Carregando…</p> : (
        <ul className="lista">
          {lista.map((p) => (
            <li key={p.id}>
              <div>
                <h2>{p.nome || p.email}</h2>
                <p className="nota">{p.nome && `${p.email}, `}{p.papel}, <span className={`status ${p.status}`}>{p.status}</span></p>
              </div>
              {p.id === eu?.id ? <p className="nota">Você</p> : (
                <div className="acoes">
                  <button disabled={salvando === p.id} onClick={() => abrir(p)}>Nova senha</button>
                  {p.status === 'ativo' ? (
                    <>
                      <button disabled={salvando === p.id} onClick={() => mudar(p, { papel: p.papel === 'admin' ? 'aluno' : 'admin' })}>
                        {p.papel === 'admin' ? 'Remover admin' : 'Tornar admin'}
                      </button>
                      <button disabled={salvando === p.id} onClick={() => mudar(p, { status: 'bloqueado' })}>Suspender</button>
                    </>
                  ) : (
                    <button className="principal" disabled={salvando === p.id} onClick={() => mudar(p, { status: 'ativo' })}>
                      {p.status === 'pendente' ? 'Liberar acesso' : 'Reativar'}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

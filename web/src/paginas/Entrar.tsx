import { useState, type FormEvent } from 'react'
import { mensagemDeErro } from '../auth'
import { supabase } from '../supabase'

export function Entrar() {
  const [indo, setIndo] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  async function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const campos = new FormData(e.currentTarget)
    setIndo(true)
    setErro(null)
    const { error } = await supabase.auth.signInWithPassword({
      email: String(campos.get('email')).trim(),
      password: String(campos.get('senha')),
    })
    setIndo(false)
    if (error) setErro(mensagemDeErro(error))
  }

  return (
    <main className="entrar">
      <section>
        <h1>{import.meta.env.VITE_NOME}</h1>
        <p>Questões de residência médica comentadas.</p>
        <form onSubmit={enviar}>
          <label>E-mail<input name="email" type="email" autoComplete="username" required /></label>
          <label>Senha<input name="senha" type="password" autoComplete="current-password" required /></label>
          {erro && <p className="erro" role="alert">{erro}</p>}
          <button className="principal" disabled={indo}>{indo ? 'Entrando…' : 'Entrar'}</button>
        </form>
        <p className="nota">Não tem acesso ou esqueceu a senha? Peça ao administrador.</p>
      </section>
    </main>
  )
}

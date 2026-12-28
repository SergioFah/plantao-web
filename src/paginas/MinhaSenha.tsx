import { useState, type FormEvent } from 'react'
import { mensagemDeErro, SENHA_MINIMA } from '../auth'
import { supabase } from '../supabase'

export function MinhaSenha() {
  const [indo, setIndo] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [pronto, setPronto] = useState(false)

  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    setIndo(true)
    setErro(null)
    setPronto(false)
    const { error } = await supabase.auth.updateUser({ password: String(new FormData(form).get('senha')) })
    setIndo(false)
    if (error) return setErro(mensagemDeErro(error))
    form.reset()
    setPronto(true)
  }

  return (
    <>
      <h1>Minha senha</h1>
      <p>Se um administrador criou sua senha, troque por uma que só você conheça.</p>
      <form onSubmit={salvar}>
        <label>
          Senha nova
          <input name="senha" type="password" autoComplete="new-password" required minLength={SENHA_MINIMA} />
          <span className="nota">Pelo menos {SENHA_MINIMA} caracteres.</span>
        </label>
        {erro && <p className="erro" role="alert">{erro}</p>}
        {pronto && <p className="alerta" role="status">Senha trocada.</p>}
        <button className="principal" disabled={indo}>{indo ? 'Salvando…' : 'Trocar senha'}</button>
      </form>
    </>
  )
}

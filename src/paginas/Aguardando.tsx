import { useState } from 'react'
import { useSessao } from '../sessao'
import { supabase } from '../supabase'

export function Aguardando() {
  const { sessao, perfil, erro, recarregar } = useSessao()
  const [vendo, setVendo] = useState(false)
  const bloqueado = perfil?.status === 'bloqueado'

  async function verificar() {
    setVendo(true)
    await recarregar()
    setVendo(false)
  }

  return (
    <main className="pagina estreita">
      <h1>{erro ? 'Algo deu errado' : bloqueado ? 'Acesso suspenso' : 'Falta liberar seu acesso'}</h1>
      <p>
        {erro ??
          (bloqueado
            ? 'Um administrador suspendeu esta conta. Fale com ele para voltar a usar.'
            : 'Sua conta foi criada. Assim que um administrador liberar, as provas aparecem aqui.')}
      </p>
      <p className="nota">Você entrou como {sessao?.user.email}.</p>
      <div className="acoes">
        <button className="principal" onClick={verificar} disabled={vendo}>{vendo ? 'Verificando…' : 'Verificar de novo'}</button>
        <button className="discreto" onClick={() => supabase.auth.signOut()}>Sair</button>
      </div>
    </main>
  )
}

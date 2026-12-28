import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { preenchido } from '../cores'
import { data, MODOS, plural, porcento } from '../formato'
import { supabase, type SimuladoResumo } from '../supabase'

export function Simulados() {
  const [lista, setLista] = useState<SimuladoResumo[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from('simulados_resumo').select('*').order('criado_em', { ascending: false }).limit(100)
    if (error) setErro('Não deu para carregar seus simulados. Recarregue a página.')
    else setLista(data)
  }, [])
  useEffect(() => void carregar(), [carregar])

  async function descartar(s: SimuladoResumo) {
    if (!confirm('Descartar este simulado? As respostas dele serão apagadas.')) return
    const { error } = await supabase.from('simulados').delete().eq('id', s.id)
    if (error) setErro('Não deu para descartar. Tente de novo.')
    else await carregar()
  }

  return (
    <>
      <h1>Simulados</h1>
      {erro && <p className="erro" role="alert">{erro}</p>}
      {!lista ? !erro && <p role="status">Carregando…</p> : (
        <>
          {lista.length === 0 && <p>Escolha os temas e a quantidade de questões para montar o primeiro.</p>}
          <Link className="principal" to="/novo">Novo simulado</Link>
          {lista.length > 0 && (
            <ul className="lista">
              {lista.map((s) => (
                <li key={s.id}>
                  <div>
                    <h2><Link to={`/simulado/${s.id}`}>{s.descricao}</Link></h2>
                    <p className="nota">{data(s.criado_em)}, modo {MODOS[s.modo].toLowerCase()}, {plural(s.total, 'questão', 'questões')}</p>
                  </div>
                  {s.finalizado_em ? (
                    <dl><div><dt>{s.acertos} de {s.total}</dt><dd className="anel" style={preenchido(porcento(s.acertos ?? 0, s.total))}>{porcento(s.acertos ?? 0, s.total)}</dd></div></dl>
                  ) : (
                    <div className="acoes">
                      <Link className="principal" to={`/simulado/${s.id}`}>Continuar ({s.respondidas}/{s.total})</Link>
                      <button onClick={() => descartar(s)}>Descartar</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { plural } from '../formato'
import { supabase, type TemaResumo } from '../supabase'

const usos = (t: TemaResumo) => t.principais + t.secundarias

function descreverUso(t: TemaResumo): string {
  if (!usos(t)) return 'Nenhuma questão'
  const total = plural(usos(t), 'questão', 'questões')
  return t.secundarias ? `${total} (${t.secundarias} como tema secundário)` : total
}

export function Temas() {
  const [temas, setTemas] = useState<TemaResumo[] | null>(null)
  const [soSemUso, setSoSemUso] = useState(false)
  const [excluindo, setExcluindo] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from('temas_resumo').select('*').order('especialidade').order('ordem')
    if (error) setErro('Não deu para carregar os temas. Recarregue a página.')
    else setTemas(data)
  }, [])
  useEffect(() => void carregar(), [carregar])

  async function excluir(t: TemaResumo) {
    if (!confirm(`Excluir o tema "${t.nome}", de ${t.area}?`)) return
    setExcluindo(t.id)
    setErro(null)
    // select(): sem linha de volta, o banco recusou em silêncio (RLS).
    const { data, error } = await supabase.from('temas').delete().eq('id', t.id).select()
    if (error || !data.length) setErro(`O tema "${t.nome}" não foi excluído. Confira se alguma questão passou a usá-lo.`)
    await carregar()
    setExcluindo(null)
  }

  const semUso = temas?.filter((t) => !usos(t)).length ?? 0
  const visiveis = temas?.filter((t) => !soSemUso || !usos(t)) ?? []

  return (
    <>
      <h1>Temas</h1>
      <p>Só dá para excluir tema sem nenhuma questão. Se uma prova importada depois trouxer o tema na lista dela, ele volta a ser cadastrado.</p>
      {erro && <p className="erro" role="alert">{erro}</p>}
      {!temas ? !erro && <p role="status">Carregando…</p> : (
        <>
          <p className="nota">{plural(temas.length, 'tema', 'temas')}, {semUso} sem questões.</p>
          <label className="opcao">
            <input type="checkbox" checked={soSemUso} onChange={(e) => setSoSemUso(e.target.checked)} />
            Mostrar só os sem questões
          </label>
          {visiveis.length === 0 && <p>Nenhum tema para mostrar.</p>}
          {[...Map.groupBy(visiveis, (t) => `${t.especialidade}/${t.area}`)].map(([chave, ts]) => (
            <section className="bloco" key={chave}>
              <h2>{ts[0].area}</h2>
              <p className="nota">{ts[0].especialidade.replaceAll('-', ' ')}</p>
              <ul className="lista compacta">
                {ts.map((t) => (
                  <li key={t.id}>
                    <div>
                      <h3>{t.nome}</h3>
                      <p className="nota">{descreverUso(t)}</p>
                    </div>
                    {!usos(t) && (
                      <button className="perigo" aria-label={`Excluir ${t.nome}`} disabled={excluindo !== null} onClick={() => excluir(t)}>
                        {excluindo === t.id ? 'Excluindo…' : 'Excluir'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </>
  )
}

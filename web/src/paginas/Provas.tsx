import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useSessao } from '../sessao'
import { supabase, type ProvaResumo } from '../supabase'

export function Provas() {
  const admin = useSessao().perfil?.papel === 'admin'
  const [provas, setProvas] = useState<ProvaResumo[] | null>(null)
  const [erro, setErro] = useState(false)

  useEffect(() => {
    supabase.from('provas_resumo').select('*').order('ano', { ascending: false }).order('nome')
      .then(({ data, error }) => (error ? setErro(true) : setProvas(data)))
  }, [])

  if (erro) return <p className="erro" role="alert">Não deu para carregar as provas. Recarregue a página.</p>
  if (!provas) return <p role="status">Carregando…</p>
  const total = provas.reduce((s, p) => s + p.total, 0)

  return (
    <>
      <h1>Provas</h1>
      {provas.length === 0 ? (
        <p>Nenhuma prova cadastrada ainda. {admin && <Link to="/importar">Importar a primeira</Link>}</p>
      ) : (
        <>
          <p>{total} questões em {provas.length} {provas.length === 1 ? 'prova' : 'provas'}.</p>
          <ul className="lista">
            {provas.map((p) => (
              <li key={p.id}>
                <div>
                  <h2><Link to={`/provas/${p.id}`}>{p.nome}</Link></h2>
                  <p className="nota">{[p.banca, p.ano, `gabarito ${p.gabarito_status}`].filter(Boolean).join(', ')}</p>
                </div>
                <dl>
                  <div><dt>Questões</dt><dd>{p.total}</dd></div>
                  <div><dt>Anuladas</dt><dd>{p.anuladas}</dd></div>
                  <div><dt>Com ressalva</dt><dd>{p.com_ressalva}</dd></div>
                  <div><dt>Revisadas</dt><dd>{p.revisadas}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

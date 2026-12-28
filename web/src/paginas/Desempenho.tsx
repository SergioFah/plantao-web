import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Barras } from '../Barras'
import { corDaArea, preenchido } from '../cores'
import { duracao, HABILIDADES, porcento } from '../formato'
import { supabase, type DadosDesempenho } from '../supabase'

const POUCAS = 5
const dia = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })

export function Desempenho() {
  const [d, setD] = useState<DadosDesempenho | null>(null)
  const [erro, setErro] = useState(false)
  useEffect(() => {
    supabase.rpc('desempenho').then(({ data, error }) => (error ? setErro(true) : setD(data)))
  }, [])

  if (erro) return <p className="erro" role="alert">Não deu para carregar seu desempenho. Recarregue a página.</p>
  if (!d) return <p role="status">Carregando…</p>
  if (!d.geral.respostas) return (
    <>
      <h1>Desempenho</h1>
      <p>Seus acertos por tema aparecem aqui depois das primeiras respostas.</p>
      <Link className="principal" to="/novo">Novo simulado</Link>
    </>
  )

  const taxa = (x: { acertos: number; respostas: number }) => x.acertos / x.respostas
  const areas = [...Map.groupBy(d.temas, (t) => t.area)].map(([nome, temas]) => ({
    nome, temas: temas.sort((a, b) => taxa(a) - taxa(b)),
    acertos: temas.reduce((s, t) => s + t.acertos, 0), respostas: temas.reduce((s, t) => s + t.respostas, 0),
  })).sort((a, b) => taxa(a) - taxa(b))
  // Com poucas respostas a porcentagem engana; a sugestão espera ter uma amostra mínima.
  const fraca = areas.find((a) => a.respostas >= POUCAS && taxa(a) < 1)

  return (
    <>
      <h1>Desempenho</h1>
      <dl className="painel">
        <div><dt>Acerto geral</dt><dd className="anel" style={preenchido(porcento(d.geral.acertos, d.geral.respostas))}>{porcento(d.geral.acertos, d.geral.respostas)}</dd></div>
        <div><dt>Respostas</dt><dd>{d.geral.respostas}</dd></div>
        <div><dt>Questões diferentes</dt><dd>{d.geral.questoes}</dd></div>
        {d.geral.segundos !== null && <div><dt>Tempo por questão</dt><dd>{duracao(d.geral.segundos)}</dd></div>}
      </dl>
      {fraca && (
        <p className="alerta">
          Entre as áreas com pelo menos {POUCAS} respostas, seu menor acerto é em <b>{fraca.nome}</b>: {fraca.acertos} de {fraca.respostas}.{' '}
          <Link to={`/novo?area=${encodeURIComponent(fraca.nome)}`}>Treinar esta área</Link>
        </p>
      )}

      <section className="bloco">
        <h2>Por área</h2>
        <p className="nota">Da menor para a maior taxa de acerto. Abaixo de {POUCAS} respostas, a porcentagem ainda diz pouco.</p>
        <Barras itens={areas.map((a) => ({
          ...a, cor: corDaArea(a.nome), extra: (
            <details>
              <summary>Temas de {a.nome}</summary>
              <Barras itens={a.temas} />
            </details>
          ),
        }))} />
      </section>

      <section className="bloco">
        <h2>Por tipo de questão</h2>
        <Barras itens={d.habilidades.map((h) => ({ ...h, nome: HABILIDADES[h.habilidade] })).sort((a, b) => taxa(a) - taxa(b))} />
      </section>

      <section className="bloco">
        <h2>Por semana</h2>
        <Barras itens={d.semanas.map((s) => ({ ...s, nome: `Semana de ${dia(s.inicio)}` }))} />
      </section>
      <p className="nota">Entram as questões respondidas. As em branco e as anuladas ficam de fora, e um simulado em modo prova só conta depois de finalizado.</p>
    </>
  )
}

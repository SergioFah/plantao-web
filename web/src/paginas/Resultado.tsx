import { useState } from 'react'
import { Link } from 'react-router'
import { Barras } from '../Barras'
import { corDaArea, preenchido } from '../cores'
import { data, duracao, MODOS, porcento } from '../formato'
import { Questao } from '../Questao'
import type { Simulado } from '../supabase'

export function Resultado({ simulado }: { simulado: Simulado }) {
  const [soErros, setSoErros] = useState(false)
  const validas = simulado.questoes.filter((q) => !q.anulada)
  const acertou = (q: Simulado['questoes'][number]) => q.letra === q.gabarito
  const acertos = validas.filter(acertou).length
  const brancos = validas.filter((q) => !q.letra).length
  const tempo = simulado.questoes.reduce((s, q) => s + (q.segundos ?? 0), 0)
  const areas = [...Map.groupBy(validas, (q) => q.area)]
    .map(([nome, qs]) => ({ nome, cor: corDaArea(nome), acertos: qs.filter(acertou).length, respostas: qs.length }))
    .sort((a, b) => a.acertos / a.respostas - b.acertos / b.respostas)
  const lista = simulado.questoes.map((q, i) => ({ q, i })).filter(({ q }) => !soErros || (!q.anulada && !acertou(q)))

  return (
    <>
      <h1>{porcento(acertos, validas.length)} de acerto</h1>
      <p>{simulado.descricao}. {data(simulado.criado_em)}, modo {MODOS[simulado.modo].toLowerCase()}.</p>
      <dl className="painel">
        <div><dt>Acertos</dt><dd className="anel" style={preenchido(porcento(acertos, validas.length))}>{acertos}/{validas.length}</dd></div>
        <div><dt>Em branco</dt><dd>{brancos}</dd></div>
        <div><dt>Tempo</dt><dd>{duracao(tempo)}</dd></div>
      </dl>
      <section className="bloco">
        <h2>Por área</h2>
        <Barras itens={areas} />
      </section>
      <section className="bloco">
        <h2>Questões comentadas</h2>
        <label className="opcao"><input type="checkbox" checked={soErros} onChange={(e) => setSoErros(e.target.checked)} /> Só as que errei ou deixei em branco</label>
        {lista.length === 0 && <p>Nenhum erro neste simulado.</p>}
        {lista.map(({ q, i }) => (
          <details className="comentada" key={q.id}>
            <summary>
              <b>{i + 1}</b>
              <span className={`status${q.anulada || acertou(q) ? '' : ' pendente'}`}>{q.anulada ? 'Anulada' : acertou(q) ? 'Certa' : q.letra ? 'Errada' : 'Em branco'}</span>
              <span className="nota">{q.tema}</span>
            </summary>
            <Questao questao={q} marcada={q.letra} corrigida />
          </details>
        ))}
      </section>
      <div className="acoes">
        <Link className="principal" to="/novo">Novo simulado</Link>
        <Link className="botao" to="/desempenho">Ver desempenho</Link>
      </div>
    </>
  )
}

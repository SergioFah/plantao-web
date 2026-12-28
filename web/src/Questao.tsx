import { corDaArea } from './cores'
import { Figuras } from './Figuras'
import { HABILIDADES } from './formato'
import type { QuestaoSimulado } from './supabase'

type Props = {
  questao: QuestaoSimulado
  marcada: string | null
  corrigida: boolean
  aoMarcar?: (letra: string) => void
}

export function Questao({ questao: q, marcada, corrigida, aoMarcar }: Props) {
  return (
    <article className="questao">
      <p className="nota">{q.prova}, questão {q.numero}</p>
      {corrigida && (
        <p className="etiquetas">
          <span className="etiqueta colorida" style={corDaArea(q.area)}>{q.area}: {q.tema}</span>{' '}
          <span className="etiqueta">{HABILIDADES[q.habilidade]}</span>
        </p>
      )}
      <p className="enunciado">{q.enunciado}</p>
      <Figuras imagens={q.imagens} />
      <fieldset className="alternativas" disabled={corrigida}>
        <legend className="oculto">Alternativas</legend>
        {q.alternativas.map((a) => {
          const certa = corrigida && a.letra === q.gabarito
          const errou = corrigida && !certa && a.letra === marcada && !q.anulada
          return (
            <div key={a.letra} className={`alternativa${certa ? ' certa' : ''}${errou ? ' errada' : ''}`}>
              <label className="opcao">
                <input type="radio" className="oculto" name={`q${q.id}`} value={a.letra}
                  checked={marcada === a.letra} onChange={() => aoMarcar?.(a.letra)} />
                <span className={marcada === a.letra ? 'bolha marcada' : 'bolha'} aria-hidden="true">{a.letra}</span>
                <span>
                  <span className="oculto">{a.letra}: </span>{a.texto}
                  {certa && <b className="selo">{marcada === a.letra ? 'Você acertou' : 'Resposta certa'}</b>}
                  {errou && <b className="selo">Sua resposta</b>}
                </span>
              </label>
              {corrigida && a.justificativa && <p className="justificativa">{a.justificativa}</p>}
            </div>
          )
        })}
      </fieldset>
      {corrigida && (
        <div className="comentario">
          {q.anulada && <p><b>Questão anulada pela banca.</b> Não conta na sua nota.</p>}
          {q.ponto_chave && <p><b>Para lembrar:</b> {q.ponto_chave}</p>}
          {q.ressalva && <p className="alerta"><b>Ressalva:</b> {q.ressalva}</p>}
          {q.status_revisao === 'nao_revisada' && <p className="nota">Comentário gerado por IA, ainda sem revisão médica. O gabarito é o oficial da banca.</p>}
        </div>
      )}
    </article>
  )
}

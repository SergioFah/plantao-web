import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { duracao, plural } from '../formato'
import { Questao } from '../Questao'
import { supabase, type Simulado as Dados } from '../supabase'
import { Resultado } from './Resultado'

export function Simulado() {
  const { id } = useParams()
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.rpc('abrir_simulado', { p_id: Number(id) })
    if (error) setErro('Não deu para abrir o simulado. Recarregue a página.')
    else if (!data) setErro('Este simulado não existe.')
    else setDados(data)
  }, [id])
  useEffect(() => {
    setDados(null)
    setErro(null)
    void carregar()
  }, [carregar])

  if (erro) return <><p className="erro" role="alert">{erro}</p><Link to="/">Ver simulados</Link></>
  if (!dados) return <p role="status">Carregando…</p>
  return dados.finalizado_em
    ? <Resultado simulado={dados} />
    : <Resolver key={dados.id} simulado={dados} aoFinalizar={carregar} />
}

function Cronometro({ inicial }: { inicial: number }) {
  const [comeco] = useState(Date.now)
  const [agora, setAgora] = useState(comeco)
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return <span className="cronometro" role="timer" aria-label="Tempo">{duracao(inicial + (agora - comeco) / 1000)}</span>
}

function Resolver({ simulado, aoFinalizar }: { simulado: Dados; aoFinalizar: () => Promise<void> }) {
  const estudo = simulado.modo === 'estudo'
  const questoes = simulado.questoes
  const total = questoes.length
  const [respostas, setRespostas] = useState(() => new Map(questoes.filter((q) => q.letra).map((q) => [q.id, q.letra!])))
  const [atual, setAtual] = useState(() => Math.max(0, questoes.findIndex((q) => !q.letra)))
  const [escolha, setEscolha] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const q = questoes[atual]
  const respondida = respostas.has(q.id)
  const faltam = total - respostas.size

  // Tempo somado em cada questão, mesmo indo e voltando.
  const tempos = useRef(new Map(questoes.map((x) => [x.id, x.segundos ?? 0])))
  const desde = useRef(Date.now())
  function marcarTempo() {
    const agora = Date.now()
    tempos.current.set(q.id, (tempos.current.get(q.id) ?? 0) + (agora - desde.current) / 1000)
    desde.current = agora
  }

  // Uma gravação por vez, para a última escolha ser a que fica.
  const fila = useRef<Promise<unknown>>(Promise.resolve())
  const salvas = useRef(new Map(respostas))
  function salvar(questao: number, letra: string): Promise<boolean> {
    marcarTempo()
    const segundos = Math.min(86400, Math.round(tempos.current.get(questao)!))
    const envio = fila.current.then(async () => {
      const { data, error } = await supabase.from('simulado_questoes').update({ letra, segundos })
        .eq('simulado_id', simulado.id).eq('questao_id', questao).select('questao_id')
      if (error || !data.length) {
        setErro('A resposta não foi salva. Confira sua conexão e marque de novo.')
        return false
      }
      salvas.current.set(questao, letra)
      setErro(null)
      return true
    })
    fila.current = envio
    return envio
  }

  async function marcar(letra: string) {
    if (estudo) return setEscolha(letra)
    const questao = q.id
    setRespostas((r) => new Map(r).set(questao, letra))
    if (await salvar(questao, letra)) return
    setRespostas((r) => {
      const novo = new Map(r)
      const antes = salvas.current.get(questao)
      if (antes) novo.set(questao, antes)
      else novo.delete(questao)
      return novo
    })
  }

  async function responder() {
    if (!escolha) return
    setOcupado(true)
    if (await salvar(q.id, escolha)) {
      setRespostas((r) => new Map(r).set(q.id, escolha))
      setEscolha(null)
    }
    setOcupado(false)
  }

  function irPara(i: number) {
    marcarTempo()
    setEscolha(null)
    setAtual(i)
    scrollTo({ top: 0 })
  }

  async function finalizar() {
    if (faltam && !confirm(`${plural(faltam, 'questão ficou', 'questões ficaram')} em branco e ${faltam === 1 ? 'conta' : 'contam'} como erro. Finalizar mesmo assim?`)) return
    setOcupado(true)
    await fila.current
    const { error } = await supabase.rpc('finalizar_simulado', { p_id: simulado.id })
    if (error) setErro('Não deu para finalizar. Tente de novo.')
    else {
      await aoFinalizar()
      scrollTo({ top: 0 })
    }
    setOcupado(false)
  }

  const corrigida = estudo && respondida
  const cor = (id: number, gabarito?: string | null) =>
    !respostas.has(id) ? '' : !estudo ? ' feita' : respostas.get(id) === gabarito ? ' acertou' : ' errada'

  return (
    <div className="resolver">
      <section>
        <h1 className="menor">Questão {atual + 1} de {total}</h1>
        <Questao key={q.id} questao={q} marcada={respostas.get(q.id) ?? escolha} corrigida={corrigida} aoMarcar={marcar} />
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="acoes">
          {estudo && !respondida && <button className="principal" disabled={!escolha || ocupado} onClick={responder}>Responder</button>}
          {atual > 0 && <button onClick={() => irPara(atual - 1)}>Anterior</button>}
          {atual < total - 1 && <button className={corrigida || !estudo ? 'principal' : ''} onClick={() => irPara(atual + 1)}>Próxima</button>}
        </div>
      </section>
      <aside className="cartao" aria-label="Cartão de respostas">
        <p><b>{respostas.size} de {total}</b> respondidas <Cronometro inicial={questoes.reduce((s, x) => s + (x.segundos ?? 0), 0)} /></p>
        <div className="numeros">
          {questoes.map((x, i) => (
            <button key={x.id} className={`numero${cor(x.id, x.gabarito)}`} aria-current={i === atual ? 'step' : undefined}
              aria-label={`Questão ${i + 1}, ${respostas.has(x.id) ? 'respondida' : 'em branco'}`} onClick={() => irPara(i)}>{i + 1}</button>
          ))}
        </div>
        <button className={faltam ? '' : 'principal'} disabled={ocupado} onClick={finalizar}>Finalizar e ver resultado</button>
      </aside>
    </div>
  )
}

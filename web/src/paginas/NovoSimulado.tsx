import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { corDaArea } from '../cores'
import { HABILIDADES, plural } from '../formato'
import { supabase, type Habilidade, type ItemMapa, type Modo, type ProvaResumo, type Tema } from '../supabase'

type Quais = 'todas' | 'nova' | 'errada'
const QUAIS: Record<Quais, string> = { todas: 'Todas', nova: 'Que ainda não respondi', errada: 'Que errei na última vez' }
const MAXIMO = 200

function sortear<T>(itens: T[], n: number): T[] {
  const v = [...itens]
  for (let i = v.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[v[i], v[j]] = [v[j], v[i]]
  }
  return v.slice(0, n)
}

function alternar<T>(atual: Set<T>, itens: T[], ligar: boolean): Set<T> {
  const novo = new Set(atual)
  for (const i of itens) ligar ? novo.add(i) : novo.delete(i)
  return novo
}

export function NovoSimulado() {
  const ir = useNavigate()
  const [busca] = useSearchParams()
  const [mapa, setMapa] = useState<ItemMapa[] | null>(null)
  const [areas, setAreas] = useState<[string, Tema[]][]>([])
  const [provas, setProvas] = useState<ProvaResumo[]>([])
  const [erro, setErro] = useState<string | null>(null)
  const [criando, setCriando] = useState(false)

  const [modo, setModo] = useState<Modo>('estudo')
  const [quais, setQuais] = useState<Quais>('todas')
  // Conjunto vazio = sem filtro.
  const [temas, setTemas] = useState(new Set<string>())
  const [habilidades, setHabilidades] = useState(new Set<Habilidade>())
  const [escolhidas, setEscolhidas] = useState(new Set<number>())
  const [quantidade, setQuantidade] = useState('20')

  useEffect(() => {
    void (async () => {
      const [m, t, p] = await Promise.all([
        supabase.rpc('mapa_questoes'),
        supabase.from('temas').select('*').order('ordem'),
        supabase.from('provas_resumo').select('*').order('ano', { ascending: false }),
      ])
      if (m.error || t.error || p.error) return setErro('Não deu para carregar as questões. Recarregue a página.')
      const itens = m.data as ItemMapa[]
      const comQuestao = new Set(itens.map((q) => q.tema))
      const usados = (t.data as Tema[]).filter((x) => comQuestao.has(x.id))
      setAreas([...Map.groupBy(usados, (x) => x.area)])
      const area = busca.get('area')
      if (area) setTemas(new Set(usados.filter((x) => x.area === area).map((x) => x.id)))
      setProvas(p.data)
      setMapa(itens)
    })()
  }, [busca])

  if (!mapa) return erro ? <p className="erro" role="alert">{erro}</p> : <p role="status">Carregando…</p>
  if (mapa.length === 0) return <><h1>Novo simulado</h1><p>Ainda não há questões cadastradas.</p></>

  const base = mapa.filter((q) =>
    (quais === 'todas' || q.situacao === quais) &&
    (!escolhidas.size || escolhidas.has(q.prova)) &&
    (!habilidades.size || habilidades.has(q.habilidade)))
  const porTema = new Map<string, number>()
  for (const q of base) porTema.set(q.tema, (porTema.get(q.tema) ?? 0) + 1)
  const disponiveis = temas.size ? base.filter((q) => temas.has(q.tema)) : base
  const n = Math.min(Number.parseInt(quantidade, 10) || 0, disponiveis.length, MAXIMO)

  function descrever(): string {
    const nomes = areas.flatMap(([area, ts]) => {
      const sel = ts.filter((t) => temas.has(t.id))
      return sel.length === ts.length ? [area] : sel.map((t) => t.nome)
    })
    const tema = !temas.size ? 'Todos os temas' : nomes.length > 3 ? `${nomes.slice(0, 3).join(', ')} e mais ${nomes.length - 3}` : nomes.join(', ')
    const tipos = [...habilidades].map((h) => HABILIDADES[h].toLowerCase()).join(', ')
    return [tema, tipos, quais === 'errada' && 'revisão de erros'].filter(Boolean).join(' · ').slice(0, 300)
  }

  async function criar(e: FormEvent) {
    e.preventDefault()
    setCriando(true)
    setErro(null)
    const { data, error } = await supabase.rpc('criar_simulado', {
      p_modo: modo, p_descricao: descrever(), p_questoes: sortear(disponiveis, n).map((q) => q.id),
    })
    if (!error) return ir(`/simulado/${data}`)
    setCriando(false)
    setErro('Não deu para criar o simulado. Tente de novo.')
  }

  return (
    <>
      <h1>Novo simulado</h1>
      <form className="montar" onSubmit={criar}>
        <fieldset>
          <legend>Correção</legend>
          <label className="opcao"><input type="radio" name="modo" checked={modo === 'estudo'} onChange={() => setModo('estudo')} /> A cada questão, com os comentários</label>
          <label className="opcao"><input type="radio" name="modo" checked={modo === 'prova'} onChange={() => setModo('prova')} /> Só no final, como na prova</label>
        </fieldset>

        <fieldset>
          <legend>Questões</legend>
          {(Object.keys(QUAIS) as Quais[]).map((k) => (
            <label className="opcao" key={k}><input type="radio" name="quais" checked={quais === k} onChange={() => setQuais(k)} /> {QUAIS[k]}</label>
          ))}
        </fieldset>

        {provas.length > 1 && (
          <fieldset>
            <legend>Provas</legend>
            <p className="nota">Sem marcar nenhuma, entram todas.</p>
            {provas.map((p) => (
              <label className="opcao" key={p.id}>
                <input type="checkbox" checked={escolhidas.has(p.id)} onChange={(e) => setEscolhidas(alternar(escolhidas, [p.id], e.target.checked))} />
                {[p.nome, p.banca].filter(Boolean).join(', ')}
              </label>
            ))}
          </fieldset>
        )}

        <fieldset>
          <legend>Tipo de questão</legend>
          <p className="nota">Sem marcar nenhum, entram todos.</p>
          <div className="lado-a-lado">
            {(Object.keys(HABILIDADES) as Habilidade[]).map((h) => (
              <label className="opcao" key={h}>
                <input type="checkbox" checked={habilidades.has(h)} onChange={(e) => setHabilidades(alternar(habilidades, [h], e.target.checked))} />
                {HABILIDADES[h]}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend>Temas</legend>
          <p className="nota">Sem marcar nenhum, entram todos. {temas.size > 0 && <button type="button" className="ligacao" onClick={() => setTemas(new Set())}>Limpar temas</button>}</p>
          <div className="areas">
            {areas.map(([area, ts]) => {
              const ids = ts.map((t) => t.id)
              const marcados = ids.filter((i) => temas.has(i)).length
              return (
                <div className="area colorida" style={corDaArea(area)} key={area}>
                  <label className="opcao">
                    <input type="checkbox" checked={marcados === ids.length}
                      ref={(el) => { if (el) el.indeterminate = marcados > 0 && marcados < ids.length }}
                      onChange={(e) => setTemas(alternar(temas, ids, e.target.checked))} />
                    <b>{area}</b>
                  </label>
                  {ts.map((t) => (
                    <label className="opcao" key={t.id}>
                      <input type="checkbox" checked={temas.has(t.id)} onChange={(e) => setTemas(alternar(temas, [t.id], e.target.checked))} />
                      <span>{t.nome} <span className="nota">({porTema.get(t.id) ?? 0})</span></span>
                    </label>
                  ))}
                </div>
              )
            })}
          </div>
        </fieldset>

        <div className="rodape-fixo">
          <label>
            Quantidade
            <input type="number" inputMode="numeric" min={1} max={MAXIMO} required value={quantidade} onChange={(e) => setQuantidade(e.target.value)} />
          </label>
          <p className="nota" role="status">{disponiveis.length ? `${plural(disponiveis.length, 'questão disponível', 'questões disponíveis')}.` : 'Nenhuma questão com esses filtros.'}</p>
          <button className="principal" disabled={criando || n < 1}>{criando ? 'Criando…' : n < 1 ? 'Começar' : `Começar com ${plural(n, 'questão', 'questões')}`}</button>
          {erro && <p className="erro" role="alert">{erro}</p>}
        </div>
      </form>
    </>
  )
}

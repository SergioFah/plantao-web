import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Figuras } from '../Figuras'
import { HABILIDADES, plural } from '../formato'
import { apagarImagens } from '../imagens'
import { Questao } from '../Questao'
import { useSessao } from '../sessao'
import { supabase, type Habilidade, type ProvaResumo, type QuestaoBanco, type Tema } from '../supabase'

const STATUS = { nao_revisada: 'Não revisada', aprovada: 'Aprovada', corrigida: 'Corrigida' }
const FILTROS = { todas: 'Todas', nao_revisada: 'Não revisadas', revisada: 'Revisadas', ressalva: 'Com ressalva', anulada: 'Anuladas' }
type Filtro = keyof typeof FILTROS

const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

function passa(q: QuestaoBanco, filtro: Filtro): boolean {
  switch (filtro) {
    case 'todas': return true
    case 'nao_revisada': return q.status_revisao === 'nao_revisada'
    case 'revisada': return q.status_revisao !== 'nao_revisada'
    case 'ressalva': return Boolean(q.ressalva)
    case 'anulada': return q.anulada
  }
}

async function gravar(id: number, mudancas: Partial<QuestaoBanco>): Promise<QuestaoBanco | null> {
  const { data, error } = await supabase.from('questoes').update(mudancas).eq('id', id).select('*')
  return error || !data.length ? null : data[0]
}

export function Prova() {
  const { id } = useParams()
  const admin = useSessao().perfil?.papel === 'admin'
  const [prova, setProva] = useState<ProvaResumo | null>(null)
  const [questoes, setQuestoes] = useState<QuestaoBanco[]>([])
  const [temas, setTemas] = useState<Tema[]>([])
  const [erro, setErro] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const [busca, setBusca] = useState('')

  useEffect(() => {
    void (async () => {
      const [p, q, t] = await Promise.all([
        supabase.from('provas_resumo').select('*').eq('id', id!),
        supabase.from('questoes').select('*').eq('prova_id', id!).order('numero'),
        supabase.from('temas').select('*').order('ordem'),
      ])
      if (p.error || q.error || t.error) return setErro('Não deu para carregar a prova. Recarregue a página.')
      if (!p.data.length) return setErro('Esta prova não existe.')
      setQuestoes(q.data)
      setTemas(t.data)
      setProva(p.data[0])
    })()
  }, [id])

  if (erro) return <><p className="erro" role="alert">{erro}</p><Link to="/provas">Ver provas</Link></>
  if (!prova) return <p role="status">Carregando…</p>

  const temaDe = new Map(temas.map((t) => [t.id, t]))
  const termo = semAcento(busca.trim())
  const visiveis = questoes.filter((q) => passa(q, filtro) && (/^\d+$/.test(termo) ? q.numero === Number(termo) :
    semAcento([q.enunciado, temaDe.get(q.tema_id)?.nome, ...q.alternativas.map((a) => a.texto)].join(' ')).includes(termo)))
  const revisadas = questoes.filter((q) => q.status_revisao !== 'nao_revisada').length

  return (
    <>
      <p><Link to="/provas">Provas</Link></p>
      <h1>{prova.nome}</h1>
      <p>{plural(questoes.length, 'questão', 'questões')}, {plural(revisadas, 'revisada', 'revisadas')}.</p>
      <div className="filtros">
        <label>Buscar<input type="search" value={busca} placeholder="Número, tema ou texto" onChange={(e) => setBusca(e.target.value)} /></label>
        <label>
          Mostrar
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as Filtro)}>
            {Object.entries(FILTROS).map(([k, nome]) => <option key={k} value={k}>{nome}</option>)}
          </select>
        </label>
      </div>
      <p className="nota" role="status">{visiveis.length ? plural(visiveis.length, 'questão', 'questões') : 'Nenhuma questão encontrada.'}</p>
      {admin && <Excluir prova={prova} total={questoes.length} />}
      {visiveis.map((q) => (
        <Item key={q.id} questao={q} prova={prova.nome} temas={temas} tema={temaDe.get(q.tema_id)!} admin={admin}
          aoSalvar={(nova) => setQuestoes((v) => v.map((x) => (x.id === nova.id ? nova : x)))} />
      ))}
    </>
  )
}

function Excluir({ prova, total }: { prova: ProvaResumo; total: number }) {
  const irPara = useNavigate()
  const [indo, setIndo] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [semProva, setSemProva] = useState(false)

  async function limparImagens() {
    setIndo(true)
    setErro(null)
    if (await apagarImagens(prova.slug)) return void irPara('/provas', { replace: true })
    setErro('A prova foi excluída, mas algumas imagens dela continuam guardadas.')
    setIndo(false)
  }

  async function excluir() {
    if (!confirm(`Excluir "${prova.nome}" e ${plural(total, 'questão', 'questões')}?\n\n`
      + 'As respostas de todos os usuários a essas questões também são apagadas, e o desempenho deles muda. Não dá para desfazer.')) return
    setIndo(true)
    setErro(null)
    // select(): sem linha de volta, o banco recusou em silêncio (RLS).
    const { data, error } = await supabase.from('provas').delete().eq('id', prova.id).select('id')
    if (error || !data.length) {
      setErro('A prova não foi excluída. Tente de novo.')
      return setIndo(false)
    }
    setSemProva(true)
    await limparImagens()
  }

  return (
    <>
      <div className="acoes fim">
        <button className="perigo" disabled={indo} onClick={semProva ? limparImagens : excluir}>
          {indo ? 'Excluindo…' : semProva ? 'Apagar as imagens' : 'Excluir prova'}
        </button>
      </div>
      {erro && <p className="erro" role="alert">{erro}</p>}
    </>
  )
}

type ItemProps = { questao: QuestaoBanco; prova: string; temas: Tema[]; tema: Tema; admin: boolean; aoSalvar: (q: QuestaoBanco) => void }

function Item({ questao: q, prova, temas, tema, admin, aoSalvar }: ItemProps) {
  const [aberta, setAberta] = useState(false)
  const [editando, setEditando] = useState(false)
  const [indo, setIndo] = useState(false)
  const [erro, setErro] = useState(false)

  async function aprovar() {
    setIndo(true)
    const nova = await gravar(q.id, { status_revisao: 'aprovada' })
    setIndo(false)
    setErro(!nova)
    if (nova) aoSalvar(nova)
  }

  return (
    <details className="comentada" onToggle={(e) => setAberta(e.currentTarget.open)}>
      <summary>
        <b>{q.numero}</b>
        <span>{tema.nome}</span>
        <span className="nota">{q.anulada ? 'Anulada' : `Gabarito ${q.gabarito}`}</span>
        <span className="nota">{STATUS[q.status_revisao]}</span>
        {q.ressalva && <span className="nota">Com ressalva</span>}
      </summary>
      {aberta && (editando ? (
        <Editor questao={q} temas={temas} aoCancelar={() => setEditando(false)}
          aoSalvar={(nova) => { aoSalvar(nova); setEditando(false) }} />
      ) : (
        <>
          <Questao questao={{ ...q, prova, area: tema.area, tema: tema.nome, letra: null, segundos: null }} marcada={null} corrigida />
          {admin && (
            <div className="acoes fim">
              <button onClick={() => setEditando(true)}>Editar</button>
              {q.status_revisao === 'nao_revisada' && <button disabled={indo} onClick={aprovar}>Aprovar como está</button>}
            </div>
          )}
          {erro && <p className="erro" role="alert">Não deu para aprovar. Tente de novo.</p>}
        </>
      ))}
    </details>
  )
}

function Editor({ questao: q, temas, aoSalvar, aoCancelar }: { questao: QuestaoBanco; temas: Tema[]; aoSalvar: (q: QuestaoBanco) => void; aoCancelar: () => void }) {
  const [gabarito, setGabarito] = useState(q.gabarito ?? '')
  const [indo, setIndo] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const especialidade = q.tema_id.split('/')[0]
  const areas = [...Map.groupBy(temas.filter((t) => t.id.startsWith(`${especialidade}/`)), (t) => t.area)]

  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const campos = new FormData(e.currentTarget)
    const texto = (nome: string) => String(campos.get(nome)).replaceAll('\r\n', '\n').trim()
    const alternativas = q.alternativas.map((a) => ({ ...a, texto: texto(`texto-${a.letra}`), justificativa: texto(`just-${a.letra}`) }))
    const mudancas = {
      enunciado: texto('enunciado'), alternativas, ponto_chave: texto('ponto_chave'), ressalva: texto('ressalva') || null,
      gabarito: gabarito || null, anulada: !gabarito, tema_id: texto('tema'), habilidade: texto('habilidade') as Habilidade,
      status_revisao: 'corrigida' as const,
    }
    if (!mudancas.enunciado || !mudancas.ponto_chave || alternativas.some((a) => !a.texto || !a.justificativa))
      return setErro('Preencha o enunciado, as alternativas, as justificativas e o "para lembrar".')
    setIndo(true)
    setErro(null)
    const nova = await gravar(q.id, mudancas)
    setIndo(false)
    if (nova) aoSalvar(nova)
    else setErro('Não deu para salvar. Suas alterações continuam aqui; tente de novo.')
  }

  return (
    <form className="editor" onSubmit={salvar}>
      <label>Enunciado<textarea name="enunciado" defaultValue={q.enunciado} required /></label>
      <Figuras imagens={q.imagens} />
      {q.alternativas.map((a) => (
        <fieldset key={a.letra}>
          <legend>Alternativa {a.letra}{a.letra === gabarito && ' (certa)'}</legend>
          <label>Texto<textarea className="curta" name={`texto-${a.letra}`} defaultValue={a.texto} required /></label>
          <label>Justificativa<textarea className="curta" name={`just-${a.letra}`} defaultValue={a.justificativa} required /></label>
        </fieldset>
      ))}
      <div className="filtros">
        <label>
          Gabarito
          <select value={gabarito} onChange={(e) => setGabarito(e.target.value)}>
            {q.alternativas.map((a) => <option key={a.letra}>{a.letra}</option>)}
            <option value="">Anulada</option>
          </select>
        </label>
        <label>
          Tema
          <select name="tema" defaultValue={q.tema_id}>
            {areas.map(([area, ts]) => (
              <optgroup key={area} label={area}>{ts.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}</optgroup>
            ))}
          </select>
        </label>
        <label>
          Tipo
          <select name="habilidade" defaultValue={q.habilidade}>
            {Object.entries(HABILIDADES).map(([k, nome]) => <option key={k} value={k}>{nome}</option>)}
          </select>
        </label>
      </div>
      {gabarito !== (q.gabarito ?? '') && <p className="alerta">Mudar o gabarito recalcula a nota de todos os simulados que já usaram esta questão.</p>}
      <label>Para lembrar<textarea className="curta" name="ponto_chave" defaultValue={q.ponto_chave} required /></label>
      <label>Ressalva (opcional)<textarea className="curta" name="ressalva" defaultValue={q.ressalva ?? ''} /></label>
      {erro && <p className="erro" role="alert">{erro}</p>}
      <div className="acoes">
        <button className="principal" disabled={indo}>{indo ? 'Salvando…' : 'Salvar'}</button>
        <button type="button" disabled={indo} onClick={aoCancelar}>Cancelar</button>
      </div>
    </form>
  )
}

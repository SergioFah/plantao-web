import Ajv, { type ErrorObject } from 'ajv/dist/2020'
import { useState } from 'react'
import { Link } from 'react-router'
import schema from '../../../.claude/skills/extrair-prova/references/questoes.schema.json'
import { supabase } from '../supabase'

const validar = new Ajv({ allErrors: true, allowUnionTypes: true }).compile(schema)

type Arquivo = { prova: { nome: string; banca: string | null; ano: number | null; gabarito_status: string }; questoes: { numero: number }[] }
type Previa = {
  prova_existente: boolean
  total: number
  novas: number
  gabarito_mudou: number[]
  texto_mudou: number[]
  revisoes_preservadas: number
  revisoes_refazer: number[]
  fora_do_arquivo: number[]
}
type Etapa =
  | { tipo: 'escolher' }
  | { tipo: 'lendo' }
  | { tipo: 'erro'; mensagens: string[] }
  | { tipo: 'previa'; dados: Arquivo; previa: Previa; gravando: boolean }
  | { tipo: 'pronto'; dados: Arquivo; previa: Previa }

function motivo(e: ErrorObject): string {
  switch (e.keyword) {
    case 'required': return `falta o campo "${e.params.missingProperty}"`
    case 'additionalProperties': return `campo desconhecido "${e.params.additionalProperty}"`
    case 'minLength': return 'texto vazio ou curto demais'
    case 'enum': return `valor fora da lista (${e.params.allowedValues.join(', ')})`
    case 'const': return `deveria ser "${e.params.allowedValue}"`
    case 'type': return 'tipo de valor errado'
    default: return e.message ?? 'inválido'
  }
}

function traduzir(dados: any): string[] {
  const linhas = (validar.errors ?? []).map((e) => {
    const m = e.instancePath.match(/^\/questoes\/(\d+)(.*)$/)
    if (!m) return `${e.instancePath.slice(1).replaceAll('/', ' › ') || 'Arquivo'}: ${motivo(e)}`
    const caminho = m[2].replace(/^\/alternativas\/(\d)/, (_, i) => `/alternativa ${'ABCDE'[i]}`).replaceAll('/', ' › ')
    return `Questão ${dados.questoes[+m[1]]?.numero ?? `na posição ${+m[1] + 1}`}${caminho}: ${motivo(e)}`
  })
  return linhas.length > 8 ? [...linhas.slice(0, 8), `e mais ${linhas.length - 8} problemas`] : linhas
}

const Numeros = ({ titulo, itens }: { titulo: string; itens: number[] }) =>
  itens.length > 0 && <li><b>{titulo}:</b> {itens.join(', ')}</li>

export default function Importar() {
  const [etapa, setEtapa] = useState<Etapa>({ tipo: 'escolher' })
  const falha = (...mensagens: string[]) => setEtapa({ tipo: 'erro', mensagens })

  async function ler(arquivo: File | undefined) {
    if (!arquivo) return
    setEtapa({ tipo: 'lendo' })
    let dados: Arquivo
    try {
      dados = JSON.parse(await arquivo.text())
    } catch {
      return falha('O arquivo não é um JSON válido. Envie o questoes.json gerado pela skill.')
    }
    if (!validar(dados)) return falha(...traduzir(dados))
    const { data, error } = await supabase.rpc('importar_prova', { dados, simular: true })
    if (error) return falha(error.message)
    setEtapa({ tipo: 'previa', dados, previa: data, gravando: false })
  }

  async function gravar(dados: Arquivo, previa: Previa) {
    setEtapa({ tipo: 'previa', dados, previa, gravando: true })
    const { data, error } = await supabase.rpc('importar_prova', { dados, simular: false })
    if (error) return falha(`Nada foi gravado. ${error.message}`)
    setEtapa({ tipo: 'pronto', dados, previa: data })
  }

  if (etapa.tipo === 'pronto')
    return (
      <>
        <h1>Prova importada</h1>
        <p>{etapa.dados.prova.nome}: {etapa.previa.total} questões, {etapa.previa.novas} novas.</p>
        <div className="acoes">
          <Link className="principal" to="/provas">Ver provas</Link>
          <button onClick={() => setEtapa({ tipo: 'escolher' })}>Importar outra</button>
        </div>
      </>
    )

  if (etapa.tipo === 'previa') {
    const { dados, previa: p, gravando } = etapa
    return (
      <>
        <h1>{p.prova_existente ? 'Atualizar prova' : 'Conferir antes de importar'}</h1>
        <div className="previa">
          <h2>{dados.prova.nome}</h2>
          <p className="nota">{[dados.prova.banca, dados.prova.ano, `gabarito ${dados.prova.gabarito_status}`].filter(Boolean).join(', ')}</p>
          <ul>
            <li><b>Questões no arquivo:</b> {p.total}</li>
            <li><b>Novas:</b> {p.novas}</li>
            <Numeros titulo="Mudou o gabarito" itens={p.gabarito_mudou} />
            <Numeros titulo="Mudou o texto" itens={p.texto_mudou} />
            {p.revisoes_preservadas > 0 && <li><b>Revisões mantidas:</b> {p.revisoes_preservadas}</li>}
          </ul>
          {dados.prova.gabarito_status !== 'definitivo' && <p className="alerta">O gabarito não é o definitivo. As respostas podem mudar depois dos recursos.</p>}
          {p.revisoes_refazer.length > 0 && <p className="alerta">A revisão destas questões será substituída, porque o texto ou o gabarito mudou: {p.revisoes_refazer.join(', ')}.</p>}
          {p.fora_do_arquivo.length > 0 && <p className="erro">O arquivo não traz questões que já existem nesta prova: {p.fora_do_arquivo.join(', ')}. Gere o arquivo completo.</p>}
        </div>
        <div className="acoes">
          <button className="principal" disabled={gravando || p.fora_do_arquivo.length > 0} onClick={() => gravar(dados, p)}>
            {gravando ? 'Gravando…' : p.prova_existente ? 'Atualizar prova' : `Importar ${p.total} questões`}
          </button>
          <button disabled={gravando} onClick={() => setEtapa({ tipo: 'escolher' })}>Cancelar</button>
        </div>
      </>
    )
  }

  return (
    <>
      <h1>Importar prova</h1>
      <p>Envie o questoes.json gerado pela skill. Você confere o resumo antes de gravar.</p>
      <label
        className="soltar"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); void ler(e.dataTransfer.files[0]) }}
      >
        <input type="file" accept=".json,application/json" disabled={etapa.tipo === 'lendo'}
          onChange={(e) => { void ler(e.target.files?.[0]); e.target.value = '' }} />
        <span className="principal">{etapa.tipo === 'lendo' ? 'Conferindo…' : 'Escolher arquivo'}</span>
        <span className="nota">ou arraste para cá</span>
      </label>
      {etapa.tipo === 'erro' && (
        <div className="erro" role="alert">
          <b>O arquivo não foi importado.</b>
          <ul>{etapa.mensagens.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      )}
    </>
  )
}

import Ajv, { type ErrorObject } from 'ajv/dist/2020'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import schema from '../../../.claude/skills/extrair-prova/references/questoes.schema.json'
import { caminhoNoStorage, enviarImagens, nomeBase, problemaNaImagem } from '../imagens'
import { abrirPacote, ehPacote } from '../pacote'
import { supabase } from '../supabase'

const validar = new Ajv({ allErrors: true, allowUnionTypes: true }).compile(schema)

type Arquivo = { prova: { slug: string; nome: string; banca: string | null; ano: number | null; gabarito_status: string }; questoes: { numero: number; imagens: { arquivo: string; descricao: string }[] }[] }
type Previa = {
  prova_existente: boolean
  total: number
  novas: number
  gabarito_mudou: number[]
  texto_mudou: number[]
  imagem_mudou: number[]
  revisoes_preservadas: number
  revisoes_refazer: number[]
  fora_do_arquivo: number[]
  temas_novos: { id: string; area: string; nome: string }[]
}
type Etapa =
  | { tipo: 'escolher' }
  | { tipo: 'lendo' }
  | { tipo: 'erro'; mensagens: string[] }
  | { tipo: 'imagens'; dados: Arquivo; faltando: string[] }
  | { tipo: 'previa'; dados: Arquivo; previa: Previa; envio: Map<string, File>; gravando: string | null }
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

  // Normalmente chega o .zip da skill; o JSON e as imagens soltos também servem, juntos ou em etapas.
  const recebido = useRef<{ dados: Arquivo; figuras: Map<string, File> } | null>(null)

  function recomecar() {
    recebido.current = null
    setEtapa({ tipo: 'escolher' })
  }

  async function receber(enviados: File[]) {
    if (!enviados.length) return
    setEtapa({ tipo: 'lendo' })
    let arquivos = enviados
    const pacote = enviados.find(ehPacote)
    if (pacote) {
      if (enviados.length > 1) return falha('Envie só o .zip, uma prova por vez.')
      const aberto = await abrirPacote(pacote)
      if (typeof aberto === 'string') return falha(aberto)
      arquivos = aberto
    }
    const jsons = arquivos.filter((a) => a.name.toLowerCase().endsWith('.json'))
    const json = jsons.find((a) => a.name === 'questoes.json') ?? jsons[0]
    if (json) {
      recebido.current = null
      let dados: Arquivo
      try {
        dados = JSON.parse(await json.text())
      } catch {
        return falha('O questoes.json não é um JSON válido. Envie o .zip gerado pela skill.')
      }
      if (!validar(dados)) return falha(...traduzir(dados))
      recebido.current = { dados, figuras: new Map() }
    }
    if (!recebido.current) return falha('Envie o .zip gerado pela skill.')

    const { dados, figuras } = recebido.current
    for (const a of arquivos) if (!jsons.includes(a)) figuras.set(a.name, a)
    const usadas = [...new Set(dados.questoes.flatMap((q) => q.imagens.map((i) => nomeBase(i.arquivo))))]
    const problemas = usadas.flatMap((n) => figuras.has(n) ? problemaNaImagem(figuras.get(n)!) ?? [] : [])
    if (problemas.length) return falha(...problemas)
    const faltando = usadas.filter((n) => !figuras.has(n))
    if (faltando.length) return setEtapa({ tipo: 'imagens', dados, faltando })

    const caminhos = new Map<string, string>()
    for (const n of usadas) caminhos.set(n, await caminhoNoStorage(dados.prova.slug, figuras.get(n)!))
    const prontos: Arquivo = {
      ...dados,
      questoes: dados.questoes.map((q) => ({ ...q, imagens: q.imagens.map((i) => ({ ...i, arquivo: caminhos.get(nomeBase(i.arquivo))! })) })),
    }
    const envio = new Map(usadas.map((n) => [caminhos.get(n)!, figuras.get(n)!]))
    const { data, error } = await supabase.rpc('importar_prova', { dados: prontos, simular: true })
    if (error) return falha(error.message)
    setEtapa({ tipo: 'previa', dados: prontos, previa: data, envio, gravando: null })
  }

  async function gravar(e: Extract<Etapa, { tipo: 'previa' }>) {
    const passo = (gravando: string) => setEtapa({ ...e, gravando })
    passo('Gravando…')
    // Imagens primeiro: se algo falhar aqui, a prova no ar continua como estava.
    const erroEnvio = await enviarImagens(e.envio, (n) => passo(`Enviando imagens: ${n} de ${e.envio.size}`))
    if (erroEnvio) return falha(`A prova não foi gravada. ${erroEnvio}`)
    passo('Gravando…')
    const { data, error } = await supabase.rpc('importar_prova', { dados: e.dados, simular: false })
    if (error) return falha(`Nada foi gravado. ${error.message}`)
    recebido.current = null
    setEtapa({ tipo: 'pronto', dados: e.dados, previa: data })
  }

  if (etapa.tipo === 'pronto')
    return (
      <>
        <h1>Prova importada</h1>
        <p>{etapa.dados.prova.nome}: {etapa.previa.total} questões, {etapa.previa.novas} novas.</p>
        <div className="acoes">
          <Link className="principal" to="/provas">Ver provas</Link>
          <button onClick={recomecar}>Importar outra</button>
        </div>
      </>
    )

  if (etapa.tipo === 'previa') {
    const { dados, previa: p, envio, gravando } = etapa
    return (
      <>
        <h1>{p.prova_existente ? 'Atualizar prova' : 'Conferir antes de importar'}</h1>
        <div className="previa">
          <h2>{dados.prova.nome}</h2>
          <p className="nota">{[dados.prova.banca, dados.prova.ano, `gabarito ${dados.prova.gabarito_status}`].filter(Boolean).join(', ')}</p>
          <ul>
            <li><b>Questões no arquivo:</b> {p.total}</li>
            <li><b>Novas:</b> {p.novas}</li>
            {envio.size > 0 && <li><b>Imagens:</b> {envio.size}</li>}
            {p.temas_novos.length > 0 && <li><b>Temas que serão cadastrados:</b> {p.temas_novos.length} ({[...new Set(p.temas_novos.map((t) => t.area))].join(', ')})</li>}
            <Numeros titulo="Mudou o gabarito" itens={p.gabarito_mudou} />
            <Numeros titulo="Mudou o texto" itens={p.texto_mudou} />
            <Numeros titulo="Mudou a imagem" itens={p.imagem_mudou} />
            {p.revisoes_preservadas > 0 && <li><b>Revisões mantidas:</b> {p.revisoes_preservadas}</li>}
          </ul>
          {dados.prova.gabarito_status !== 'definitivo' && <p className="alerta">O gabarito não é o definitivo. As respostas podem mudar depois dos recursos.</p>}
          {p.revisoes_refazer.length > 0 && <p className="alerta">A revisão destas questões será substituída, porque o texto, a imagem ou o gabarito mudou: {p.revisoes_refazer.join(', ')}.</p>}
          {p.fora_do_arquivo.length > 0 && <p className="erro">O arquivo não traz questões que já existem nesta prova: {p.fora_do_arquivo.join(', ')}. Gere o arquivo completo.</p>}
        </div>
        <div className="acoes">
          <button className="principal" disabled={!!gravando || p.fora_do_arquivo.length > 0} onClick={() => gravar(etapa)}>
            {gravando ? gravando : p.prova_existente ? 'Atualizar prova' : `Importar ${p.total} questões`}
          </button>
          <button disabled={!!gravando} onClick={recomecar}>Cancelar</button>
        </div>
      </>
    )
  }

  return (
    <>
      <h1>Importar prova</h1>
      {etapa.tipo === 'imagens' ? (
        <div role="status">
          <p><b>{etapa.dados.prova.nome}</b> usa imagens. Envie o .zip gerado pela skill ou os arquivos que faltam.</p>
          <p className="nota">{etapa.faltando.length === 1 ? 'Falta 1' : `Faltam ${etapa.faltando.length}`}: {etapa.faltando.slice(0, 12).join(', ')}{etapa.faltando.length > 12 && '…'}</p>
        </div>
      ) : (
        <p>Envie o .zip gerado pela skill, sem descompactar. Você confere o resumo antes de gravar.</p>
      )}
      <label
        className="soltar"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); void receber([...e.dataTransfer.files]) }}
      >
        <input type="file" multiple accept=".zip,.json,.png,.jpg,.jpeg,.webp" disabled={etapa.tipo === 'lendo'}
          onChange={(e) => { void receber([...(e.target.files ?? [])]); e.target.value = '' }} />
        <span className="principal">{etapa.tipo === 'lendo' ? 'Conferindo…' : etapa.tipo === 'imagens' ? 'Escolher imagens' : 'Escolher arquivo'}</span>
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

import { strFromU8, unzip, type Unzipped } from 'fflate'
import { nomeBase } from './imagens'

const TIPO: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }
const extensao = (nome: string) => nome.split('.').pop()!.toLowerCase()

export const ehPacote = (f: File) => extensao(f.name) === 'zip'

// Abre o .zip da skill. Também serve a pasta da prova compactada à mão: o resto dela é ignorado.
export async function abrirPacote(f: File): Promise<File[] | string> {
  let conteudo: Unzipped
  try {
    const bytes = new Uint8Array(await f.arrayBuffer())
    conteudo = await new Promise((ok, falhou) => unzip(bytes, {
      filter: ({ name }) => !name.startsWith('__MACOSX/') && (nomeBase(name) === 'questoes.json' || extensao(name) in TIPO),
    }, (erro, dados) => (erro ? falhou(erro) : ok(dados))))
  } catch {
    return `${f.name}: não deu para abrir o .zip. Gere o arquivo de novo.`
  }
  const jsons = Object.keys(conteudo).filter((n) => nomeBase(n) === 'questoes.json')
  if (!jsons.length) return `${f.name}: não tem o questoes.json. Envie o .zip gerado pela skill.`
  if (jsons.length > 1) return `${f.name}: tem mais de uma prova. Envie uma por vez.`
  return Object.entries(conteudo).map(([nome, dados]) => nome === jsons[0]
    ? new File([strFromU8(dados)], 'questoes.json', { type: 'application/json' })
    : new File([dados as Uint8Array<ArrayBuffer>], nomeBase(nome), { type: TIPO[extensao(nome)] }))
}

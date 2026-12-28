import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const AREA = 'questoes'
const LIMITE = 5 * 1024 * 1024
const EXTENSAO: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

export const nomeBase = (caminho: string) => caminho.split('/').pop()!

export function problemaNaImagem(f: File): string | null {
  if (!EXTENSAO[f.type]) return `${f.name}: use PNG, JPG ou WebP.`
  if (f.size > LIMITE) return `${f.name}: passa de 5 MB.`
  return null
}

// O caminho leva o hash do conteúdo: imagem trocada é arquivo novo, nunca sobrescrito.
export async function caminhoNoStorage(slug: string, f: File): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))
  return `${slug}/${Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')}.${EXTENSAO[f.type]}`
}

export async function enviarImagens(envio: Map<string, File>, aoAvancar: (n: number) => void): Promise<string | null> {
  const fila = [...envio]
  let enviadas = 0
  let erro: string | null = null
  async function trabalhar() {
    for (let item = fila.shift(); item && !erro; item = fila.shift()) {
      const [caminho, f] = item
      const { error } = await supabase.storage.from(AREA).upload(caminho, f, { contentType: f.type, cacheControl: '31536000' })
      // Já existir é sucesso: mesmo caminho quer dizer mesmo conteúdo.
      const jaExiste = error && ('statusCode' in error && String(error.statusCode) === '409')
      if (error && !jaExiste) erro = `A imagem ${f.name} não foi enviada. Tente de novo.`
      else aoAvancar(++enviadas)
    }
  }
  await Promise.all([trabalhar(), trabalhar(), trabalhar(), trabalhar()])
  return erro
}

// Apaga a pasta inteira, inclusive imagens antigas que uma reimportação trocou.
// O banco só permite depois que a prova foi excluída.
export async function apagarImagens(slug: string): Promise<boolean> {
  const area = supabase.storage.from(AREA)
  for (;;) {
    const { data, error } = await area.list(slug, { limit: 100 })
    if (error) return false
    if (!data.length) return true
    const r = await area.remove(data.map((f) => `${slug}/${f.name}`))
    // Sem linha de volta, o banco recusou em silêncio (RLS).
    if (r.error || !r.data.length) return false
  }
}

// Endereços temporários: a área é privada.
export function useImagens(caminhos: string[]): Map<string, string> | 'erro' | null {
  const [urls, setUrls] = useState<Map<string, string> | 'erro' | null>(null)
  const chave = caminhos.join('|')
  useEffect(() => {
    if (!chave) return
    let valido = true
    setUrls(null)
    void supabase.storage.from(AREA).createSignedUrls(chave.split('|'), 3600).then(({ data, error }) => {
      if (!valido) return
      if (error || data.some((d) => d.error || !d.signedUrl)) setUrls('erro')
      else setUrls(new Map(data.map((d) => [d.path!, d.signedUrl!])))
    })
    return () => { valido = false }
  }, [chave])
  return urls
}

import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const chave = import.meta.env.VITE_SUPABASE_KEY

export const configurado = Boolean(url && chave)
export const supabase = createClient(url || 'http://nao-configurado.invalid', chave || 'x')

export type Perfil = {
  id: string
  email: string
  nome: string | null
  papel: 'aluno' | 'admin'
  status: 'pendente' | 'ativo' | 'bloqueado'
  criado_em: string
}

export type ProvaResumo = {
  id: number
  nome: string
  banca: string | null
  ano: number | null
  area: string | null
  gabarito_status: 'preliminar' | 'definitivo' | 'desconhecido'
  total: number
  anuladas: number
  revisadas: number
  com_ressalva: number
}

import { createClient } from '@supabase/supabase-js'
import type { Imagem } from './Figuras'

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
  slug: string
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

export type Habilidade = 'diagnostico' | 'tratamento' | 'exames' | 'conceito' | 'etica-legal'
export type Tema = { id: string; area: string; nome: string; ordem: number }
export type TemaResumo = Tema & { especialidade: string; principais: number; secundarias: number }
export type Modo = 'estudo' | 'prova'
export type Situacao = 'nova' | 'certa' | 'errada'
export type ItemMapa = { id: number; prova: number; tema: string; habilidade: Habilidade; situacao: Situacao }

export type SimuladoResumo = {
  id: number
  modo: Modo
  descricao: string
  criado_em: string
  finalizado_em: string | null
  total: number
  respondidas: number
  acertos: number | null
}

export type Alternativa = { letra: string; texto: string; justificativa?: string }
export type QuestaoSimulado = {
  id: number
  numero: number
  prova: string
  enunciado: string
  area: string
  tema: string
  habilidade: Habilidade
  anulada: boolean
  letra: string | null
  segundos: number | null
  imagens: Imagem[]
  alternativas: Alternativa[]
  // Só chegam no modo estudo ou depois de finalizar.
  gabarito?: string | null
  ponto_chave?: string
  ressalva?: string | null
  status_revisao?: 'nao_revisada' | 'aprovada' | 'corrigida'
}
export type Simulado = {
  id: number
  modo: Modo
  descricao: string
  criado_em: string
  finalizado_em: string | null
  questoes: QuestaoSimulado[]
}

type Placar = { respostas: number; acertos: number }
export type DadosDesempenho = {
  geral: Placar & { questoes: number; segundos: number | null }
  temas: (Tema & Placar)[]
  habilidades: (Placar & { habilidade: Habilidade })[]
  semanas: (Placar & { inicio: string })[]
}

export type QuestaoBanco = {
  id: number
  prova_id: number
  numero: number
  enunciado: string
  imagens: Imagem[]
  alternativas: Alternativa[]
  gabarito: string | null
  anulada: boolean
  tema_id: string
  habilidade: Habilidade
  ponto_chave: string
  ressalva: string | null
  status_revisao: 'nao_revisada' | 'aprovada' | 'corrigida'
}

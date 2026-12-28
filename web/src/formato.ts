import type { Habilidade, Modo } from './supabase'

export const HABILIDADES: Record<Habilidade, string> = {
  diagnostico: 'Diagnóstico',
  tratamento: 'Tratamento',
  exames: 'Exames',
  conceito: 'Conceito',
  'etica-legal': 'Ética e legislação',
}
export const MODOS: Record<Modo, string> = { estudo: 'Estudo', prova: 'Prova' }

export const porcento = (parte: number, total: number) => (total ? `${Math.round((100 * parte) / total)}%` : '–')
export const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
export const data = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })

export function duracao(segundos: number): string {
  const s = Math.round(segundos)
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)]
  const mm = h ? String(m).padStart(2, '0') : String(m)
  return `${h ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`
}

import type { CSSProperties } from 'react'

// Matiz fixo por área. É só apoio visual: o nome da área aparece sempre ao lado.
// Fora da lista ficam o vermelho e o verde, que significam errado e certo.
const MATIZES: Record<string, number> = {
  'Transtornos do humor': 255,
  'Psicoses': 310,
  'Ansiedade, TOC e trauma': 60,
  'Somáticos, factícios e dissociativos': 345,
  'Personalidade': 285,
  'Substâncias e dependências': 45,
  'Neurocognitivos': 235,
  'Infância e adolescência': 85,
  'Alimentação, sono e sexualidade': 330,
  'Psicofarmacologia': 195,
  'Psicoterapias e terapias biológicas': 270,
  'Interface clínica': 215,
  'Psiquiatria legal e ética': 105,
}

export const corDaArea = (area: string) => ({ '--h': MATIZES[area] ?? 225 }) as CSSProperties
export const preenchido = (parte: string) => ({ '--p': parte }) as CSSProperties

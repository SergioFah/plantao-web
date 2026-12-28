import type { ReactNode } from 'react'
import { porcento } from './formato'

export type Barra = { nome: string; acertos: number; respostas: number; extra?: ReactNode }

// Uma cor só: o comprimento já mostra o acerto, e o número vem ao lado.
export function Barras({ itens }: { itens: Barra[] }) {
  return (
    <ul className="barras">
      {itens.map((b) => (
        <li key={b.nome}>
          <span className="nome">{b.nome}</span>
          <span className="trilho" aria-hidden="true"><span style={{ width: porcento(b.acertos, b.respostas) }} /></span>
          <span className="valor"><b>{porcento(b.acertos, b.respostas)}</b> <span className="nota">{b.acertos} de {b.respostas}</span></span>
          {b.extra}
        </li>
      ))}
    </ul>
  )
}

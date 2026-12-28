import type { CSSProperties, ReactNode } from 'react'
import { porcento } from './formato'

export type Barra = { nome: string; acertos: number; respostas: number; cor?: CSSProperties; extra?: ReactNode }

// O comprimento mostra o acerto; a cor, quando há, só identifica a área.
export function Barras({ itens }: { itens: Barra[] }) {
  return (
    <ul className="barras">
      {itens.map((b) => (
        <li key={b.nome} className={b.cor && 'colorida'} style={b.cor}>
          <span className="nome">{b.nome}</span>
          <span className="trilho" aria-hidden="true"><span style={{ width: porcento(b.acertos, b.respostas) }} /></span>
          <span className="valor"><b>{porcento(b.acertos, b.respostas)}</b> <span className="nota">{b.acertos} de {b.respostas}</span></span>
          {b.extra}
        </li>
      ))}
    </ul>
  )
}

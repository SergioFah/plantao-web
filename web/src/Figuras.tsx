import { useImagens } from './imagens'

// Sem descricao: simulado em modo prova, em que ela poderia entregar a resposta.
export type Imagem = { arquivo: string; descricao?: string }

export function Figuras({ imagens }: { imagens: Imagem[] }) {
  const urls = useImagens(imagens.map((i) => i.arquivo))
  return imagens.map((i, n) => {
    const url = urls instanceof Map ? urls.get(i.arquivo) : undefined
    const texto = i.descricao ?? `Imagem ${n + 1} da questão`
    return (
      <figure className="figura" key={i.arquivo}>
        {url ? (
          <a href={url} target="_blank" rel="noreferrer" title="Abrir em tamanho original"><img src={url} alt={texto} /></a>
        ) : (
          <div className="vazia nota">{urls === 'erro' ? `A imagem não carregou. Recarregue a página. (${texto})` : 'Carregando imagem…'}</div>
        )}
      </figure>
    )
  })
}

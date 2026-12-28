# Como escrever a análise

Formato de cada item do lote:

```json
{
  "numero": 27,
  "tema": "personalidade/cluster-b",
  "temas_secundarios": [],
  "habilidade": "diagnostico",
  "ponto_chave": "Busca de atenção, teatralidade e sugestionabilidade definem a personalidade histriônica.",
  "ressalva": null,
  "concordancia": "concorda",
  "justificativas": {"A": "...", "B": "...", "C": "...", "D": "...", "E": "..."},
  "fontes": []
}
```

**Justificativas.** Uma ou duas frases por alternativa, em português do Brasil.
- Explique com os dados do caso: qual achado sustenta ou afasta a opção. "Não é a mais indicada" não ensina nada.
- Na errada, diga o que ela é ou quando seria certa. É aí que o aluno aprende a diferença.
- Não comece com "Correta" ou "Incorreta": a tela já mostra isso.
- Não cite outra alternativa pela letra. O simulado pode embaralhar a ordem; use o nome ("ao contrário da olanzapina").

**Ponto-chave.** A frase para levar para a prova.

**Concordância e ressalva.** O gabarito oficial nunca muda por opinião sua.
- `concorda`: a resposta oficial se sustenta. A ressalva ainda cabe se o enunciado tem imprecisão relevante.
- `incerta`: há mais de uma resposta defensável, ou falta dado.
- `diverge`: você defenderia outra. Diga qual e por quê.

Não force uma justificativa para um gabarito frágil. Escreva o raciocínio provável da banca e o problema na ressalva. Verifique em fonte atual, se tiver acesso, afirmações que mudam com o tempo: aprovação regulatória, lei, primeira linha de tratamento.

**Fontes.** Só material que você leu nesta tarefa, com página ou seção. Sem material, deixe `[]`; o sistema marca como conhecimento geral. Não cite livro ou diretriz de memória como se tivesse consultado.

**Material de apoio.** Explique com suas palavras, sem copiar trechos longos: apostilas têm direitos autorais.

**Tema.** O assunto que o aluno precisaria estudar para acertar, não o cenário. Efeito adverso de topiramato em paciente com compulsão alimentar é psicofarmacologia. Use secundário só quando ajudar a encontrar a questão.

**Habilidade.** `diagnostico`, `tratamento` (conduta, escolha de fármaco, contraindicação), `exames`, `conceito` (definição, mecanismo, critério, efeito) ou `etica-legal`.

**Anulada.** Justifique cada alternativa normalmente e explique na ressalva o provável motivo.

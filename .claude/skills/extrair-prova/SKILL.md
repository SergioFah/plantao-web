---
name: extrair-prova
description: Transforma PDFs de provas de múltipla escolha (residência médica, concursos, títulos de especialista) e seus gabaritos em um .zip validado (questoes.json e imagens), com justificativa para cada alternativa, tema e habilidade, pronto para enviar na tela Importar do sistema de simulados. Use sempre que o usuário enviar uma prova ou gabarito em PDF, pedir para extrair, cadastrar, importar ou comentar questões, popular o banco de questões, ou atualizar uma prova já extraída com o gabarito definitivo, mesmo que não cite a skill nem JSON.
---

# Extrair prova

O resultado vira material de estudo de alguém que vai confiar nele. Um erro silencioso (texto de uma questão com o gabarito de outra, justificativa convincente e errada) é pior que uma falha visível. Por isso o trabalho é dividido:

- **Scripts** cuidam de enunciado, alternativas e gabarito. Não redigite nem "melhore" esses textos, inclusive erros de digitação da prova.
- **Você** escreve justificativas, tema e ressalvas, e olha as páginas quando o script pede.

Dependências: `pip install pdfplumber jsonschema`. Os caminhos `scripts/` e `references/` abaixo são relativos a esta skill.

## 1. Reconhecer os arquivos

Leia a capa e uma página de questões da prova para obter banca, órgão, edição, data, área e tipo de caderno. Liste as seções do gabarito:

```bash
python3 scripts/extrair.py --gabarito GAB.pdf --listar-gabaritos
```

Escolha a seção pela área e pelo **tipo** do caderno. Tipo errado dá um gabarito plausível e todo errado. Se a área ou o tipo não estiver claro, pergunte.

Datas do nome do arquivo, da capa e do gabarito às vezes se contradizem. `--ano` é o ano de aplicação; conte ao usuário a contradição e o que você adotou.

Prefira o gabarito definitivo. Se só houver o preliminar, siga e avise.

## 2. Extrair

```bash
python3 scripts/extrair.py --prova PROVA.pdf --gabarito GAB.pdf \
  --cargo "PSICOTERAPIA" --tipo 1 --saida provas/<slug> \
  --nome "ENARE 2025/2026 – Psicoterapia" --banca FGV --orgao EBSERH \
  --edicao 2025/2026 --ano 2025 --data 2025-10-19 \
  --especialidade psiquiatria --area Psicoterapia
```

O slug é a identidade da prova no banco (`<exame>-<edicao>-<area>`); manter o mesmo ao reprocessar. Se prova e gabarito estão no mesmo PDF, passe o arquivo duas vezes com `--paginas-prova` e `--paginas-gabarito`.

Saída 0 é sucesso; 1 indica pendência com nível `erro`; 2, seção de gabarito ambígua. Resolva cada `erro` e confira cada `aviso` olhando a página do PDF:

- **Trecho mal extraído:** crie `correcoes.json` na pasta da prova: `[{"numero": 40, "campo": "enunciado", "de": "...", "para": "...", "motivo": "..."}]`. `campo` é `enunciado` ou a letra. Só para igualar ao que está impresso.
- **Questões faltando ou formato não reconhecido:** ajuste o script para o caso geral e acrescente um teste em `tests/`, em vez de completar o JSON à mão. A próxima prova da banca terá o mesmo formato.
- **Gabarito ilegível para o script:** transcreva olhando a página para um JSON `{"1": "A", "2": "ANULADA"}` e use `--gabarito-manual`.
- **PDF sem camada de texto:** rode OCR (`ocrmypdf -l por`) e repita.
- **Imagens:** abra cada PNG, confirme que é da questão indicada e descreva em `descricoes_imagens`.

Prova de certo/errado não é suportada: avise e pare.

Mesmo sem pendências, compare com o PDF três questões: a primeira de uma coluna direita, uma no meio e a última.

## 3. Conferência cega (recomendada)

Antes de olhar o gabarito, responda a partir de `questoes-sem-gabarito.md` e grave `respostas-cegas.json` (`{"1": "B", ...}`). Muitas divergências revelam gabarito trocado, e as poucas que sobram mostram onde a questão é discutível. Se você já viu o gabarito, pule: uma conferência que não é cega só dá falsa segurança.

## 4. Analisar em lotes

Leia `references/justificativas.md` e a lista em `references/temas/<especialidade>.json`. Leia também os materiais de apoio que o usuário indicar, buscando os trechos pertinentes.

Grave lotes de cerca de 20 questões em `analise/lote-01.json`, `lote-02.json`..., e valide cada um antes do próximo:

```bash
python3 scripts/montar.py provas/<slug> --parcial
```

Especialidade sem lista de temas: proponha uma ao usuário antes de analisar e grave em `references/temas/<especialidade>.json`, no formato das que existem. Códigos só com letras minúsculas sem acento e hífen. O `.zip` leva a lista, e o site cadastra os temas novos na importação. Os temas são fechados porque o percentual de acerto por tema depende de um nome só para cada assunto: use os existentes e acrescente só o que faltar, sem renomear códigos.

## 5. Montar e entregar

```bash
python3 scripts/montar.py provas/<slug>
```

Gera `questoes.json` (contrato em `references/questoes.schema.json`), `relatorio.md` e `<slug>.zip`, que junta o `questoes.json` e as imagens usadas.

**A entrega é o `<slug>.zip`:** o usuário envia esse arquivo na tela Importar do site, sem descompactar. Entregue-o como arquivo, se o ambiente permitir, e informe o caminho completo. Não monte o .zip à mão nem mude o conteúdo depois; se algo mudar, rode `montar.py` de novo.

Diga ao usuário: quantas questões, anuladas, situação do gabarito, quais questões têm ressalva e se as justificativas usaram material de apoio ou só conhecimento geral. Lembre que todas saem como `nao_revisada`.

## Atualizar para o gabarito definitivo

Rode a etapa 2 com o novo arquivo e a mesma `--saida`. Compare os gabaritos, reescreva a análise só das questões que mudaram ou foram anuladas e monte de novo.

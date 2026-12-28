#!/usr/bin/env python3
"""Extrai questões e gabarito de PDFs de prova para prova.base.json.

Etapa determinística: nenhum texto aqui passa por IA. Tudo que o script não
consegue resolver com segurança vira item em "pendencias", para alguém olhar.
"""
import argparse
import hashlib
import json
import re
import statistics
import sys
import unicodedata
from collections import Counter
from pathlib import Path

import pdfplumber

LETRAS = "ABCDE"
LIXO = re.compile(r"pcimarkpci|www\.\S+\.com|^\s*https?://|^\s*(?:[ÁA]REA LIVRE|RASCUNHO)\s*$", re.I)

# Um estilo por formato de banca. O script escolhe o que explica mais questões.
ESTILOS_QUESTAO = {
    "questao_n": re.compile(r"^QUEST[ÃA]O\s*(?:N[ºo°.]*\s*)?0*(\d{1,3})\b[\s.:–-]*(.*)$", re.I),
    "numero_isolado": re.compile(r"^0*(\d{1,3})$"),
    "numero_ponto": re.compile(r"^0*(\d{1,3})\s*[.)–-]\s+(\S.*)$"),
}
ESTILOS_ALTERNATIVA = {
    "(A)": re.compile(r"^\(\s*([A-Ea-e])\s*\)\s*(.*)$"),
    "A)": re.compile(r"^([A-Ea-e])\s*\)\s*(.*)$"),
    "A.": re.compile(r"^([A-E])\s*[.–-]\s+(.*)$"),
}
ANULADA = {"*", "X", "#", "-", "–", "ANULADA", "ANUL", "NULA", "N"}


def normalizar(s):
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s).strip().upper()


def faixa_paginas(texto, total):
    if not texto:
        return list(range(1, total + 1))
    out = []
    for parte in texto.split(","):
        a, _, b = parte.partition("-")
        out += range(int(a), int(b or a) + 1)
    return [p for p in out if 1 <= p <= total]


# ---------------------------------------------------------------- leitura

def alinhar_subscritos(pagina):
    """Põe índice e expoente (SatO₂, HCO₃⁻, mm³) na linha da letra a que estão colados.

    Sem isso o "2" de SatO2, impresso mais baixo, vai parar no meio da linha seguinte.
    """
    ref = ant = None
    for c in pagina.chars:
        if not c["text"].strip():
            continue
        colado = ant and abs(c["x0"] - ant["x1"]) < 1.5
        if ref and colado and c["size"] < 0.75 * ref["size"] and \
                c["top"] < ref["bottom"] and c["bottom"] > ref["top"]:
            c["top"], c["bottom"], c["doctop"] = ref["top"], ref["bottom"], ref["doctop"]
        else:
            ref = c
        ant = c


def linhas_de(regiao):
    try:
        brutas = regiao.extract_text_lines(return_chars=True)
    except (ValueError, IndexError):
        return []
    out = []
    for l in brutas:
        chars = [c for c in l["chars"] if c["text"].strip()]
        texto = re.sub(r"\s+", " ", l["text"]).strip()
        if not chars or not texto or LIXO.search(texto):
            continue
        out.append({
            "texto": texto, "x0": l["x0"], "top": l["top"], "bottom": l["bottom"],
            "tam": statistics.median(c["size"] for c in chars),
            "negrito": sum("bold" in c["fontname"].lower() for c in chars) > len(chars) / 2,
        })
    return out


def margens(linhas, altura):
    return [l for l in linhas if l["top"] < altura * 0.1 or l["bottom"] > altura * 0.9]


def cabecalhos_repetidos(paginas, linhas_pag):
    """Linhas do topo/rodapé que se repetem entre páginas (número à parte).

    Linha só de números ("8", ou "8 12" em duas colunas) costuma ser a questão que
    abre a página: só é número de página se acompanhar a paginação.
    """
    marcadores = [*ESTILOS_QUESTAO.values(), *ESTILOS_ALTERNATIVA.values()]

    def chave(l):
        # "QUESTÃO 12" no alto da página também se repete, mas é conteúdo.
        if not re.search(r"[^\W\d]", l["texto"]) or any(rx.match(l["texto"]) for rx in marcadores):
            return None
        return re.sub(r"\d+", "#", l["texto"]), round(l["top"] / 4)

    cont, desloc = Counter(), Counter()
    for num, pg in paginas.items():
        topo_rodape = margens(linhas_pag[num], pg.height)
        cont.update({chave(l) for l in topo_rodape} - {None})
        desloc.update({int(l["texto"]) - num for l in topo_rodape if l["texto"].isdigit()})
    minimo = max(2, len(paginas) * 0.4)
    repetidas = {t for t, n in cont.items() if n >= minimo}
    deslocs = {d for d, n in desloc.items() if n >= minimo}
    return lambda l, num: (int(l["texto"]) - num in deslocs if l["texto"].isdigit() else chave(l) in repetidas)


def limites_verticais(pg, num, linhas, repetida):
    """Corta cabeçalho e rodapé andando da borda para dentro.

    Para na primeira linha que não se repete: assim uma frase do enunciado que
    por acaso se repita nunca leva junto o conteúdo entre ela e a borda.
    """
    topo, base = 0, pg.height
    for l in sorted(linhas, key=lambda l: l["top"]):
        if l["top"] >= pg.height * 0.1 or not repetida(l, num):
            break
        topo = l["bottom"] + 1
    for l in sorted(linhas, key=lambda l: -l["bottom"]):
        if l["bottom"] <= pg.height * 0.9 or not repetida(l, num):
            break
        base = l["top"] - 1
    return topo, base


def achar_calha(regiao, largura):
    """Posição x do vão entre duas colunas, ou None se a página é coluna única.

    Ler uma página de duas colunas como se fosse uma troca o texto de questões
    vizinhas sem deixar rastro: a contagem continua batendo. Daí este cuidado.
    """
    palavras = regiao.extract_words()
    if len(palavras) < 30:
        return None
    melhor = None
    for x in range(int(largura * 0.40), int(largura * 0.60)):
        cruza = sum(w["x0"] < x < w["x1"] for w in palavras)
        esq = sum(w["x1"] <= x for w in palavras)
        dir_ = sum(w["x0"] >= x for w in palavras)
        cand = (cruza, abs(x - largura / 2), x, esq, dir_)
        if melhor is None or cand < melhor:
            melhor = cand
    cruza, _, x, esq, dir_ = melhor
    n = len(palavras)
    if cruza > 0.01 * n or min(esq, dir_) < 0.08 * n:
        return None
    # Coluna única justificada também pode ter um x "livre" por acaso: exige que
    # o vão seja de fato vazio numa faixa, não só numa linha vertical de 1pt.
    vao = sum(w["x0"] < x + 4 and w["x1"] > x - 4 for w in palavras)
    return x if vao <= 0.015 * n else None


def ler_prova(pdf, numeros, pend):
    for i in numeros:
        alinhar_subscritos(pdf.pages[i - 1])
    # Texto girado (marca d'água) fica de fora.
    paginas = {i: pdf.pages[i - 1].filter(lambda o: o.get("upright", True)) for i in numeros}
    linhas_pag = {i: linhas_de(pg) for i, pg in paginas.items()}
    repetida = cabecalhos_repetidos(paginas, linhas_pag)
    imgs_vistas = Counter(
        tuple(round(i[k]) for k in ("x0", "top", "x1", "bottom")) for pg in paginas.values() for i in pg.images)
    linhas, imagens, colunas = [], [], {}
    for num, pg in paginas.items():
        topo, base = limites_verticais(pg, num, linhas_pag[num], repetida)
        corpo = pg.crop((0, topo, pg.width, base))
        x = achar_calha(corpo, pg.width)
        colunas[num] = 2 if x else 1
        caixas = [(0, x), (x, pg.width)] if x else [(0, pg.width)]
        for c, (x0, x1) in enumerate(caixas):
            for l in linhas_de(pg.crop((x0, topo, x1, base))):
                linhas.append({**l, "pag": num, "col": c})
            for im in pg.images:
                chave = tuple(round(im[k]) for k in ("x0", "top", "x1", "bottom"))
                meio = (im["x0"] + im["x1"]) / 2
                fundo = imgs_vistas[chave] >= 2 and len(paginas) > 2
                grande = im["x1"] - im["x0"] > 30 and im["bottom"] - im["top"] > 30
                if x0 <= meio < x1 and grande and not fundo:
                    imagens.append({"pag": num, "col": c, "top": im["top"],
                                    "bbox": (max(0, im["x0"]), max(0, im["top"]),
                                             min(pg.width, im["x1"]), min(pg.height, im["bottom"]))})
    if not linhas:
        pend.append({"nivel": "erro", "questao": None,
                     "msg": "O PDF não tem camada de texto (provável digitalização). Use OCR ou transcreva olhando as páginas."})
    return linhas, imagens, colunas


# ---------------------------------------------------------------- questões

def escolher_estilo(estilos, linhas, sequencial):
    placar = {}
    for nome, rx in estilos.items():
        if sequencial:
            esperado, n = 1, 0
            for l in linhas:
                m = rx.match(l["texto"])
                if m and int(m[1]) == esperado:
                    esperado, n = esperado + 1, n + 1
            placar[nome] = n
        else:
            placar[nome] = sum(bool(rx.match(l["texto"])) for l in linhas)
    nome = max(placar, key=placar.get)
    return nome, placar


def juntar(blocos):
    """Une linhas em parágrafos. Hífen no fim da linha é mantido e reportado."""
    pars, hifens = [], []
    for texto, novo in blocos:
        texto = re.sub(r"(\w)- (?!(?:e|ou)\b)(\w)", r"\1-\2", texto)
        if novo or not pars:
            pars.append(texto)
        elif re.search(r"\w-$", pars[-1]):
            hifens.append(pars[-1].split()[-1] + texto.split()[0])
            pars[-1] += texto
        else:
            pars[-1] += " " + texto
    return "\n".join(pars), hifens


def segmentar(linhas, inicio, pend):
    tam_corpo = Counter(round(l["tam"], 1) for l in linhas).most_common(1)[0][0]
    est_q, placar_q = escolher_estilo(ESTILOS_QUESTAO, linhas, True)
    est_a, placar_a = escolher_estilo(ESTILOS_ALTERNATIVA, linhas, False)
    rx_q, rx_a = ESTILOS_QUESTAO[est_q], ESTILOS_ALTERNATIVA[est_a]
    passos = [b["top"] - a["top"] for a, b in zip(linhas, linhas[1:])
              if (a["pag"], a["col"]) == (b["pag"], b["col"]) and 0 < b["top"] - a["top"] < 3 * tam_corpo]
    # Primeiro quartil: alternativas costumam ter entrelinha maior que o parágrafo.
    passo = sorted(passos)[len(passos) // 4] if passos else tam_corpo * 1.2

    # Quantas alternativas a prova usa (4 ou 5), pelo que mais aparece.
    letras = Counter(m[1].upper() for l in linhas if (m := rx_a.match(l["texto"])))
    n_alt = 5 if letras["E"] > 0.5 * max(1, letras["D"]) else 4

    questoes, atual, secao, soltas, ant = [], None, None, [], None
    esperado = inicio
    for l in linhas:
        mesma = ant and (ant["pag"], ant["col"]) == (l["pag"], l["col"])
        salto = (l["top"] - ant["top"]) if mesma else None
        ant = l
        completa = atual and len(atual["alts"]) >= n_alt
        m = rx_q.match(l["texto"])
        # Um número isolado pode ser dado de tabela: só abre questão nova se a
        # anterior já fechou as alternativas.
        if m and int(m[1]) == esperado and (atual is None or completa or est_q == "questao_n"):
            titulos = [s for s in soltas if s["pag"] == l["pag"] and
                       (s["tam"] > tam_corpo * 1.15 or s["negrito"])]
            if titulos:
                secao = " ".join(s["texto"] for s in titulos)
            resto = [s for s in soltas if s not in titulos and questoes]
            if resto:
                pend.append({"nivel": "aviso", "questao": esperado,
                             "msg": "Texto solto antes da questão (texto de apoio compartilhado?): "
                                    + " ".join(s["texto"] for s in resto)[:300]})
            atual = {"numero": esperado, "secao": secao, "pag": l["pag"], "col": l["col"],
                     "top": l["top"], "enun": [], "alts": []}
            questoes.append(atual)
            soltas, esperado = [], esperado + 1
            if m.lastindex and m.lastindex > 1 and m[2]:
                atual["enun"].append((m[2], True))
            continue
        if atual is None:
            soltas.append(l)
            continue
        a = rx_a.match(l["texto"])
        if a and len(atual["alts"]) < n_alt and a[1].upper() == LETRAS[len(atual["alts"])]:
            atual["alts"].append({"letra": a[1].upper(), "blocos": [(a[2], True)], "x0": l["x0"]})
            continue
        if completa:
            alt = atual["alts"][-1]
            solta = (salto is not None and salto > 1.4 * passo) or \
                    (salto is None and l["x0"] <= alt["x0"] + 2) or soltas
            if solta:
                soltas.append(l)
                continue
        if atual["alts"]:
            atual["alts"][-1]["blocos"].append((l["texto"], False))
        else:
            novo = salto is None and not atual["enun"] or \
                (salto is not None and salto > 1.1 * passo) or \
                bool(re.match(r"^(?:[IVX]{1,5}\s*[.–)-]|[•●▪])\s*\S", l["texto"]))
            atual["enun"].append((l["texto"], novo))
    if soltas and questoes:
        pend.append({"nivel": "info", "questao": None,
                     "msg": "Texto após a última questão, ignorado: " + " ".join(s["texto"] for s in soltas)[:200]})

    out = []
    for q in questoes:
        enun, h = juntar(q["enun"])
        alts = []
        for a in q["alts"]:
            t, h2 = juntar([b for b in a["blocos"] if b[0]])
            alts.append({"letra": a["letra"], "texto": t})
            h += h2
        if h:
            pend.append({"nivel": "aviso", "questao": q["numero"],
                         "msg": "Hífen em quebra de linha, conferir se é palavra composta: " + ", ".join(h)})
        if len(alts) != n_alt or any(not a["texto"] for a in alts):
            pend.append({"nivel": "erro", "questao": q["numero"],
                         "msg": f"Alternativas incompletas: {[a['letra'] for a in alts]} (esperado {n_alt})"})
        if len(enun) < 15:
            pend.append({"nivel": "erro", "questao": q["numero"], "msg": f"Enunciado curto demais: {enun!r}"})
        if re.search(r"\b(figura|imagem|gr[áa]fico|tabela|fotografia|quadro) (abaixo|a seguir|acima|mostra)", enun, re.I):
            pend.append({"nivel": "aviso", "questao": q["numero"], "msg": "Enunciado cita elemento visual; conferir na página."})
        out.append({"numero": q["numero"], "secao": q["secao"], "pagina": q["pag"],
                    "enunciado": enun, "alternativas": alts, "imagens": []})
    info = {"estilo_questao": est_q, "estilo_alternativa": est_a, "alternativas_por_questao": n_alt,
            "placar_estilos": {**placar_q, **placar_a}}
    return out, questoes, info


def anexar_imagens(pdf, imagens, marcas, questoes, saida, pend):
    if not marcas:
        return
    for im in imagens:
        pos = (im["pag"], im["col"], im["top"])
        antes = [i for i, q in enumerate(marcas) if (q["pag"], q["col"], q["top"]) <= pos]
        if not antes or im["pag"] > max(q["pag"] for q in marcas):
            continue
        q = questoes[antes[-1]]
        nome = f"q{q['numero']:03d}-{len(q['imagens']) + 1}.png"
        (saida / "imagens").mkdir(exist_ok=True)
        pdf.pages[im["pag"] - 1].crop(im["bbox"]).to_image(resolution=200).save(saida / "imagens" / nome)
        q["imagens"].append({"arquivo": f"imagens/{nome}", "descricao": None})
        pend.append({"nivel": "aviso", "questao": q["numero"],
                     "msg": f"Imagem extraída ({nome}): abrir, confirmar que é desta questão e descrever."})


# ---------------------------------------------------------------- gabarito

def ler_gabarito(pdf, numeros):
    blocos, titulo, atual, nums = [], [], None, None

    def registrar(pares):
        nonlocal atual, titulo
        for n, r in pares:
            if atual is None or n == 1 or n in atual["respostas"]:
                atual = {"titulo": titulo, "respostas": {}, "legenda": []}
                blocos.append(atual)
                titulo = []
            atual["respostas"][n] = r

    for p in numeros:
        for linha in (pdf.pages[p - 1].extract_text() or "").splitlines():
            linha = linha.strip()
            if not linha or LIXO.search(linha):
                continue
            tk = linha.split()
            eh_resp = [t.upper() in ANULADA or re.fullmatch(r"[A-Ea-e](?:\*|(?:[/,][A-Ea-e])*)", t) for t in tk]
            if nums and len(tk) == len(nums) and all(eh_resp):
                registrar(zip(nums, (t.upper() for t in tk)))
                nums = None
                continue
            if all(t.isdigit() for t in tk) and (len(tk) > 1 or (atual and int(tk[0]) == len(atual["respostas"]) + 1)):
                v = [int(t) for t in tk]
                nums = v if v == list(range(v[0], v[0] + len(v))) else None
                continue
            pares = re.findall(r"(\d{1,3})\s*[-–.:)=]?\s*(ANULADA|NULA|[A-E]\*?|[*X#])(?=\s|$|[,;|])", linha, re.I)
            if pares and not re.sub(r"\d{1,3}\s*[-–.:)=]?\s*(ANULADA|NULA|[A-E]\*?|[*X#])(?=\s|$|[,;|])|[\s,;|]", "", linha, flags=re.I):
                registrar((int(n), r.upper()) for n, r in pares)
                continue
            if re.match(r"^\*\s*quest", linha, re.I):  # legenda do bloco anterior
                if atual and linha not in atual["legenda"]:
                    atual["legenda"].append(linha)
                continue
            titulo.append(linha)
    # Linhas de título comuns a quase todos os blocos não ajudam a distinguir.
    comuns = Counter(t for b in blocos for t in set(re.sub(r"\d+", "#", x) for x in b["titulo"]))
    for b in blocos:
        proprias = [t for t in b["titulo"] if len(blocos) < 3 or
                    comuns[re.sub(r"\d+", "#", t)] <= len(blocos) * 0.6]
        b["rotulo"] = " | ".join(proprias) or "(sem título)"
        b["completo"] = " ".join(b["titulo"])
    return blocos


def escolher_gabarito(blocos, cargo, tipo):
    sel = blocos
    if cargo:
        alvo = normalizar(cargo)
        sel = [b for b in sel if alvo in normalizar(b["completo"])]
        # "PSIQUIATRIA" não pode casar com "PSIQUIATRIA FORENSE" se existir a exata.
        exatos = [b for b in sel if any(
            re.search(r"(?:^|[-–|:]\s*)" + re.escape(alvo) + r"$", normalizar(t)) for t in b["titulo"])]
        sel = exatos or sel
    if tipo:
        n = re.escape(str(tipo))
        com_tipo = [b for b in sel if re.search(rf"\bTIPO\s*0*{n}\b|[-–] 0*{n}(?: [-–]|$)", normalizar(b["completo"]))]
        if com_tipo:
            sel = com_tipo
        elif sel:
            print(f"AVISO: o gabarito não identifica o tipo {tipo}; confira se a seção é a certa.")
    return sel


def sha256(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--prova", help="PDF da prova")
    ap.add_argument("--gabarito", help="PDF do gabarito (pode ser o mesmo da prova)")
    ap.add_argument("--gabarito-manual", help='JSON {"1": "A", "2": "ANULADA"} quando o PDF não é legível')
    ap.add_argument("--saida", help="pasta de saída, uma por prova")
    ap.add_argument("--listar-gabaritos", action="store_true", help="só lista as seções do gabarito e sai")
    ap.add_argument("--cargo", help="texto que identifica a seção do gabarito, ex.: PSICOTERAPIA")
    ap.add_argument("--tipo", help="tipo/versão do caderno, ex.: 1")
    ap.add_argument("--paginas-prova", help="ex.: 3-13 (padrão: todas)")
    ap.add_argument("--paginas-gabarito", help="ex.: 40-43 (padrão: todas)")
    ap.add_argument("--inicio", type=int, default=1, help="número da primeira questão")
    for c in ("nome", "banca", "orgao", "edicao", "area", "especialidade", "data"):
        ap.add_argument("--" + c)
    ap.add_argument("--ano", type=int, help="ano em que a prova foi aplicada")
    ap.add_argument("--status-gabarito", choices=["preliminar", "definitivo", "desconhecido"])
    a = ap.parse_args()

    blocos, texto_gab = [], ""
    if a.gabarito:
        with pdfplumber.open(a.gabarito) as pdf:
            pags = faixa_paginas(a.paginas_gabarito, len(pdf.pages))
            blocos = ler_gabarito(pdf, pags)
            texto_gab = normalizar(" ".join(b["completo"] for b in blocos))
    if a.listar_gabaritos:
        for b in blocos:
            print(f"{len(b['respostas']):4d} respostas  {b['rotulo']}")
        return
    if not (a.prova and a.saida):
        ap.error("--prova e --saida são obrigatórios")

    pend, saida = [], Path(a.saida)
    saida.mkdir(parents=True, exist_ok=True)

    respostas, iguais, legenda = {}, [], []
    if a.gabarito_manual:
        respostas = {int(k): v.upper() for k, v in json.loads(Path(a.gabarito_manual).read_text()).items()}
        pend.append({"nivel": "aviso", "questao": None, "msg": "Gabarito transcrito à mão: conferir contra o original."})
    elif blocos:
        sel = escolher_gabarito(blocos, a.cargo, a.tipo)
        if len(sel) != 1:
            print(f"ERRO: {len(sel)} seções do gabarito casam com --cargo/--tipo. Disponíveis:", file=sys.stderr)
            for b in (sel or blocos):
                print(f"  - {b['rotulo']}", file=sys.stderr)
            sys.exit(2)
        respostas, legenda = sel[0]["respostas"], sel[0]["legenda"]
        iguais = [b["rotulo"] for b in blocos if b is not sel[0] and b["respostas"] == respostas]
        print("Gabarito usado:", sel[0]["rotulo"])
    else:
        pend.append({"nivel": "erro", "questao": None, "msg": "Nenhum gabarito reconhecido. Use --gabarito-manual."})

    status = a.status_gabarito or ("preliminar" if "PRELIMINAR" in texto_gab else
                                   "definitivo" if re.search("DEFINITIV|POS.RECURSO", texto_gab) else "desconhecido")

    with pdfplumber.open(a.prova) as pdf:
        pags = faixa_paginas(a.paginas_prova, len(pdf.pages))
        linhas, imagens, colunas = ler_prova(pdf, pags, pend)
        questoes, marcas, info = segmentar(linhas, a.inicio, pend) if linhas else ([], [], {})
        anexar_imagens(pdf, imagens, marcas, questoes, saida, pend)

    for q in questoes:
        r = respostas.get(q["numero"])
        if r and re.fullmatch(r"[A-E]\*", r):
            # "A*" mantém a letra; o que o asterisco significa depende da legenda da banca.
            r = r[0]
            pend.append({"nivel": "aviso", "questao": q["numero"], "msg": f"Gabarito {r} marcado com asterisco: "
                         + (" ".join(legenda) or "sem legenda reconhecida, ver o PDF") + " Registrar na ressalva."})
        q["anulada"] = r in ANULADA
        q["gabarito"] = r if r and r in LETRAS and len(r) == 1 else None
        if r is None:
            pend.append({"nivel": "erro", "questao": q["numero"], "msg": "Sem resposta no gabarito."})
        elif not q["anulada"] and q["gabarito"] is None:
            pend.append({"nivel": "erro", "questao": q["numero"], "msg": f"Resposta não suportada: {r!r}"})
        elif q["gabarito"] and q["gabarito"] not in [x["letra"] for x in q["alternativas"]]:
            pend.append({"nivel": "erro", "questao": q["numero"], "msg": f"Gabarito {r} não existe entre as alternativas."})
    sobra = sorted(set(respostas) - {q["numero"] for q in questoes})
    if sobra:
        pend.append({"nivel": "erro", "questao": None,
                     "msg": f"O gabarito tem questões que não foram encontradas na prova: {sobra}"})
    if status != "definitivo":
        pend.append({"nivel": "aviso", "questao": None,
                     "msg": f"Gabarito {status}: respostas podem mudar ou ser anuladas após recursos."})

    slug = saida.name
    fontes = [{"arquivo": Path(a.prova).name, "papel": "prova", "sha256": sha256(a.prova)}]
    if a.gabarito:
        fontes.append({"arquivo": Path(a.gabarito).name, "papel": "gabarito", "sha256": sha256(a.gabarito)})
    base = {
        "prova": {
            "slug": slug, "nome": a.nome or slug, "banca": a.banca, "orgao": a.orgao, "ano": a.ano,
            "edicao": a.edicao, "data_aplicacao": a.data, "especialidade": a.especialidade, "area": a.area,
            "tipo_caderno": a.tipo, "gabarito_status": status, "areas_com_gabarito_identico": iguais,
            "arquivos": fontes,
        },
        "extracao": {**info, "colunas_por_pagina": colunas},
        "pendencias": pend,
        "questoes": questoes,
    }
    (saida / "prova.base.json").write_text(json.dumps(base, ensure_ascii=False, indent=2) + "\n")

    # Versão sem gabarito, para a conferência cega.
    md = [f"# {base['prova']['nome']} (sem gabarito)\n"]
    for q in questoes:
        md.append(f"## {q['numero']}\n{q['enunciado']}\n" + "\n".join(
            f"({x['letra']}) {x['texto']}" for x in q["alternativas"]) + "\n")
    (saida / "questoes-sem-gabarito.md").write_text("\n".join(md))

    print(f"{len(questoes)} questões | estilo {info.get('estilo_questao')} | "
          f"{sum(q['anulada'] for q in questoes)} anuladas | gabarito {status}")
    if iguais:
        print("Áreas com gabarito idêntico (provavelmente a mesma prova):", "; ".join(iguais))
    for p in pend:
        print(f"[{p['nivel']}] {'Q%s: ' % p['questao'] if p['questao'] else ''}{p['msg']}")
    if any(p["nivel"] == "erro" for p in pend):
        sys.exit(1)


if __name__ == "__main__":
    main()

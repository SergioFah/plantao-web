#!/usr/bin/env python3
"""Junta prova.base.json + analise/*.json em questoes.json, valida tudo e gera <slug>.zip.

O .zip (questoes.json + imagens) é o arquivo que se envia na tela Importar do site.

Texto e gabarito vêm só da base. A análise não consegue alterá-los: correções de
extração passam por correcoes.json, com o trecho exato e o motivo.
"""
import argparse
import json
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
LIMITE_IMAGEM = 5 * 1024 * 1024  # o mesmo do site
CAMPOS = {"numero", "tema", "temas_secundarios", "habilidade", "ponto_chave", "ressalva",
          "concordancia", "justificativas", "fontes", "descricoes_imagens"}


def ler(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pasta", help="pasta da prova, com prova.base.json")
    ap.add_argument("--parcial", action="store_true", help="valida só os lotes prontos, sem gravar questoes.json")
    a = ap.parse_args()
    pasta = Path(a.pasta)
    base, erros, avisos = ler(pasta / "prova.base.json"), [], []
    por_num = {q["numero"]: q for q in base["questoes"]}

    # Correções de extração, uma a uma e rastreáveis.
    correcoes = ler(pasta / "correcoes.json") if (pasta / "correcoes.json").exists() else []
    corrigidas = set()
    for c in correcoes:
        q = por_num.get(c["numero"])
        alvo = q if q and c["campo"] == "enunciado" else next(
            (x for x in (q or {}).get("alternativas", []) if x["letra"] == c["campo"]), None)
        chave = "enunciado" if c["campo"] == "enunciado" else "texto"
        if not alvo or not c.get("motivo") or alvo[chave].count(c["de"]) != 1:
            erros.append(f"Q{c['numero']}: correção inválida em {c['campo']} (o trecho 'de' deve aparecer uma vez e ter motivo)")
            continue
        alvo[chave] = alvo[chave].replace(c["de"], c["para"])
        corrigidas.add(c["numero"])

    for p in base["pendencias"]:
        if p["nivel"] == "erro" and p["questao"] not in corrigidas:
            erros.append(f"Extração{' Q%s' % p['questao'] if p['questao'] else ''}: {p['msg']}")

    esp = base["prova"]["especialidade"]
    arq_temas = RAIZ / "references" / "temas" / f"{esp}.json"
    temas, lista_temas = {}, []
    if arq_temas.exists():
        lista_temas = [{"id": f"{ar['id']}/{t}", "area": ar["nome"], "nome": n}
                       for ar in ler(arq_temas)["areas"] for t, n in ar["temas"].items()]
        temas = {t["id"]: f"{t['area']} › {t['nome']}" for t in lista_temas}
    else:
        erros.append(f"Não há lista de temas para a especialidade {esp!r} em references/temas/")

    analise = {}
    for arq in sorted((pasta / "analise").glob("*.json")):
        for x in ler(arq):
            n = x.get("numero")
            if n in analise:
                erros.append(f"Q{n}: analisada em mais de um lote")
            if extra := set(x) - CAMPOS:
                erros.append(f"Q{n}: campos desconhecidos na análise: {sorted(extra)}")
            analise[n] = x
    if fora := sorted(set(analise) - set(por_num)):
        erros.append(f"Análise de questões que não existem: {fora}")
    faltam = sorted(set(por_num) - set(analise))
    if faltam and not a.parcial:
        erros.append(f"Sem análise: {faltam}")

    cegas = {int(k): v for k, v in ler(pasta / "respostas-cegas.json").items()} if (pasta / "respostas-cegas.json").exists() else {}

    saida = []
    for n, q in sorted(por_num.items()):
        x = analise.get(n)
        if not x:
            continue
        just = x.get("justificativas", {})
        letras = [alt["letra"] for alt in q["alternativas"]]
        if sorted(just) != letras:
            erros.append(f"Q{n}: justificativas para {sorted(just)}, alternativas são {letras}")
        for t in [x.get("tema"), *x.get("temas_secundarios", [])]:
            if temas and t not in temas:
                erros.append(f"Q{n}: tema fora da lista: {t!r}")
        if x.get("concordancia") != "concorda" and not x.get("ressalva"):
            erros.append(f"Q{n}: concordância {x.get('concordancia')!r} exige ressalva explicando")
        for letra, t in just.items():
            certa = letra == q["gabarito"]
            ini = t.strip().lower()
            if q["gabarito"] and ((certa and re.match(r"(incorret|errad|fals)", ini)) or
                                  (not certa and re.match(r"(corret|certa|verdadeir)", ini))):
                erros.append(f"Q{n}{letra}: a justificativa contradiz o gabarito ({q['gabarito']})")
        if len(set(just.values())) < len(just):
            erros.append(f"Q{n}: justificativas repetidas entre alternativas")
        fontes = x.get("fontes", [])
        desc = x.get("descricoes_imagens", {})
        if n in cegas and q["gabarito"] and cegas[n] != q["gabarito"]:
            avisos.append(f"Q{n}: conferência cega deu {cegas[n]}, gabarito é {q['gabarito']} ({x.get('concordancia')})")
        saida.append({
            "chave": f"{base['prova']['slug']}-q{n:03d}",
            "numero": n, "pagina": q["pagina"], "secao": q["secao"], "enunciado": q["enunciado"],
            "imagens": [{"arquivo": i["arquivo"], "descricao": desc.get(i["arquivo"]) or i["descricao"]} for i in q["imagens"]],
            "alternativas": [{"letra": alt["letra"], "texto": alt["texto"],
                              "correta": None if q["anulada"] else alt["letra"] == q["gabarito"],
                              "justificativa": just.get(alt["letra"], "")} for alt in q["alternativas"]],
            "gabarito": q["gabarito"], "anulada": q["anulada"],
            "tema": x.get("tema"), "temas_secundarios": x.get("temas_secundarios", []),
            "habilidade": x.get("habilidade"), "ponto_chave": x.get("ponto_chave"), "ressalva": x.get("ressalva"),
            "concordancia": x.get("concordancia"), "fontes": fontes,
            "origem_justificativa": "material_de_apoio" if fontes else "conhecimento_geral",
            "status_revisao": "nao_revisada",
        })

    final = {"versao_schema": "1.0", "prova": base["prova"], "temas": lista_temas, "questoes": saida}
    try:
        from jsonschema import Draft202012Validator
    except ImportError:
        sys.exit("Falta a dependência: pip install jsonschema")
    if saida:
        for e in Draft202012Validator(ler(RAIZ / "references" / "questoes.schema.json")).iter_errors(final):
            erros.append(f"Schema em {'/'.join(map(str, e.absolute_path))}: {e.message[:160]}")

    imagens = sorted({i["arquivo"] for q in saida for i in q["imagens"]})
    for i in imagens:
        if not (pasta / i).is_file():
            erros.append(f"Falta o arquivo {i}")
        elif (pasta / i).stat().st_size > LIMITE_IMAGEM:
            erros.append(f"{i} passa de 5 MB, e o site recusa")

    # Metade ou mais de discordância quase sempre é desalinhamento, não medicina.
    comp = [n for n in cegas if n in por_num and por_num[n]["gabarito"]]
    if comp:
        ok = sum(cegas[n] == por_num[n]["gabarito"] for n in comp)
        print(f"Conferência cega: {ok}/{len(comp)} iguais ao gabarito")
        if ok < 0.6 * len(comp):
            erros.append("Concordância cega baixa demais: provável gabarito de outra prova/tipo ou texto trocado entre questões")

    for m in avisos:
        print("[aviso]", m)
    for m in erros:
        print("[erro]", m)
    print(f"{len(saida)}/{len(por_num)} questões analisadas, {len(erros)} erros")
    if erros:
        sys.exit(1)
    if a.parcial:
        return

    (pasta / "questoes.json").write_text(json.dumps(final, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    revisar = [q for q in saida if q["ressalva"] or q["concordancia"] != "concorda"]
    rel = [f"# {base['prova']['nome']}", "",
           f"{len(saida)} questões, {sum(q['anulada'] for q in saida)} anuladas. Gabarito {base['prova']['gabarito_status']}.", "",
           f"## Revisar primeiro ({len(revisar)})", ""]
    rel += [f"- **Q{q['numero']}** (gabarito {q['gabarito'] or 'anulada'}, IA: {q['concordancia']}): {q['ressalva']}" for q in revisar] or ["Nada sinalizado."]
    rel += ["", "## Por tema", "", "| Tema | Questões |", "|---|---|"]
    rel += [f"| {temas[t]} | {n} |" for t, n in Counter(q["tema"] for q in saida).most_common()]
    rel += ["", "## Avisos da extração", ""]
    rel += [f"- {'Q%s: ' % p['questao'] if p['questao'] else ''}{p['msg']}" for p in base["pendencias"] if p["nivel"] != "info"] or ["Nenhum."]
    if correcoes:
        rel += ["", "## Correções aplicadas ao texto", ""] + [
            f"- Q{c['numero']} {c['campo']}: “{c['de']}” → “{c['para']}” ({c['motivo']})" for c in correcoes]
    (pasta / "relatorio.md").write_text("\n".join(rel) + "\n", encoding="utf-8")
    pacote = pasta / f"{base['prova']['slug']}.zip"
    with zipfile.ZipFile(pacote, "w", zipfile.ZIP_DEFLATED) as z:
        for nome in ["questoes.json", *imagens]:
            z.write(pasta / nome, nome)
    print("Gravados:", pasta / "questoes.json", "e", pasta / "relatorio.md")
    print("Para importar no site:", pacote)


if __name__ == "__main__":
    main()

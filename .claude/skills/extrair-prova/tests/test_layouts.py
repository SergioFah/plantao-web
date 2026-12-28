"""Provas fictícias em layouts diferentes do ENARE. Rodar: python3 -m unittest discover -s tests

Precisa de reportlab e Pillow, só para gerar os PDFs de teste.
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

SCRIPT = Path(__file__).parent.parent / "scripts" / "extrair.py"
W, H = 595, 842


def questoes(n, n_alt=5):
    return [(f"Paciente ficticio numero {i} procura atendimento com queixa variada e sem outros sinais.",
             f"Assinale a conduta correta para o caso {i}:",
             [f"resposta {l.lower()} do caso {i}" for l in "ABCDE"[:n_alt]]) for i in range(1, n + 1)]


class Folha:
    def __init__(self, caminho, colunas=1, cabecalho="CONCURSO FICTICIO", num_pagina=False):
        self.c = canvas.Canvas(str(caminho), pagesize=(W, H))
        self.colunas, self.cab, self.num = colunas, cabecalho, num_pagina
        self.pag, self.col, self.y = 1, 0, 80
        self._topo()

    def _topo(self):
        self.c.setFont("Helvetica", 8)
        self.c.drawString(50, H - 30, self.cab)
        if self.num:
            self.c.drawCentredString(W / 2, 25, str(self.pag))

    def espaco(self, h):
        if self.y + h > 770:
            self.col += 1
            self.y = 80
            if self.col >= self.colunas:
                self.c.showPage()
                self.pag, self.col = self.pag + 1, 0
                self._topo()

    def linha(self, t, fonte="Helvetica", tam=9, passo=11, recuo=0):
        x = 50 + self.col * 262 + recuo
        self.c.setFont(fonte, tam)
        self.c.drawString(x, H - self.y, t)
        self.y += passo

    def texto(self, t, larg):
        palavras, linha = t.split(), ""
        for p in palavras:
            if len(linha) + len(p) > larg:
                self.linha(linha.strip())
                linha = ""
            linha += p + " "
        self.linha(linha.strip())


def montar_prova(caminho, qs, rotulo, alt, colunas=1, num_pagina=False, figura_em=None):
    f = Folha(caminho, colunas, num_pagina=num_pagina)
    larg = 45 if colunas == 2 else 95
    for i, (caso, comando, alts) in enumerate(qs, 1):
        f.espaco(230 if i == figura_em else 125)
        r = rotulo(i)
        if r.endswith("\n"):
            f.linha(r.strip(), "Helvetica-Bold", passo=15)
            f.texto(caso, larg)
        else:
            f.texto(r + caso, larg)
        f.y += 3
        if i == figura_em:
            im = Image.new("RGB", (200, 160), "white")
            ImageDraw.Draw(im).ellipse((20, 20, 180, 140), fill="gray")
            f.c.drawImage(ImageReader(im), 60 + f.col * 262, H - f.y - 90, 110, 88)
            f.y += 105
        f.linha(comando, passo=14)
        for l, t in zip("ABCDE", alts):
            f.linha(alt(l) + t, passo=12)
        f.y += 9
    return f


def rodar(pasta, *args):
    r = subprocess.run([sys.executable, str(SCRIPT), *map(str, args), "--saida", str(pasta / "saida")],
                       capture_output=True, text=True)
    p = pasta / "saida" / "prova.base.json"
    return r, json.loads(p.read_text()) if p.exists() else None


class Layouts(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.p = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def conferir(self, base, qs, gab):
        self.assertEqual([q["numero"] for q in base["questoes"]], list(range(1, len(qs) + 1)))
        for q, (caso, comando, alts), g in zip(base["questoes"], qs, gab):
            self.assertEqual(q["enunciado"].replace("\n", " "), f"{caso} {comando}")
            self.assertEqual([a["texto"] for a in q["alternativas"]], alts)
            self.assertEqual(q["gabarito"], None if g == "*" else g)
            self.assertEqual(q["anulada"], g == "*")

    def gabarito_tabela(self, nome, blocos):
        c = canvas.Canvas(str(self.p / nome), pagesize=(W, H))
        for titulo, g in blocos:
            c.setFont("Helvetica", 9)
            c.drawString(50, H - 50, "GABARITO DEFINITIVO")
            c.drawString(50, H - 65, titulo)
            for k in range(0, len(g), 10):
                for j, r in enumerate(g[k:k + 10]):
                    c.drawString(50 + j * 40, H - 90 - k * 3, str(k + j + 1))
                    c.drawString(50 + j * 40, H - 103 - k * 3, r)
            c.showPage()
        c.save()
        return self.p / nome

    def test_uma_coluna_questao_n_quatro_alternativas_anulada(self):
        qs, gab = questoes(17, 4), "ABCD*ABCDABCDABCD"
        montar_prova(self.p / "p.pdf", qs, lambda i: f"QUESTÃO {i:02d}\n", lambda l: f"{l}) ", num_pagina=True).c.save()
        g = self.gabarito_tabela("g.pdf", [("CARGO UNICO", gab)])
        r, base = rodar(self.p, "--prova", self.p / "p.pdf", "--gabarito", g)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.conferir(base, qs, gab)
        self.assertEqual(base["prova"]["gabarito_status"], "definitivo")

    def test_duas_colunas_numero_ponto_varias_areas(self):
        qs, gab = questoes(24), "ABCDE" * 4 + "ABCD"
        montar_prova(self.p / "p.pdf", qs, lambda i: f"{i}. ", lambda l: f"{l}. ", colunas=2, num_pagina=True).c.save()
        g = self.gabarito_tabela("g.pdf", [("CLINICA MEDICA", "E" * 24), ("PSIQUIATRIA", gab), ("PSIQUIATRIA FORENSE", "D" * 24)])
        r, base = rodar(self.p, "--prova", self.p / "p.pdf", "--gabarito", g, "--cargo", "psiquiatria")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.conferir(base, qs, gab)

    def test_gabarito_no_mesmo_pdf_em_pares(self):
        qs, gab = questoes(12), "ABCDEABCDEAB"
        f = montar_prova(self.p / "p.pdf", qs, lambda i: f"{i}) ", lambda l: f"({l.lower()}) ")
        f.c.showPage()
        f.c.setFont("Helvetica", 9)
        f.c.drawString(50, H - 60, "GABARITO")
        for k in range(0, 12, 4):
            f.c.drawString(50, H - 90 - k * 4, "   ".join(f"{k + j + 1}-{gab[k + j]}" for j in range(4)))
        f.c.save()
        n = f.pag + 1
        r, base = rodar(self.p, "--prova", self.p / "p.pdf", "--gabarito", self.p / "p.pdf",
                        "--paginas-prova", f"1-{f.pag}", "--paginas-gabarito", n)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.conferir(base, qs, gab)

    def test_figura_vai_para_a_questao_certa(self):
        qs, gab = questoes(12), "ABCDEABCDEAB"
        montar_prova(self.p / "p.pdf", qs, lambda i: f"{i}\n", lambda l: f"({l}) ", colunas=2, figura_em=7).c.save()
        g = self.gabarito_tabela("g.pdf", [("X", gab)])
        r, base = rodar(self.p, "--prova", self.p / "p.pdf", "--gabarito", g)
        self.assertEqual([q["numero"] for q in base["questoes"] if q["imagens"]], [7], r.stdout + r.stderr)
        self.assertTrue((self.p / "saida" / base["questoes"][6]["imagens"][0]["arquivo"]).exists())
        self.conferir(base, qs, gab)

    def test_asterisco_na_letra_mantem_resposta_e_avisa(self):
        qs = questoes(12, 4)
        montar_prova(self.p / "p.pdf", qs, lambda i: f"QUESTÃO {i}\n", lambda l: f"({l}) ").c.save()
        c = canvas.Canvas(str(self.p / "g.pdf"), pagesize=(W, H))
        c.setFont("Helvetica", 9)
        gab = "ABCDABCDABCD"
        for i in range(6):  # tabela "1 A 7 C", com asterisco na 2 e anulada na 9
            par = [(n, "Anulada" if n == 9 else gab[n - 1] + "*" * (n == 2)) for n in (i + 1, i + 7)]
            c.drawString(50, H - 90 - i * 14, "    ".join(f"{n}  {x}" for n, x in par))
        c.drawString(50, H - 200, "*Questão desconsiderada do cálculo dos resultados.")
        c.save()
        r, base = rodar(self.p, "--prova", self.p / "p.pdf", "--gabarito", self.p / "g.pdf")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.conferir(base, qs, gab[:8] + "*" + gab[9:])
        self.assertIn("Q2: Gabarito B marcado com asterisco: *Questão desconsiderada", r.stdout)

    def test_subscrito_fica_na_linha_e_area_livre_sai(self):
        c = canvas.Canvas(str(self.p / "p.pdf"), pagesize=(W, H))
        y = 60
        for i in range(1, 11):
            c.setFont("Helvetica", 10)
            c.drawString(50, H - y, f"QUESTÃO {i}")
            ini = "Paciente ficticio com SatO"
            c.drawString(50, H - y - 12, ini)
            x = 50 + c.stringWidth(ini, "Helvetica", 10)
            c.setFont("Helvetica", 5.8)
            c.drawString(x, H - y - 14.5, "2")
            c.setFont("Helvetica", 10)
            c.drawString(x + c.stringWidth("2", "Helvetica", 5.8), H - y - 12, " 90% em ar ambiente e sem")
            c.drawString(50, H - y - 24, "outras queixas no momento do atendimento inicial.")
            for j, l in enumerate("ABCD"):
                c.drawString(50, H - y - 36 - j * 12, f"({l}) opcao {l}")
            y += 90
            if i % 5 == 0:
                c.setFont("Helvetica-Bold", 9)
                c.drawString(50, H - y, "ÁREA LIVRE")
                c.showPage()
                y = 60
        c.save()
        g = self.gabarito_tabela("g.pdf", [("X", "ABCDABCDAB")])
        r, base = rodar(self.p, "--prova", self.p / "p.pdf", "--gabarito", g)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        for q in base["questoes"]:
            self.assertIn("SatO2 90% em ar ambiente e sem outras", q["enunciado"])
            self.assertEqual(q["alternativas"][3]["texto"], "opcao D")
        self.assertNotIn("LIVRE", r.stdout)

    def test_falhas_nao_passam_em_silencio(self):
        qs = questoes(12)
        montar_prova(self.p / "p.pdf", qs, lambda i: f"{i}\n", lambda l: f"({l}) ").c.save()
        curto = self.gabarito_tabela("g.pdf", [("X", "ABCDEABCDE")])
        r, _ = rodar(self.p, "--prova", self.p / "p.pdf", "--gabarito", curto)
        self.assertEqual(r.returncode, 1)
        self.assertIn("Q11: Sem resposta", r.stdout)
        varias = self.gabarito_tabela("g2.pdf", [("CIRURGIA", "A" * 12), ("PEDIATRIA", "B" * 12)])
        r, _ = rodar(self.p, "--prova", self.p / "p.pdf", "--gabarito", varias)
        self.assertEqual(r.returncode, 2)
        c = canvas.Canvas(str(self.p / "scan.pdf"), pagesize=(W, H))
        c.rect(50, 50, 300, 300, fill=1)
        c.save()
        r, _ = rodar(self.p, "--prova", self.p / "scan.pdf", "--gabarito", curto)
        self.assertEqual(r.returncode, 1)
        self.assertIn("camada de texto", r.stdout)


if __name__ == "__main__":
    unittest.main()

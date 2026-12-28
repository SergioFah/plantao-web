"""A montagem precisa barrar análise incompleta, fora da lista ou que contradiz o gabarito."""
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

SCRIPT = Path(__file__).parent.parent / "scripts" / "montar.py"


def base():
    alts = [{"letra": l, "texto": f"texto {l}"} for l in "ABCD"]
    q = {"secao": None, "pagina": 1, "imagens": [], "alternativas": alts}
    return {"prova": {"slug": "prova-teste", "nome": "Prova teste", "banca": None, "orgao": None, "ano": 2025,
                      "edicao": None, "data_aplicacao": None, "especialidade": "psiquiatria", "area": None,
                      "tipo_caderno": None, "gabarito_status": "definitivo", "areas_com_gabarito_identico": [], "arquivos": []},
            "pendencias": [],
            "questoes": [{**q, "numero": 1, "enunciado": "Enunciado ficticio da questao um", "gabarito": "B", "anulada": False},
                         {**q, "numero": 2, "enunciado": "Enunciado ficticio da questao dois", "gabarito": None, "anulada": True}]}


def analise(n, **k):
    return {"numero": n, "tema": "humor/depressao", "temas_secundarios": [], "habilidade": "conceito",
            "ponto_chave": "Frase suficientemente longa.", "ressalva": None, "concordancia": "concorda", "fontes": [],
            "justificativas": {l: f"Explicacao propria da alternativa {l}." for l in "ABCD"}, **k}


class Montar(unittest.TestCase):
    def rodar(self, itens, extras=None):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t)
            (p / "analise").mkdir()
            (p / "prova.base.json").write_text(json.dumps(base()))
            (p / "analise" / "lote-01.json").write_text(json.dumps(itens))
            for nome, dado in (extras or {}).items():
                (p / nome).write_text(json.dumps(dado))
            r = subprocess.run([sys.executable, str(SCRIPT), t], capture_output=True, text=True)
            f = p / "questoes.json"
            return r, json.loads(f.read_text()) if f.exists() else None

    def test_valida_e_anulada_sem_correta(self):
        r, d = self.rodar([analise(1), analise(2)])
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual([a["correta"] for a in d["questoes"][0]["alternativas"]], [False, True, False, False])
        self.assertEqual({a["correta"] for a in d["questoes"][1]["alternativas"]}, {None})
        self.assertEqual(d["questoes"][0]["chave"], "prova-teste-q001")
        # O site cadastra os temas a partir daqui.
        self.assertIn({"id": "humor/depressao", "area": "Transtornos do humor", "nome": "Depressão"}, d["temas"])

    def test_barra_analises_ruins(self):
        so_tres = {l: f"Explicacao propria da alternativa {l}." for l in "ABC"}
        contradiz = {**analise(1)["justificativas"], "B": "Incorreta, porque nao procede no caso."}
        casos = {
            "Sem análise": [analise(1)],
            "tema fora da lista": [analise(1, tema="humor/inventado"), analise(2)],
            "justificativas para": [analise(1, justificativas=so_tres), analise(2)],
            "contradiz o gabarito": [analise(1, justificativas=contradiz), analise(2)],
            "exige ressalva": [analise(1, concordancia="diverge"), analise(2)],
            "campos desconhecidos": [analise(1, gabarito="C"), analise(2)],
            "mais de um lote": [analise(1), analise(1), analise(2)],
        }
        for msg, itens in casos.items():
            with self.subTest(msg):
                r, d = self.rodar(itens)
                self.assertEqual(r.returncode, 1)
                self.assertIn(msg, r.stdout)
                self.assertIsNone(d)

    def test_correcao_precisa_casar_com_o_texto(self):
        ok = [{"numero": 1, "campo": "A", "de": "texto A", "para": "texto certo", "motivo": "igual ao impresso"}]
        r, d = self.rodar([analise(1), analise(2)], {"correcoes.json": ok})
        self.assertEqual(d["questoes"][0]["alternativas"][0]["texto"], "texto certo", r.stdout)
        r, d = self.rodar([analise(1), analise(2)], {"correcoes.json": [{**ok[0], "de": "nao existe"}]})
        self.assertIsNone(d)

    def test_zip_pronto_para_importar(self):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t)
            (p / "analise").mkdir()
            (p / "imagens").mkdir()
            b = base()
            b["questoes"][0]["imagens"] = [{"arquivo": "imagens/q001-1.png", "descricao": None}]
            (p / "prova.base.json").write_text(json.dumps(b))
            (p / "analise" / "lote-01.json").write_text(json.dumps(
                [analise(1, descricoes_imagens={"imagens/q001-1.png": "Figura de teste"}), analise(2)]))
            (p / "imagens" / "sobra.png").write_bytes(b"x")
            rodar = lambda: subprocess.run([sys.executable, str(SCRIPT), t], capture_output=True, text=True)
            r = rodar()
            self.assertEqual(r.returncode, 1)
            self.assertIn("Falta o arquivo imagens/q001-1.png", r.stdout)
            self.assertFalse((p / "prova-teste.zip").exists())
            (p / "imagens" / "q001-1.png").write_bytes(b"png")
            r = rodar()
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            with zipfile.ZipFile(p / "prova-teste.zip") as z:
                self.assertEqual(z.namelist(), ["questoes.json", "imagens/q001-1.png"])
                self.assertEqual(z.read("questoes.json"), (p / "questoes.json").read_bytes())


if __name__ == "__main__":
    unittest.main()

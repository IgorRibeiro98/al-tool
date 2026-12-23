"""Os cenários do item 3.5 da planilha de requisitos, com dados inventados."""

from __future__ import annotations

from cenario import Cenario

CONCILIADO = ("01_Conciliado", "Conciliado")
ESTORNO = ("01_Conciliado", "Conciliado_Estorno")
IMATERIAL = ("02_Encontrado c/Diferença", "Diferença Imaterial")
A_MAIOR = ("02_Encontrado c/Diferença", "Encontrado com diferença, BASE A MAIOR")
B_MAIOR = ("02_Encontrado c/Diferença", "Encontrado com diferença, BASE B MAIOR")
NAO_ENCONTRADO = ("03_Não Encontrado", "Não encontrado")
CANCELADA = ("04_Não Avaliado", "NF Cancelada")

BASE_A = [
    ["Divisão", "Nota", "Montante", "Documento", "Estorno com"],
    ["10SP", 101, 0.55, 9001, 9002],
    ["10SP", 101, -0.55, 9002, 9001],
    ["10SP", 201, 100.00, 9003, None],
    ["10SP", 202, 100.80, 9004, None],
    ["10SP", 203, 150.00, 9005, None],
    ["10SP", 204, 100.00, 9006, None],
    ["10SP", 205, 70.00, 9007, None],
]
ESPERADO_A = [ESTORNO, ESTORNO, CONCILIADO, IMATERIAL, A_MAIOR, B_MAIOR, NAO_ENCONTRADO]
BASE_B = [
    ["Divisão", "Nota Fiscal", "Valor do ICMS", "Cancelada"],
    ["10SP", 201, 100.00, "N"],
    ["10SP", 202, 100.00, "N"],
    ["10SP", 203, 100.00, "N"],
    ["10SP", 204, 150.00, "N"],
    ["10SP", 206, 30.00, "N"],
    ["10SP", 207, 40.00, "S"],
]
ESPERADO_B = [CONCILIADO, IMATERIAL, A_MAIOR, B_MAIOR, NAO_ENCONTRADO, CANCELADA]


def test_cenarios_do_item_3_5(tmp_path) -> None:  # type: ignore[no-untyped-def]
    c = Cenario(tmp_path)
    a, b = c.base("CONTABIL", BASE_A), c.base("FISCAL", BASE_B)
    job = c.conciliar(
        a, b, chaves=[(["divis_o", "nota"], ["divis_o", "nota_fiscal"])],
        valor=("montante", "valor_do_icms"), limite=1.0,
        estorno={"coluna_a": "estorno_com", "coluna_b": "documento", "coluna_soma": "montante"},
        cancelamento={"coluna_indicador": "cancelada", "valor_cancelado": "S"},
    )
    assert c.situacao(job) == {"A": ESPERADO_A, "B": ESPERADO_B}

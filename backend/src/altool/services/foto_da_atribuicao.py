"""A fotografia de uma atribuição: as bases e os títulos das colunas copiadas, como eram.

    {"quando": "2026-12-24 12:00:00", "origem": base | None, "destino": base | None,
     "titulos": {coluna: título na planilha de origem}, "leituras": {"origem": 2, "destino": 1},
     "monetarias": [as copiadas que são dinheiro numa das bases], "chaves": {id do par: nome},
     "criadas": [as copiadas que a base de destino não tinha e ganhou, se já rodou]}

`monetarias` e `chaves` faltam nas mais antigas, e `chaves` também na que não rodou: vale o de hoje.
Sem `criadas`, não se sabe.

A que ainda não rodou e copia uma coluna sem título tem também `planilha`, [[nome, título]] da base de
origem ao criar: com ela se sabe, ao rodar, se a coluna ainda é a mesma.

`leituras` é `bases.leituras`, que só `BasesService._ler` muda, junto com a tabela e as colunas:
outro número é outra leitura. A tirada depois da rodada (`tirar_depois`) não o tem, e compara a hora.

`quando` é a hora da rodada. Nulo, se não se sabe: vai no lugar `entre`, [a criação, a última
mudança].

É tirada ao criar e de novo ao rodar, com a trava dos dados, das tabelas que foram usadas. Relida, a
base pode dar o mesmo nome interno a outra coluna: sem a fotografia, o título seria o da outra.
"""

from __future__ import annotations

import json
from typing import Any, Iterable, Mapping

from ..domain.periodo import normalizar_periodo
from ..metadata.store import MetadataStore
from .titulos import titulos

LADOS = ("origem", "destino")


def tirar(store: MetadataStore, run: Mapping[str, Any]) -> dict[str, Any]:
    """Das bases como estão agora."""
    agora = store.query_one("SELECT datetime('now') t")
    leituras = _leituras(store, {run[f"base_{lado}_id"] for lado in LADOS})
    return {"quando": agora["t"], **_lados(store, run),  # type: ignore[index]
            "titulos": _titulos(store, run), "monetarias": _monetarias(store, run),
            "chaves": _nomes_das_chaves(store, run),
            "leituras": {lado: leituras[run[f"base_{lado}_id"]]["leituras"] for lado in LADOS
                         if run[f"base_{lado}_id"] in leituras}}


def tirar_depois(store: MetadataStore, run: Mapping[str, Any]) -> dict[str, Any]:
    """Para a que é de antes de haver fotografia: só o que ainda é certo."""
    foto = {**tirar(store, run), "quando": _hora_da_rodada(store, run)}
    del foto["leituras"], foto["chaves"]  # são as de hoje, e não as da rodada
    if foto["quando"] is None:
        foto["entre"] = [run["created_at"], run["updated_at"]]
    # Sem saber a hora, título e contagem só valem se a base não foi lida desde a criação.
    if run["status"] == "DONE" and relida(store, run["base_origem_id"], run["created_at"]):
        foto["titulos"], foto["monetarias"] = {}, []
        if foto["origem"]:
            foto["origem"]["linhas"] = None
    return foto


def _hora_da_rodada(store: MetadataStore, run: Mapping[str, Any]) -> str | None:
    """Os avisos são gravados quando ela termina.

    Sem eles, vale `updated_at`, que só a exportação muda depois.
    """
    aviso = store.query_one(
        "SELECT min(created_at) t FROM avisos WHERE escopo='atribuicao' AND escopo_id=?",
        (run["id"],))
    if aviso and aviso["t"]:
        return str(aviso["t"])
    exportada = run["export_status"] or store.query_one(
        "SELECT 1 FROM atribuicao_export_jobs WHERE atribuicao_run_id=?", (run["id"],))
    return None if exportada else run["updated_at"]


def _lida_depois(
    leitura: Mapping[str, Any] | None, foto: Mapping[str, Any], lado: str
) -> bool | None:
    """Se a última leitura da base foi depois da rodada. None se não se sabe qual veio antes.

    A hora é em segundos: a leitura do mesmo segundo pode ter sido antes ou depois.
    """
    if leitura is None:  # a base foi excluída
        return False
    if lado in foto.get("leituras", {}):
        return bool(leitura["leituras"] != foto["leituras"][lado])
    hora, falhou = leitura["quando"] or "", leitura["falhou"] or ""
    antes, depois = foto.get("entre") or (foto["quando"], foto["quando"])
    if hora > depois:
        return True
    # A que falhou pode ter trocado a tabela antes.
    return None if max(hora, falhou) >= antes else False


def relida(store: MetadataStore, base_id: object, desde: str) -> bool:
    """Se a base pode ter sido lida de novo depois de `desde`: linhas e colunas podem ser outras.

    Uma leitura em andamento ou que falhou também conta: a tabela pode já ter sido trocada.
    """
    return store.query_one(
        "SELECT 1 FROM ingest_jobs WHERE base_id=? AND status <> 'PENDING' AND updated_at >= ?",
        (base_id, desde)) is not None


def da_rodada(store: MetadataStore, run: Mapping[str, Any]) -> dict[str, Any]:
    """A guardada ou, se é de antes de haver fotografia, o que ainda é certo."""
    guardada = run["fotografia"]
    return json.loads(guardada) if guardada else tirar_depois(store, run)


def nomes_das_chaves(store: MetadataStore, run: Mapping[str, Any]) -> dict[int, str]:
    """{id do par: nome}. Os da rodada, se já rodou: a chave pode mudar de nome ou ser excluída."""
    foto = json.loads(run["fotografia"] or "{}").get("chaves", {}) if run["status"] == "DONE" else {}
    return {int(i): n for i, n in {**_nomes_das_chaves(store, run), **foto}.items()}


def monetarias(store: MetadataStore, run: Mapping[str, Any]) -> list[str]:
    """As copiadas que são dinheiro, na ordem em que foram escolhidas."""
    foto = da_rodada(store, run)
    return list(foto["monetarias"] if "monetarias" in foto else _monetarias(store, run))


def descrever(store: MetadataStore, runs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Cada atribuição com `base_origem`, `base_destino` e `colunas`, sem consultar o DuckDB.

    `linhas` são as da rodada ou, antes dela, as de hoje; None se não se sabe. A base excluída vem
    da fotografia, com `excluida`; None só se nem ela diz qual era. `relida`: tem outros dados desde a
    rodada, e o que foi gravado nela se perdeu; None se não se sabe.
    """
    ids = {run[f"base_{lado}_id"] for run in runs for lado in LADOS}
    hoje, leituras = _bases(store, ids), _leituras(store, ids)
    return [_descrever(store, run, hoje, leituras) for run in runs]


def _descrever(
    store: MetadataStore, run: dict[str, Any], hoje: dict[int, dict[str, Any]],
    leituras: dict[int, dict[str, Any]],
) -> dict[str, Any]:
    foto = da_rodada(store, run)
    del run["fotografia"]
    rodou = run["status"] == "DONE"
    for lado in LADOS:
        base_id = run[f"base_{lado}_id"]
        base = hoje.get(base_id) or foto[lado]
        if base:
            linhas = base["linhas"]
            if rodou:
                da_foto = (foto[lado] or {}).get("linhas")
                linhas = run["total_destino"] if lado == "destino" else da_foto
            base = {**base, "linhas": linhas, "excluida": base_id not in hoje,
                    "relida": rodou and _lida_depois(leituras.get(base_id), foto, lado)}
        run[f"base_{lado}"] = base
    # A que não rodou vai copiar o que tiver esse nome na hora.
    nomes = foto["titulos"] if rodou else {**foto["titulos"], **_titulos(store, run)}
    run["colunas"] = [{"nome": c, "titulo": nomes.get(c, c)} for c in _escolhidas(run)]
    run["colunas_criadas"] = foto.get("criadas") if rodou else None
    return run


def _escolhidas(run: Mapping[str, Any]) -> list[str]:
    return list(json.loads(run["selected_columns_json"] or "[]"))


def _lados(store: MetadataStore, run: Mapping[str, Any]) -> dict[str, dict[str, Any] | None]:
    bases = _bases(store, {run[f"base_{lado}_id"] for lado in LADOS})
    return {lado: bases.get(run[f"base_{lado}_id"]) for lado in LADOS}


def _bases(store: MetadataStore, ids: Iterable[object]) -> dict[int, dict[str, Any]]:
    unicos = tuple(ids)
    return {r["id"]: {"id": r["id"], "nome": str(r["nome"] or f"Base {r['id']}"), "tipo": r["tipo"],
                      "periodo": r["periodo"] or None, "linhas": r["linhas"],
                      "periodoChave": normalizar_periodo(r["periodo"])}
            for r in store.query_all(
                "SELECT id, nome, tipo, periodo, linhas FROM bases "
                f"WHERE id IN ({', '.join('?' * len(unicos))})", unicos)}


def _leituras(store: MetadataStore, ids: Iterable[object]) -> dict[int, dict[str, Any]]:
    """Quantas foram, a hora da última que terminou (`quando`) e a da última que falhou (`falhou`)."""
    unicos = tuple(ids)
    return {r["id"]: dict(r) for r in store.query_all(
        "SELECT id, leituras, (SELECT max(updated_at) FROM ingest_jobs "
        "WHERE base_id=bases.id AND status='DONE') quando, (SELECT max(updated_at) FROM ingest_jobs "
        "WHERE base_id=bases.id AND status='FAILED') falhou FROM bases "
        f"WHERE id IN ({', '.join('?' * len(unicos))})", unicos)}


def _titulos(store: MetadataStore, run: Mapping[str, Any]) -> dict[str, str]:
    """Os das colunas escolhidas, menos a que a planilha não intitula ou que a base não tem."""
    escolhidas = set(_escolhidas(run))
    return {coluna: titulo for coluna, titulo in titulos(store, run["base_origem_id"]).items()
            if coluna in escolhidas}


def _monetarias(store: MetadataStore, run: Mapping[str, Any]) -> list[str]:
    dinheiro = {r["sqlite_name"] for r in store.query_all(
        "SELECT sqlite_name FROM base_columns WHERE base_id IN (?, ?) AND is_monetary = 1",
        (run["base_origem_id"], run["base_destino_id"]))}
    return [c for c in _escolhidas(run) if c in dinheiro]


def _nomes_das_chaves(store: MetadataStore, run: Mapping[str, Any]) -> dict[str, str]:
    return {str(r["id"]): r["nome"] for r in store.query_all(
        "SELECT p.id, p.nome FROM keys_pairs p JOIN atribuicao_run_keys k ON k.keys_pair_id = p.id "
        "WHERE k.atribuicao_run_id = ?", (run["id"],))}

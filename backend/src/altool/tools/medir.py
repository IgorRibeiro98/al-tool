"""Mede importar, conciliar e exportar nos arquivos reais: tempo e pico de memória.

    python -m altool.tools.medir storage/ref [importar] [caso]

`importar` lê as planilhas soltas da pasta; `caso`, o caso do contador (`contador/<caso>`), do
arquivo ao ZIP. Sem escolha, os dois. Cada medição roda num processo novo: o pico é só dela.
"""

from __future__ import annotations

import multiprocessing as mp
import os
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Callable

from ..engine.db import connect
from ..engine.ingest import IngestSpec, ingest
from .gabarito import _Caso

# Onde o cabeçalho está em cada relatório, pelo começo do nome do arquivo.
_CABECALHOS = {"Livro": IngestSpec(header_row=5), "Razão": IngestSpec(header_row=6, start_col=2)}


def _pico_mb() -> float:
    try:
        import resource
    except ImportError:  # Windows
        return 0.0
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024


def _no_filho(fila: Any, tarefa: Callable[..., int], args: tuple[Any, ...]) -> None:
    inicio = time.perf_counter()
    linhas = tarefa(*args)
    fila.put((linhas, time.perf_counter() - inicio, _pico_mb()))


def _medir(nome: str, tarefa: Callable[..., int], *args: Any) -> None:
    ctx = mp.get_context("spawn")
    fila = ctx.Queue()
    p = ctx.Process(target=_no_filho, args=(fila, tarefa, args))
    p.start()
    p.join()
    if p.exitcode:
        raise SystemExit(f"{nome}: falhou")
    linhas, segundos, pico = fila.get()
    print(f"{nome:<28}{linhas:>10} linhas {segundos:>7.1f} s {pico:>7.0f} MB", flush=True)


def _importar(arquivo: str, spec: IngestSpec) -> int:
    with tempfile.TemporaryDirectory(prefix="altool_medir_") as tmp:
        con = connect(str(Path(tmp) / "m.duckdb"))
        try:
            return ingest(con, arquivo, "t", spec).linhas
        finally:
            con.close()


def _caso(pasta: str) -> int:
    """Importa, concilia e exporta o caso, imprimindo o tempo de cada etapa."""
    with tempfile.TemporaryDirectory(prefix="altool_medir_") as tmp:
        os.environ["EXPORT_DIR"] = tmp
        caso = _Caso(Path(pasta), Path(tmp))
        t = time.perf_counter()

        def etapa(nome: str) -> None:
            nonlocal t
            agora = time.perf_counter()
            print(f"  {nome:<26}{agora - t:>25.1f} s {_pico_mb():>7.0f} MB", flush=True)
            t = agora

        # `conciliar` importa as duas bases; o tempo da etapa sai do processador do job.
        processar = caso.concil.process

        def process(job: Any) -> None:
            etapa("importar as duas bases")
            processar(job)
            etapa("conciliar")

        caso.concil.process = process  # type: ignore[method-assign]
        linhas = len(caso.conciliar())
        t = time.perf_counter()
        for planilhas in (["comparativo"], ["base_a", "base_b", "comparativo"]):
            caso.concil.exportar(1, planilhas)
            caso._rodar("export_jobs", caso.concil.process_export)
            etapa(f"exportar {len(planilhas)} planilha(s)")
        caso.data.close()
        return linhas


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 2
    pasta, quais = Path(argv[0]), argv[1:] or ["importar", "caso"]
    if "importar" in quais:
        for arquivo in sorted(pasta.glob("*.xlsx")):
            spec = next((s for k, s in _CABECALHOS.items() if arquivo.name.startswith(k)), None)
            if spec:
                _medir(f"importar {arquivo.name[:18]}", _importar, str(arquivo), spec)
    if "caso" in quais:
        for toml in sorted(pasta.glob("contador/*/caso.toml")):
            _medir(f"caso {toml.parent.name}", _caso, str(toml.parent))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

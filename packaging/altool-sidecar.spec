# PyInstaller spec cross-platform do sidecar AL-Tool.
# Embarca a extensão `excel` do DuckDB (offline) e coleta duckdb/polars/pyarrow/calamine.
# Uso:  pyinstaller packaging/altool-sidecar.spec   (roda no próprio SO; sem cross-compile)
import glob
import os

import duckdb
from PyInstaller.utils.hooks import collect_all, collect_submodules

here = os.path.abspath(SPECPATH)  # noqa: F821 (injetado pelo PyInstaller)
backend_src = os.path.join(here, os.pardir, "backend", "src")

# Garante o cache da extensão excel e localiza o arquivo (path varia por SO).
_con = duckdb.connect()
_con.execute("INSTALL excel")
_con.execute("LOAD excel")
_con.close()
_matches = glob.glob(
    os.path.join(os.path.expanduser("~/.duckdb/extensions"), "**", "excel.duckdb_extension"),
    recursive=True,
)
if not _matches:
    raise SystemExit("excel.duckdb_extension não encontrado após INSTALL/LOAD")
excel_ext = _matches[0]

datas = [(excel_ext, "duckdb_ext")]
binaries = []
hiddenimports = collect_submodules("python_calamine") + collect_submodules("altool")
for pkg in ("duckdb", "polars", "pyarrow"):
    d, b, h = collect_all(pkg)
    datas += d
    binaries += b
    hiddenimports += h

a = Analysis(  # noqa: F821
    [os.path.join(here, "sidecar_entry.py")],
    pathex=[backend_src],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=["tkinter", "matplotlib", "pytest"],
    noarchive=False,
)
pyz = PYZ(a.pure)  # noqa: F821
exe = EXE(  # noqa: F821
    pyz, a.scripts, [], exclude_binaries=True, name="altool-sidecar",
    console=True, disable_windowed_traceback=False,
)
coll = COLLECT(  # noqa: F821
    exe, a.binaries, a.datas, strip=False, upx=False, name="altool-sidecar",
)

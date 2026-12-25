import pytest


@pytest.fixture(autouse=True)
def _exportacoes_do_teste(tmp_path, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """Excluir uma conciliação apaga a pasta dela: nenhum teste usa a pasta padrão do app."""
    monkeypatch.setenv("EXPORT_DIR", str(tmp_path / "exports"))

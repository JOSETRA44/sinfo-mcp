"""Contrato del sidecar con el servidor TypeScript.

Solo biblioteca estandar (unittest): el paquete base no tiene dependencias y
sus pruebas tampoco deben exigirlas. La prueba de decodificacion real se salta
sola si no estan instalados los paquetes del extra `decode`.

Ejecutar desde la raiz del repositorio:

    python -m unittest discover -s sidecar/tests -v
"""

from __future__ import annotations

import importlib.util
import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SIDECAR = Path(__file__).resolve().parents[1]
SRC = SIDECAR / "src"


def run_cli(*args: str) -> tuple[int, dict]:
    """Lanza el CLI como lo hace el servidor: un proceso, una linea de JSON."""
    completed = subprocess.run(
        [sys.executable, "-m", "sinfo_mir.cli", *args],
        capture_output=True,
        text=True,
        timeout=120,
        env={"PYTHONPATH": str(SRC), "PATH": ""},
        check=False,
    )
    lines = [line for line in completed.stdout.splitlines() if line.strip()]
    if len(lines) != 1:
        raise AssertionError(
            f"El CLI debe escribir UNA linea de JSON en stdout; escribio {len(lines)}.\n"
            f"stdout={completed.stdout!r}\nstderr={completed.stderr!r}"
        )
    return completed.returncode, json.loads(lines[0])


def declared_extras() -> set[str]:
    """Extras de pyproject.toml. tomllib existe desde Python 3.11."""
    try:
        import tomllib
    except ModuleNotFoundError:  # Python 3.10
        raise unittest.SkipTest("tomllib necesita Python 3.11 o superior")
    with open(SIDECAR / "pyproject.toml", "rb") as handle:
        project = tomllib.load(handle)["project"]
    return set(project.get("optional-dependencies", {}))


def has(*modules: str) -> bool:
    return all(importlib.util.find_spec(module) is not None for module in modules)


class DescribeTest(unittest.TestCase):
    def test_describe_responde_siempre_con_todas_las_etapas(self) -> None:
        code, payload = run_cli("describe")
        self.assertEqual(code, 0)
        self.assertTrue(payload["ok"])
        names = [entry["name"] for entry in payload["result"]["capabilities"]]
        # El lado TypeScript pregunta por estos nombres exactos.
        self.assertEqual(names, ["decode", "beats", "separate", "notes", "fetch"])

    def test_cada_pista_de_instalacion_nombra_un_extra_que_existe(self) -> None:
        """La pista es lo que el agente le repite a la persona: tiene que funcionar."""
        extras = declared_extras()
        _, payload = run_cli("describe")
        for entry in payload["result"]["capabilities"]:
            if entry["available"]:
                continue
            with self.subTest(etapa=entry["name"]):
                install = entry["install"]
                self.assertRegex(install, r"sinfo-mir\[([a-z,]+)\]")
                # Desde el repositorio: el nombre suelto se buscaria en PyPI.
                self.assertIn("@ git+https://github.com/JOSETRA44/sinfo-mcp", install)
                named = install.split("[", 1)[1].split("]", 1)[0].split(",")
                self.assertTrue(set(named) <= extras, f"{install} no coincide con {extras}")

    def test_la_etapa_decode_instala_pyav(self) -> None:
        """decode.py usa `av` como respaldo; el extra tiene que traerlo."""
        try:
            import tomllib
        except ModuleNotFoundError:
            self.skipTest("tomllib necesita Python 3.11 o superior")
        with open(SIDECAR / "pyproject.toml", "rb") as handle:
            extras = tomllib.load(handle)["project"]["optional-dependencies"]
        self.assertTrue(any(dep.startswith("av") for dep in extras["decode"]))


class ErrorContractTest(unittest.TestCase):
    def test_una_etapa_sin_instalar_falla_con_codigo_estable(self) -> None:
        if has("basic_pitch", "soundfile"):
            self.skipTest("la etapa notes esta instalada en este entorno")
        code, payload = run_cli("notes", "--input", "no-existe.wav", "--out", "x.json")
        self.assertEqual(code, 2)
        self.assertFalse(payload["ok"])
        self.assertEqual(payload["error"]["code"], "CAPABILITY_MISSING")
        self.assertIn("install", payload["error"])


@unittest.skipUnless(has("av", "soundfile", "numpy"), "requiere el extra decode")
class DecodeTest(unittest.TestCase):
    """Ida y vuelta real: un La 440 codificado en AAC (.m4a) vuelve como WAV."""

    def test_decodifica_m4a_conservando_duracion_y_altura(self) -> None:
        import av
        import numpy as np
        import soundfile as sf

        rate = 44100
        seconds = 1.0
        tone = (0.5 * np.sin(2 * math.pi * 440 * np.arange(int(rate * seconds)) / rate)).astype(
            np.float32
        )

        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "la.m4a"
            target = Path(directory) / "la.wav"

            # libsndfile no lee m4a: obliga a pasar por el respaldo de PyAV.
            with av.open(str(source), mode="w") as container:
                stream = container.add_stream("aac", rate=rate)
                stream.layout = "mono"
                frame = av.AudioFrame.from_ndarray(tone.reshape(1, -1), format="flt", layout="mono")
                frame.sample_rate = rate
                for packet in stream.encode(frame):
                    container.mux(packet)
                for packet in stream.encode(None):
                    container.mux(packet)

            code, payload = run_cli("decode", "--input", str(source), "--out", str(target))
            self.assertEqual(code, 0, payload)
            self.assertTrue(payload["ok"])
            self.assertEqual(payload["result"]["backend"], "av")

            data, decoded_rate = sf.read(str(target))
            self.assertEqual(decoded_rate, rate)
            # AAC anade relleno de codificador al principio y al final.
            self.assertAlmostEqual(len(data) / decoded_rate, seconds, delta=0.1)

            spectrum = np.abs(np.fft.rfft(data))
            peak = np.fft.rfftfreq(len(data), 1 / decoded_rate)[int(np.argmax(spectrum))]
            self.assertAlmostEqual(peak, 440, delta=5)


if __name__ == "__main__":
    unittest.main()

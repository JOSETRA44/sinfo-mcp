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
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SIDECAR = Path(__file__).resolve().parents[1]
SRC = SIDECAR / "src"


def run_cli(
    *args: str, before: Path | None = None, env: dict[str, str] | None = None
) -> tuple[int, dict]:
    """Lanza el CLI como lo hace el servidor: un proceso, una linea de JSON.

    `before` antepone una carpeta al PYTHONPATH: es como se simula un entorno
    con paquetes rotos sin instalar nada de verdad. `env` anade variables.

    La salida se lee como UTF-8, igual que la lee el lado TypeScript, y no con
    la codificacion del sistema (en Windows, cp1252).
    """
    path = str(SRC) if before is None else f"{before}{os.pathsep}{SRC}"
    child_env = {"PYTHONPATH": path, "PATH": ""}
    # En Windows, Python no arranca sin SYSTEMROOT (lo necesita para inicializar
    # el generador aleatorio); vaciar el entorno no puede quitarselo.
    if "SYSTEMROOT" in os.environ:
        child_env["SYSTEMROOT"] = os.environ["SYSTEMROOT"]
    child_env.update(env or {})
    completed = subprocess.run(
        [sys.executable, "-m", "sinfo_mir.cli", *args],
        capture_output=True,
        encoding="utf-8",
        # Bytes que no sean UTF-8 se ven como U+FFFD y fallan la comparacion,
        # en vez de reventar dentro de subprocess.
        errors="replace",
        timeout=120,
        env=child_env,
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


def fake_environment(root: Path, modules: dict[str, str], versions: dict[str, str]) -> Path:
    """Paquetes de mentira: modulos con el codigo dado y metadatos con la version.

    Basta para engañar a `find_spec` y a `importlib.metadata`, que es justo lo
    que mira la comprobacion barata, y para que importar haga lo que diga el
    codigo (por ejemplo, reventar como revienta TensorFlow con numpy 2).
    """
    for dotted, code in modules.items():
        parts = dotted.split(".")
        package = root.joinpath(*parts)
        package.mkdir(parents=True, exist_ok=True)
        (package / "__init__.py").write_text(code, encoding="utf-8")
    for distribution, version in versions.items():
        info = root / f"{distribution.replace('-', '_')}-{version}.dist-info"
        info.mkdir(parents=True, exist_ok=True)
        (info / "METADATA").write_text(
            f"Metadata-Version: 2.1\nName: {distribution}\nVersion: {version}\n", encoding="utf-8"
        )
    return root


def capability(payload: dict, name: str) -> dict:
    return next(entry for entry in payload["result"]["capabilities"] if entry["name"] == name)


def optional_dependencies() -> dict[str, list[str]]:
    try:
        import tomllib
    except ModuleNotFoundError:  # Python 3.10
        raise unittest.SkipTest("tomllib necesita Python 3.11 o superior")
    with open(SIDECAR / "pyproject.toml", "rb") as handle:
        return tomllib.load(handle)["project"]["optional-dependencies"]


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


class HonestInstallTest(unittest.TestCase):
    """El extra notes debe declarar lo que de verdad necesita (medido el 2026-12-11)."""

    def test_notes_impide_numpy_2(self) -> None:
        # TensorFlow 2.14 y tflite-runtime 2.14 piden numpy sin techo; sin este
        # limite el resolvedor elige numpy 2 y basic-pitch revienta al importar.
        notes = optional_dependencies()["notes"]
        numpy = [dep for dep in notes if dep.replace(" ", "").startswith("numpy")]
        self.assertTrue(numpy, f"notes no declara numpy: {notes}")
        self.assertTrue(any("<2" in dep.replace(" ", "") for dep in numpy), numpy)

    def test_notes_conserva_setuptools_con_pkg_resources(self) -> None:
        notes = optional_dependencies()["notes"]
        self.assertTrue(any(dep.startswith("setuptools") and "<81" in dep for dep in notes))


class StaticCheckTest(unittest.TestCase):
    """Las comprobaciones baratas, como funciones puras."""

    @classmethod
    def setUpClass(cls) -> None:
        sys.path.insert(0, str(SRC))
        from sinfo_mir import capabilities

        cls.capabilities = capabilities

    @classmethod
    def tearDownClass(cls) -> None:
        sys.path.remove(str(SRC))

    def test_numpy_2_con_tensorflow_viejo_es_conflicto(self) -> None:
        conflict = self.capabilities.numpy_conflict("2.4.6", "2.14.0", None)
        self.assertIsNotNone(conflict)
        self.assertIn("numpy<2", conflict)

    def test_numpy_2_con_tflite_es_conflicto(self) -> None:
        self.assertIsNotNone(self.capabilities.numpy_conflict("2.2.6", None, "2.14.0"))

    def test_numpy_1_o_tensorflow_moderno_no_lo_son(self) -> None:
        self.assertIsNone(self.capabilities.numpy_conflict("1.26.4", "2.14.0", None))
        self.assertIsNone(self.capabilities.numpy_conflict("2.1.0", "2.16.1", None))
        self.assertIsNone(self.capabilities.numpy_conflict("2.1.0", None, None))

    def test_notes_fuera_de_su_rango_de_python(self) -> None:
        notes = self.capabilities.stage("notes")
        self.assertIsNone(self.capabilities.python_problem(notes, (3, 11)))
        self.assertIsNone(self.capabilities.python_problem(notes, (3, 10)))
        problem = self.capabilities.python_problem(notes, (3, 12))
        self.assertIsNotNone(problem)
        self.assertIn("3.12", problem)
        self.assertIn("TensorFlow", problem)

    def test_las_demas_etapas_no_limitan_python(self) -> None:
        for name in ("decode", "beats", "separate", "fetch"):
            with self.subTest(etapa=name):
                stage = self.capabilities.stage(name)
                self.assertIsNone(self.capabilities.python_problem(stage, (3, 13)))


class HonestDescribeTest(unittest.TestCase):
    """describe no puede decir "disponible" de algo que revienta al usarlo."""

    def test_numpy_2_bajo_tensorflow_2_14_no_es_disponible(self) -> None:
        # El entorno exacto de la prueba del 2026-12-11, simulado: todos los
        # modulos estan, pero numpy 2 rompe TensorFlow 2.14 al importarlo.
        with tempfile.TemporaryDirectory() as directory:
            root = fake_environment(
                Path(directory),
                modules={
                    "basic_pitch": "",
                    "soundfile": "",
                    "tensorflow": "",
                    "pkg_resources": "",
                    "numpy": "",
                },
                versions={"numpy": "2.4.6", "tensorflow": "2.14.0", "basic-pitch": "0.4.0"},
            )
            code, payload = run_cli("describe", before=root)
        self.assertEqual(code, 0)
        notes = capability(payload, "notes")
        self.assertFalse(notes["available"], notes)
        self.assertIn("numpy 2.4.6", notes["reason"])
        self.assertEqual(notes["check"], "static")

    def test_basic_pitch_sin_motor_de_inferencia_no_es_disponible(self) -> None:
        # Un paquete de mentira puede tapar uno real, pero no simular que falta.
        if any(has(m) for m in ("tensorflow", "tflite_runtime", "onnxruntime", "coremltools")):
            self.skipTest("hay un motor de inferencia real instalado en este entorno")
        with tempfile.TemporaryDirectory() as directory:
            root = fake_environment(
                Path(directory),
                modules={"basic_pitch": "", "soundfile": "", "pkg_resources": ""},
                versions={},
            )
            _, payload = run_cli("describe", before=root)
        notes = capability(payload, "notes")
        self.assertFalse(notes["available"])
        self.assertIn("motor de inferencia", notes["reason"])

    def test_verify_importa_de_verdad_y_explica_el_fallo(self) -> None:
        # decode no tiene comprobaciones especiales: la barata lo da por bueno
        # y solo importarlo descubre que esta roto.
        broken = "raise OSError('libsndfile simulada no encontrada')\n"
        with tempfile.TemporaryDirectory() as directory:
            root = fake_environment(
                Path(directory), modules={"soundfile": broken, "numpy": ""}, versions={}
            )
            _, static = run_cli("describe", before=root)
            code, verified = run_cli("describe", "--verify", before=root)

        self.assertTrue(capability(static, "decode")["available"])
        self.assertEqual(capability(static, "decode")["check"], "static")

        self.assertEqual(code, 0)
        self.assertEqual(verified["result"]["check"], "import")
        decode = capability(verified, "decode")
        self.assertFalse(decode["available"], decode)
        self.assertEqual(decode["check"], "import")
        self.assertIn("libsndfile simulada no encontrada", decode["reason"])
        self.assertIn("install", decode)

    def test_una_etapa_que_revienta_al_cargar_da_capability_broken(self) -> None:
        broken = "raise OSError('libsndfile simulada no encontrada')\n"
        with tempfile.TemporaryDirectory() as directory:
            root = fake_environment(
                Path(directory), modules={"soundfile": broken, "numpy": ""}, versions={}
            )
            source = Path(directory) / "a.wav"
            source.write_bytes(b"RIFF")
            code, payload = run_cli(
                "decode", "--input", str(source), "--out", str(Path(directory) / "b.wav"), before=root
            )
        self.assertEqual(code, 2)
        self.assertEqual(payload["error"]["code"], "CAPABILITY_BROKEN")
        self.assertIn("libsndfile simulada no encontrada", payload["error"]["message"])
        self.assertIn("install", payload["error"])


class ErrorContractTest(unittest.TestCase):
    def test_una_etapa_sin_instalar_falla_con_codigo_estable(self) -> None:
        if has("basic_pitch", "soundfile"):
            self.skipTest("la etapa notes esta instalada en este entorno")
        code, payload = run_cli("notes", "--input", "no-existe.wav", "--out", "x.json")
        self.assertEqual(code, 2)
        self.assertFalse(payload["ok"])
        self.assertEqual(payload["error"]["code"], "CAPABILITY_MISSING")
        self.assertIn("install", payload["error"])

    def test_el_json_sale_en_utf8_aunque_la_consola_no_lo_sea(self) -> None:
        # Lo que pasa en Windows: stdout por tuberia usa la pagina de codigos
        # del sistema. PYTHONIOENCODING=cp1252 lo reproduce en cualquier
        # plataforma. Antes, "José" llegaba corrompido al lado TypeScript y
        # "曲" (fuera de cp1252) tumbaba el proceso sin escribir el JSON.
        with tempfile.TemporaryDirectory() as directory:
            root = fake_environment(
                Path(directory) / "env",
                modules={"soundfile": "", "numpy": "", "av": ""},
                versions={},
            )
            missing = str(Path(directory) / "José" / "曲.wav")
            code, payload = run_cli(
                "decode", "--input", missing, "--out", str(Path(directory) / "b.wav"),
                before=root,
                env={"PYTHONIOENCODING": "cp1252"},
            )
        self.assertEqual(code, 2)
        self.assertEqual(payload["error"]["code"], "INPUT_NOT_FOUND")
        self.assertEqual(payload["error"]["path"], missing)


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

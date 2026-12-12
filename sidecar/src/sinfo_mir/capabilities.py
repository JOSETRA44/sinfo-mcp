"""Que sabe hacer esta instalacion, y que le falta para lo demas.

Dos niveles de comprobacion, y cada respuesta dice cual se hizo (`check`):

- `static` (por defecto, instantaneo). Mira si los modulos existen con
  `find_spec`, que no ejecuta nada, y lee VERSIONES instaladas con
  `importlib.metadata`, que tampoco. Con eso detecta las roturas conocidas sin
  importar nada: Python fuera del rango de un modelo, numpy 2 bajo un
  TensorFlow compilado contra numpy 1, `pkg_resources` ausente o basic-pitch
  sin motor de inferencia. Lo que no detecta es una rotura que nadie ha visto
  aun: por eso dice `static` y no presume de mas.
- `import` (con `--verify`, lento). Importa de verdad los modulos de cada etapa,
  cada una en su propio proceso: importar basic-pitch cuesta ~13 s en frio
  (TensorFlow) y un fallo binario puede tumbar el interprete entero, asi que
  aislarlo es lo que permite que `describe` siga respondiendo.

La regla que no cambia: `describe` responde SIEMPRE, sobre todo cuando algo va
mal. Es la unica forma de que quien lo llama pueda explicar al usuario que
instalar.
"""

from __future__ import annotations

import importlib.metadata
import importlib.util
import platform
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass, replace
from typing import Any, Callable

VERSION = "0.1.0"

# De donde se instala el sidecar: ESTE repositorio. El paquete no esta en PyPI,
# y con el nombre suelto `uv` lo buscaria alli, donde cualquiera podria
# registrarlo. Mantener igual que SIDECAR_SOURCE en packages/mir/src/sidecar/install.ts.
SOURCE = "git+https://github.com/JOSETRA44/sinfo-mcp#subdirectory=sidecar"


# Tope de una verificacion por importacion. basic-pitch tarda ~13 s en frio en
# una maquina modesta; torch, otro tanto. Un minuto y medio es holgado.
VERIFY_TIMEOUT = 90


@dataclass(frozen=True)
class Capability:
    """Una etapa del analisis y su estado."""

    name: str
    available: bool
    backend: str | None = None
    reason: str | None = None
    install: str | None = None
    # "static" o "import": cuanto se ha comprobado antes de decir `available`.
    check: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {key: value for key, value in asdict(self).items() if value is not None}


@dataclass(frozen=True)
class Stage:
    """Lo que hace falta para una etapa y como se comprueba."""

    name: str
    extra: str
    # Modulos que deben existir, con el nombre de la distribucion que los trae.
    modules: dict[str, str]
    # Lo que se importa con --verify: lo mismo que importa la etapa al usarse.
    probe: tuple[str, ...]
    # Comprobaciones baratas de roturas conocidas: devuelven el motivo o None.
    problems: tuple[Callable[[], str | None], ...] = ()
    # Versiones de Python (minima, maxima) con que la etapa se puede instalar.
    python: tuple[tuple[int, int], tuple[int, int]] | None = None
    # Por que ese rango, en una frase, para el mensaje de error.
    python_why: str | None = None


# ----------------------------------------------------------- lecturas baratas


def _has(module: str) -> bool:
    """Si el modulo se puede importar, sin llegar a importarlo."""
    try:
        return importlib.util.find_spec(module) is not None
    except (ImportError, ValueError):
        # Un paquete roto o a medio desinstalar puede hacer fallar la propia
        # busqueda. Eso es exactamente "no disponible", no un motivo para caer.
        return False


def _version(distribution: str) -> str | None:
    """Version instalada de una distribucion, leida de sus metadatos."""
    try:
        return importlib.metadata.version(distribution)
    except importlib.metadata.PackageNotFoundError:
        return None
    except Exception:  # noqa: BLE001 - metadatos corruptos: igual que ausente
        return None


def _major_minor(version: str) -> tuple[int, int]:
    """"2.14.0rc1" -> (2, 14). Lo que no se entiende cuenta como 0."""
    parts: list[int] = []
    for piece in version.split(".")[:2]:
        digits = ""
        for char in piece:
            if not char.isdigit():
                break
            digits += char
        parts.append(int(digits) if digits else 0)
    while len(parts) < 2:
        parts.append(0)
    return parts[0], parts[1]


# ------------------------------------------------- roturas conocidas de notes


def python_problem(
    stage: Stage, current: tuple[int, int] | None = None
) -> str | None:
    """El interprete esta fuera del rango con que la etapa se puede instalar."""
    if stage.python is None:
        return None
    version = current or (sys.version_info.major, sys.version_info.minor)
    lowest, highest = stage.python
    if lowest <= version <= highest:
        return None
    return (
        f"la etapa {stage.name} solo funciona con Python {lowest[0]}.{lowest[1]} a "
        f"{highest[0]}.{highest[1]} y este sidecar corre en Python {version[0]}.{version[1]}"
        + (f": {stage.python_why}" if stage.python_why else "")
    )


def numpy_conflict(numpy: str | None, tensorflow: str | None, tflite: str | None) -> str | None:
    """numpy 2 bajo un TensorFlow o tflite-runtime compilado contra numpy 1.

    Se reconoce por versiones, sin importar nada: TensorFlow empezo a
    compilarse contra numpy 2 en la 2.16, y tflite-runtime no paso de la 2.14.
    """
    if numpy is None or _major_minor(numpy)[0] < 2:
        return None
    culprit = None
    if tensorflow is not None and _major_minor(tensorflow) < (2, 16):
        culprit = f"TensorFlow {tensorflow}"
    elif tflite is not None:
        culprit = f"tflite-runtime {tflite}"
    if culprit is None:
        return None
    return (
        f"hay numpy {numpy} instalado, pero {culprit} esta compilado contra numpy 1.x y "
        "revienta al importarlo. Arreglalo con: uv pip install 'numpy<2'"
    )


def notes_numpy_problem() -> str | None:
    return numpy_conflict(_version("numpy"), _version("tensorflow"), _version("tflite-runtime"))


def notes_backend_problem() -> str | None:
    """basic-pitch sin ninguno de los motores con que sabe ejecutar el modelo."""
    if not _has("basic_pitch"):
        return None  # ya lo cuenta la lista de modulos que faltan
    if any(_has(module) for module in ("tensorflow", "tflite_runtime", "onnxruntime", "coremltools")):
        return None
    return (
        "basic-pitch esta instalado pero sin motor de inferencia (TensorFlow, "
        "tflite-runtime, ONNX Runtime o CoreML)"
    )


def notes_pkg_resources_problem() -> str | None:
    """basic-pitch (via resampy) importa pkg_resources, que setuptools 81 quito."""
    if not _has("basic_pitch") or _has("pkg_resources"):
        return None
    return "falta pkg_resources: instala 'setuptools<81'"


STAGES: tuple[Stage, ...] = (
    # Va primero porque es la mas barata y la que mas amplia lo que se puede
    # intentar: sin ella el servidor solo lee WAV.
    Stage(
        name="decode",
        extra="decode",
        modules={"soundfile": "soundfile", "numpy": "numpy"},
        probe=("soundfile", "numpy"),
    ),
    Stage(
        name="beats",
        extra="beats",
        modules={"beat_this": "beat_this", "torch": "torch", "soundfile": "soundfile"},
        probe=("beat_this.inference",),
    ),
    Stage(
        name="separate",
        extra="separate",
        modules={"demucs": "demucs", "torch": "torch", "soundfile": "soundfile"},
        probe=("demucs.apply", "demucs.pretrained", "soundfile"),
    ),
    Stage(
        name="notes",
        extra="notes",
        modules={"basic_pitch": "basic-pitch", "soundfile": "soundfile"},
        probe=("basic_pitch.inference", "soundfile"),
        problems=(notes_numpy_problem, notes_backend_problem, notes_pkg_resources_problem),
        # basic-pitch 0.4 exige TensorFlow < 2.15.1 (o tflite-runtime 2.14), que
        # solo publican ruedas para cp39-cp311.
        python=((3, 10), (3, 11)),
        python_why="basic-pitch exige TensorFlow < 2.15.1, que no existe para Python 3.12 o posterior",
    ),
    Stage(name="fetch", extra="fetch", modules={"yt_dlp": "yt-dlp"}, probe=("yt_dlp",)),
)


def _static(stage: Stage) -> Capability:
    """Comprobacion sin importar nada: modulos presentes y roturas conocidas."""
    install = f"uv pip install 'sinfo-mir[{stage.extra}] @ {SOURCE}'"
    missing = [module for module in stage.modules if not _has(module)]
    interpreter = python_problem(stage)
    found: list[str] = [] if interpreter is None else [interpreter]
    for check in stage.problems:
        try:
            problem = check()
        except Exception as error:  # noqa: BLE001 - una comprobacion no tumba describe
            problem = f"no se pudo comprobar ({error.__class__.__name__}: {error})"
        if problem is not None:
            found.append(problem)

    if not missing and not found:
        backend = next(iter(stage.modules.values()))
        return Capability(name=stage.name, available=True, backend=backend, check="static")

    reasons = ([f"faltan los paquetes: {', '.join(missing)}"] if missing else []) + found
    if interpreter is not None and stage.python is not None:
        # Con el interprete equivocado, "instala el paquete" no arregla nada:
        # hay que rehacer la instalacion entera con una version que valga.
        highest = stage.python[1]
        install = (
            f"uv tool install --force --python {highest[0]}.{highest[1]} "
            f"'sinfo-mir[{stage.extra}] @ {SOURCE}'"
        )
    return Capability(
        name=stage.name,
        available=False,
        reason="; ".join(reasons),
        install=install,
        check="static",
    )


def _verify(stage: Stage, capability: Capability) -> Capability:
    """Importa de verdad los modulos de la etapa, en un proceso aparte."""
    if not capability.available:
        return capability
    code = "".join(f"import {module}\n" for module in stage.probe)
    try:
        completed = subprocess.run(
            [sys.executable, "-c", code],
            capture_output=True,
            text=True,
            timeout=VERIFY_TIMEOUT,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return replace(
            capability,
            available=False,
            reason=f"importar {', '.join(stage.probe)} no termino en {VERIFY_TIMEOUT} s",
            check="import",
        )
    except OSError as error:
        return replace(capability, available=False, reason=str(error), check="import")

    if completed.returncode == 0:
        return replace(capability, check="import")

    return replace(
        capability,
        available=False,
        reason=f"los paquetes estan, pero importarlos falla: {_last_error(completed)}",
        install=capability.install or f"uv pip install 'sinfo-mir[{stage.extra}] @ {SOURCE}'",
        check="import",
    )


def _last_error(completed: subprocess.CompletedProcess[str]) -> str:
    """La linea util de una traza: la ultima que no esta vacia."""
    if completed.returncode < 0:
        return f"el interprete murio con la senal {-completed.returncode}"
    lines = [line.strip() for line in completed.stderr.splitlines() if line.strip()]
    return lines[-1][:400] if lines else f"codigo de salida {completed.returncode}"


def describe(verify: bool = False) -> dict[str, Any]:
    """Informe completo. Esta funcion no debe poder lanzar excepciones."""
    capabilities = [_static(stage) for stage in STAGES]
    if verify:
        # En paralelo: cada etapa es un proceso que pasa casi todo el tiempo
        # esperando al disco, y en serie la suma superaria el minuto.
        with ThreadPoolExecutor(max_workers=len(STAGES)) as pool:
            capabilities = list(pool.map(_verify, STAGES, capabilities))

    return {
        "name": "sinfo-mir",
        "version": VERSION,
        "python": platform.python_version(),
        "platform": sys.platform,
        "check": "import" if verify else "static",
        "capabilities": [capability.to_dict() for capability in capabilities],
    }


def stage(name: str) -> Stage | None:
    """Definicion de una etapa por nombre."""
    return next((entry for entry in STAGES if entry.name == name), None)


def available(name: str) -> Capability | None:
    """Estado de una etapa concreta, con la comprobacion barata."""
    definition = stage(name)
    return None if definition is None else _static(definition)

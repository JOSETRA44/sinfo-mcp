"""Descarga del audio de una URL.

Vive en el sidecar y no en el servidor por dos razones. La tecnica: yt-dlp es
Python y se actualiza constantemente porque las plataformas cambian; tenerlo
aqui permite actualizarlo sin tocar el servidor. La otra: obliga a que
descargar sea una capacidad que se instala a proposito, no algo que el
servidor sepa hacer de fabrica.

Sobre lo que esto implica: descargar de YouTube incumple sus condiciones de
servicio. Transcribir para estudiar una obra es una practica normal y
legitima; publicar la transcripcion de una obra protegida es otra cosa muy
distinta. Por eso el servidor exige activar la funcion a conciencia en vez de
ofrecerla sin mas.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

# Se pide el mejor audio disponible sin video: descargar el video entero para
# tirarlo despues seria gastar ancho de banda y tiempo a cambio de nada.
_FORMAT = "bestaudio/best"


def fetch_audio(url: str, out_dir: Path) -> dict[str, Any]:
    """Descarga el audio de `url` y devuelve la ruta del archivo resultante."""
    import yt_dlp

    out_dir.mkdir(parents=True, exist_ok=True)

    options = {
        "format": _FORMAT,
        # Nombre fijo: quien llama ya sabe donde va a estar, y evita que un
        # titulo con caracteres raros produzca rutas impredecibles en Windows.
        "outtmpl": str(out_dir / "source.%(ext)s"),
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        # Sin postproceso: no se convierte a MP3 ni nada. El sidecar ya sabe
        # decodificar lo que venga, y una conversion de mas es perdida de
        # calidad y de tiempo.
        "postprocessors": [],
    }

    with yt_dlp.YoutubeDL(options) as downloader:
        info = downloader.extract_info(url, download=True)
        path = Path(downloader.prepare_filename(info))

    if not path.is_file():
        # yt-dlp puede cambiar la extension final; se busca lo que haya caido.
        candidates = sorted(out_dir.glob("source.*"))
        if not candidates:
            raise FileNotFoundError(f"La descarga no dejo ningun archivo en {out_dir}")
        path = candidates[0]

    return {
        "out": str(path),
        "title": info.get("title"),
        "uploader": info.get("uploader"),
        "duration": info.get("duration"),
        "summary": {
            "title": info.get("title"),
            "duration": info.get("duration"),
            "format": path.suffix.lstrip("."),
        },
    }

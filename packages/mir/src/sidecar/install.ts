/**
 * De donde se instala el sidecar de Python.
 *
 * Apunta a ESTE repositorio y no al nombre `sinfo-mir` a secas porque el
 * paquete no esta publicado en PyPI: con el nombre suelto, `uv` buscaria en
 * PyPI y, si alguien registrara ese nombre, el agente le estaria pidiendo a
 * la persona que instale y ejecute codigo ajeno. Estas ordenes las repite el
 * agente tal cual, asi que tienen que ser seguras de copiar y pegar.
 *
 * Si algun dia se publica en PyPI, basta con cambiarlo aqui y en
 * `sidecar/src/sinfo_mir/capabilities.py`.
 */
export const SIDECAR_SOURCE = 'git+https://github.com/JOSETRA44/sinfo-mcp#subdirectory=sidecar';

/**
 * Orden completa para instalar el sidecar con todas sus etapas de analisis.
 *
 * `--python 3.11` no es opcional: `all` incluye la transcripcion polifonica
 * (basic-pitch), que exige TensorFlow < 2.15.1, y esas versiones solo existen
 * para Python 3.9-3.11. Sin fijarlo, uv elige el Python mas nuevo que haya y
 * la instalacion falla al resolver.
 */
export const SIDECAR_INSTALL = `uv tool install --python 3.11 'sinfo-mir[all] @ ${SIDECAR_SOURCE}'`;

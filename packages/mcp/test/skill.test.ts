import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ALL_TOOLS } from '../src/tools/index.js';

/**
 * La skill existe en dos sitios: `skills/` en la raiz, que es lo que instala
 * `npx skills add JOSETRA44/sinfo-mcp@sinfo-mcp`, y `packages/mcp/skills/`, que
 * es lo que viaja dentro del paquete npm. Se desincronizaron en cuanto se
 * documento la importacion de MIDI y audio solo en la primera: quien la
 * tomara del paquete no sabia que import_midi existe.
 */
const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

const ROOT_SKILL = read('../../../skills/sinfo-mcp/SKILL.md');
const PACKAGED_SKILL = read('../skills/sinfo-mcp/SKILL.md');

describe('skill sinfo-mcp', () => {
  it('la copia del paquete es identica a la de la raiz', () => {
    expect(PACKAGED_SKILL).toBe(ROOT_SKILL);
  });

  it('cumple el formato de skill: name igual a la carpeta y description acotada', () => {
    const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(ROOT_SKILL)?.[1] ?? '';
    const name = /^name: (.+)$/m.exec(frontmatter)?.[1]?.trim();
    const description = /^description: (.+)$/m.exec(frontmatter)?.[1]?.trim() ?? '';

    expect(name).toBe('sinfo-mcp');
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(1024);
  });

  it('cada herramienta que la skill nombra en su flujo existe en el servidor', () => {
    const available = new Set(ALL_TOOLS.map((tool) => tool.name));
    // Las lineas del bloque de flujo empiezan por el nombre de la herramienta.
    const flow = /## El flujo[\s\S]*?```\n([\s\S]*?)```/.exec(ROOT_SKILL)?.[1] ?? '';
    const named = [...flow.matchAll(/^\s*\d+\.\s+([a-z]+_[a-z_]+)/gm)].map((match) => match[1]!);

    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((tool) => !available.has(tool))).toEqual([]);
  });
});

#!/usr/bin/env node
/**
 * Ejecutable del servidor (`bin` del paquete).
 *
 * Separado de `index.ts` a proposito: importar la libreria no debe arrancar
 * nada, y ejecutar el programa no debe depender de como se llame el archivo
 * ni de por que enlace se haya lanzado.
 */
import { startFromCommandLine } from './entry.js';

startFromCommandLine();

// What the task writes for people, in the run summary and the pull request. The log stays in English,
// like the ones of the scanners.
import type { FailThreshold, ScanReport, Severity } from '@shiftguard/core';
import type { MaterialKind } from '../pr/material.js';

export const LANGUAGES = ['en', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];

export interface Texts {
  status: Record<ScanReport['gate']['status'], string>;
  severity: Record<Severity, string>;
  counts: (
    threshold: FailThreshold,
    blocking: number,
    active: number,
    suppressed: number,
  ) => string;
  top: string;
  columns: readonly string[];
  exceptions: (active: number, problems: number, excluded: number) => string;
  tools: string;
  toolStatus: Record<ScanReport['tools'][number]['status'], string>;
  source: string;
  noFile: string;
  openTab: string;
  scanFailed: string;
  prBlocking: (count: number, threshold: FailThreshold, onlyNew: boolean) => string;
  prIssues: (count: number, threshold: FailThreshold) => string;
  prClean: string;
  kinds: Record<MaterialKind, string>;
  versus: (branch: string) => string;
  compared: (added: number, blocking: number, threshold: FailThreshold, fixed: number) => string;
  onlyNew: string;
  review: string;
  alsoChanges: (what: string) => string;
  more: (count: number) => string;
  incomplete: (errors: number) => string;
  openReport: string;
  updated: string;
}

const en: Texts = {
  status: {
    passed: '✅ **Passed**',
    'passed-with-issues': '⚠️ **Passed with issues**',
    failed: '❌ **Failed**',
  },
  severity: { critical: 'critical', high: 'high', medium: 'medium', low: 'low', info: 'info' },
  counts: (threshold, blocking, active, suppressed) =>
    `policy \`${threshold}\` · ${String(blocking)} blocking · ${String(active)} active · ${String(suppressed)} suppressed`,
  top: 'Top findings',
  columns: ['Severity', 'Rule', 'Location', 'Tool'],
  exceptions: (active, problems, excluded) =>
    `Exceptions: ${String(active)} active, ${String(problems)} expired or rejected · Excluded by policy: ${String(excluded)}`,
  tools: 'Tools',
  toolStatus: { succeeded: 'succeeded', failed: 'failed', skipped: 'skipped' },
  source: 'Policy source',
  noFile: 'task inputs / defaults',
  openTab: 'Open the **ShiftGuard** tab of this run for the full, filterable list.',
  scanFailed: 'ShiftGuard could not complete the scan',
  prBlocking: (count, threshold, onlyNew) =>
    `${String(count)}${onlyNew ? ' new' : ''} blocking finding(s) at or above ${threshold}`,
  prIssues: (count, threshold) => `Passed with ${String(count)} finding(s) below ${threshold}`,
  prClean: 'No findings',
  kinds: {
    'security-policy': 'ShiftGuard policy or exceptions',
    pipeline: 'Pipeline definitions',
    'scanner-config': 'Scanner configuration or ignore files',
    'access-control': 'Code owners or update bots',
    dependencies: 'Dependency manifests',
    infrastructure: 'Infrastructure as code and containers',
  },
  versus: (branch) => `This pull request vs \`${branch}\`:`,
  compared: (added, blocking, threshold, fixed) =>
    `🆕 ${String(added)} new (${String(blocking)} at or above \`${threshold}\`) · ✅ ${String(fixed)} fixed.`,
  onlyNew: 'The gate blocks only new findings.',
  review: '⚠️ Changes that need a security review',
  alsoChanges: (what) => `ℹ️ Also changes ${what}.`,
  more: (count) => `and ${String(count)} more`,
  incomplete: (errors) =>
    `❗ The scan did not complete (fail-closed): ${String(errors)} error(s). See the pipeline log.`,
  openReport: 'Open the full report',
  updated: 'Updated on every run of this pull request.',
};

const es: Texts = {
  status: {
    passed: '✅ **Aprobado**',
    'passed-with-issues': '⚠️ **Aprobado con hallazgos**',
    failed: '❌ **No aprobado**',
  },
  severity: { critical: 'crítica', high: 'alta', medium: 'media', low: 'baja', info: 'info' },
  counts: (threshold, blocking, active, suppressed) =>
    `política \`${threshold}\` · bloquean: ${String(blocking)} · activos: ${String(active)} · suprimidos: ${String(suppressed)}`,
  top: 'Hallazgos principales',
  columns: ['Severidad', 'Regla', 'Ubicación', 'Herramienta'],
  exceptions: (active, problems, excluded) =>
    `Excepciones: ${String(active)} vigentes, ${String(problems)} vencidas o rechazadas · Excluidos por política: ${String(excluded)}`,
  tools: 'Herramientas',
  toolStatus: { succeeded: 'completada', failed: 'con error', skipped: 'omitida' },
  source: 'Origen de la política',
  noFile: 'entradas de la tarea o valores por defecto',
  openTab: 'Abre la pestaña **ShiftGuard** de este run para ver la lista completa, con filtros.',
  scanFailed: 'ShiftGuard no pudo completar el escaneo',
  prBlocking: (count, threshold, onlyNew) =>
    `Hallazgos${onlyNew ? ' nuevos' : ''} que bloquean (${threshold} o más): ${String(count)}`,
  prIssues: (count, threshold) =>
    `Aprobado. Hallazgos por debajo de ${threshold}: ${String(count)}`,
  prClean: 'Sin hallazgos',
  kinds: {
    'security-policy': 'Política o excepciones de ShiftGuard',
    pipeline: 'Definiciones de pipelines',
    'scanner-config': 'Configuración o archivos de exclusión de los escáneres',
    'access-control': 'Dueños del código o bots de actualización',
    dependencies: 'Manifiestos de dependencias',
    infrastructure: 'Infraestructura como código y contenedores',
  },
  versus: (branch) => `Este pull request frente a \`${branch}\`:`,
  compared: (added, blocking, threshold, fixed) =>
    `🆕 nuevos: ${String(added)} (\`${threshold}\` o más: ${String(blocking)}) · ✅ corregidos: ${String(fixed)}.`,
  onlyNew: 'El gate solo bloquea los hallazgos nuevos.',
  review: '⚠️ Cambios que necesitan una revisión de seguridad',
  alsoChanges: (what) => `ℹ️ También cambia: ${what}.`,
  more: (count) => `y ${String(count)} más`,
  incomplete: (errors) =>
    `❗ El escaneo no se completó, así que el gate no aprueba. Errores: ${String(errors)}. Revisa el log del pipeline.`,
  openReport: 'Abrir el reporte completo',
  updated: 'Se actualiza en cada run de este pull request.',
};

export const TEXTS: Record<Language, Texts> = { en, es };

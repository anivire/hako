import fs from 'node:fs/promises'
import path from 'node:path'
import type { CrashReport, CrashSuspect, GameTemplate } from '@hako/shared'
import { serverGame } from '../games/registry'
import { badRequest, notFound } from '../lib/http'
import { readZip } from '../lib/zip'
import { type ServerRow, crashOf } from '../runtime/instances'
import { resolveInside } from './files'

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g
const MAX_TEXT = 1024 * 1024
const MAX_SUSPECTS = 5

type CrashSpec = NonNullable<GameTemplate['crash']>

async function newestReport(server: ServerRow, spec: CrashSpec, since: number): Promise<{ file: string; text: string } | null> {
  if (!spec.reports) return null
  const dir = await resolveInside(server.id, spec.reports, false).catch(() => null)
  const names = dir ? await fs.readdir(dir).catch(() => []) : []
  let best: { name: string; mtime: number } | null = null
  for (const name of names) {
    if (!name.endsWith('.txt')) continue
    const stat = await fs.stat(path.join(dir!, name)).catch(() => null)
    if (stat?.isFile() && stat.mtimeMs >= since - 5000 && (!best || stat.mtimeMs > best.mtime)) best = { name, mtime: stat.mtimeMs }
  }
  if (!best) return null
  const text = (await fs.readFile(path.join(dir!, best.name), 'utf8')).slice(0, MAX_TEXT)
  return { file: `${spec.reports}/${best.name}`, text }
}

function matches(pattern: string, text: string): string[] {
  return [...text.matchAll(new RegExp(pattern, 'gm'))].map((m) => m[1]).filter((v): v is string => Boolean(v))
}

async function entryText(open: () => NodeJS.ReadableStream): Promise<string> {
  let text = ''
  for await (const chunk of open()) {
    text += chunk.toString()
    if (text.length > 256 * 1024) break
  }
  return text
}

async function jarIds(file: string, spec: CrashSpec): Promise<string[]> {
  const ids: string[] = []
  await readZip(file, async (name, open) => {
    for (const rule of spec.ids) {
      const id = rule.file === name && matches(rule.pattern, await entryText(open))[0]
      if (id) ids.push(id)
    }
  }).catch(() => {})
  return ids
}

export async function findSuspects(server: ServerRow, spec: CrashSpec, text: string): Promise<CrashSuspect[]> {
  const wantedIds = new Set(spec.suspects.flatMap((p) => matches(p, text)).map((id) => id.toLowerCase()))
  const wantedJars = new Set(spec.jars ? matches(spec.jars, text).map((j) => j.toLowerCase()) : [])
  if (!wantedIds.size && !wantedJars.size) return []
  const byId: CrashSuspect[] = []
  const byJar = new Map<string, CrashSuspect>()
  for (const folder of spec.folders) {
    const dir = await resolveInside(server.id, folder, false).catch(() => null)
    for (const name of dir ? await fs.readdir(dir).catch(() => []) : []) {
      if (!name.endsWith('.jar')) continue
      const suspect = { id: null as string | null, name: name.replace(/\.jar$/, ''), path: `${folder}/${name}`, enabled: true }
      const id = wantedIds.size && spec.ids.length ? (await jarIds(path.join(dir!, name), spec)).find((i) => wantedIds.has(i.toLowerCase())) : undefined
      if (id) byId.push({ ...suspect, id })
      else if (wantedJars.has(name.toLowerCase())) byJar.set(name.toLowerCase(), suspect)
    }
  }
  const jarOrder = [...wantedJars]
  const jars = [...byJar.entries()].sort(([a], [b]) => jarOrder.indexOf(a) - jarOrder.indexOf(b)).map(([, s]) => s)
  return [...byId, ...jars.filter((j) => !byId.some((s) => s.path === j.path))].slice(0, MAX_SUSPECTS)
}

async function crashText(server: ServerRow) {
  const crash = crashOf(server.id)
  if (!crash) notFound('CRASH_NOT_FOUND')
  const spec = serverGame(server)?.crash
  const report = spec ? await newestReport(server, spec, crash.since) : null
  const text = report?.text ?? crash.log.replace(ANSI, '').replace(/\r/g, '').split('\n').slice(-400).join('\n')
  return { crash, spec, file: report?.file ?? null, text }
}

export async function crashReport(server: ServerRow): Promise<CrashReport> {
  const { crash, spec, file, text } = await crashText(server)
  const causes = spec?.cause ? matches(spec.cause, text) : []
  return {
    at: crash.at,
    code: crash.code,
    file,
    title: (spec?.title && matches(spec.title, text)[0]?.trim()) || null,
    cause: (file ? causes[0] : causes.at(-1))?.trim().slice(0, 500) || null,
    suspects: spec ? await findSuspects(server, spec, text) : [],
  }
}

export async function shareCrash(server: ServerRow): Promise<string> {
  const { text } = await crashText(server)
  const res = await fetch('https://api.mclo.gs/1/log', { method: 'POST', body: new URLSearchParams({ content: text }), signal: AbortSignal.timeout(20_000) }).catch(() => null)
  const body = res?.ok ? ((await res.json().catch(() => null)) as { success?: boolean; url?: string } | null) : null
  if (!body?.success || !body.url) badRequest('SHARE_FAILED')
  return body.url
}

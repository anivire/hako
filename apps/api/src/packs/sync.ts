import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { PackDiff, PackSide } from '@hako/shared'
import { parseProperties } from '@hako/shared'
import { download } from '../addons/download'
import { eq } from 'drizzle-orm'
import { db } from '../db/client'
import { servers } from '../db/schema'
import { requireGame, resolveVariables, serverGame } from '../games/registry'
import { badRequest } from '../lib/http'
import type { Progress } from '../lib/jobs'
import { type ServerRow, instance, statusOf } from '../runtime/instances'
import { resolveInside } from '../services/files'
import { addLocalJar } from './local'
import { type EntryRow, type PackRow, bump, entriesOf, jarFile, loadPack, packTree } from './store'

const MANIFEST = '.hako-pack.json'

interface Placed {
  path: string
  sha1: string
  key: string
  side: PackSide
  name: string
}

interface Manifest {
  packId: string
  revision: number
  files: Placed[]
  overrides: { path: string; sha1: string }[]
}

interface Wanted extends Placed {
  entry: EntryRow
}

interface Override {
  path: string
  file: string
  sha1: string
}

export function linkable(server: ServerRow): boolean {
  return server.variables.KIND !== 'modpack' && Boolean(serverGame(server)?.addons.some((a) => a.source === 'modrinth'))
}

export async function readManifest(server: ServerRow): Promise<Manifest | null> {
  const text = await fs.readFile(await resolveInside(server.id, MANIFEST, false), 'utf8').catch(() => null)
  try {
    return text ? (JSON.parse(text) as Manifest) : null
  } catch {
    return null
  }
}

export async function serverOnlyMods(server: ServerRow): Promise<Set<string>> {
  return new Set((await readManifest(server))?.files.filter((f) => f.side === 'server').map((f) => f.path) ?? [])
}

async function levelName(server: ServerRow): Promise<string> {
  const text = await fs.readFile(await resolveInside(server.id, 'server.properties', false), 'utf8').catch(() => '')
  const name = parseProperties(text)['level-name']?.trim()
  return name && !/[\\/]|^\.\.?$/.test(name) ? name : 'world'
}

export function placement(e: Pick<EntryRow, 'type' | 'side' | 'fileName'>, level: string): string {
  if (e.type === 'resourcepack') return `client/resourcepacks/${e.fileName}`
  if (e.type === 'shader') return `client/shaderpacks/${e.fileName}`
  if (e.type === 'datapack') return `${level}/datapacks/${e.fileName}`
  return `${e.side === 'client' ? 'client/' : ''}mods/${e.fileName}`
}

const safeName = (name: string) => !/[\\/\u0000-\u001f]/.test(name) && !name.startsWith('.')

async function wanted(server: ServerRow, packId: string): Promise<Wanted[]> {
  const level = await levelName(server)
  return entriesOf(packId)
    .filter((e) => e.enabled && safeName(e.fileName))
    .map((e) => ({ path: placement(e, level), sha1: e.sha1, key: `${e.platform}:${e.projectId}`, side: e.type === 'mod' ? e.side : e.type === 'datapack' ? 'server' : 'client', name: e.name, entry: e }))
}

async function sha1Of(file: string): Promise<string | null> {
  const data = await fs.readFile(file).catch(() => null)
  return data ? createHash('sha1').update(data).digest('hex') : null
}

const exists = (file: string) => fs.stat(file).then(() => true, () => false)

async function overrides(packId: string): Promise<Override[]> {
  const out = new Map<string, Override>()
  const targets: Record<string, string[]> = { overrides: ['', 'client/'], 'server-overrides': [''], 'client-overrides': ['client/'] }
  for (const [dir, prefixes] of Object.entries(targets)) {
    const root = path.join(packTree(packId), dir)
    for (const e of await fs.readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])) {
      if (!e.isFile()) continue
      const file = path.join(e.parentPath, e.name)
      const rel = path.relative(root, file).split(path.sep).join('/')
      const sha1 = (await sha1Of(file))!
      for (const prefix of prefixes) out.set(prefix + rel, { path: prefix + rel, file, sha1 })
    }
  }
  return [...out.values()]
}

async function plan(server: ServerRow, pack: PackRow) {
  const old = await readManifest(server)
  const want = await wanted(server, pack.id)
  const extra = await overrides(pack.id)
  const before = new Map(old?.files.map((f) => [f.key, f]) ?? [])
  const paths = new Set(want.map((w) => w.path))
  if (paths.size !== want.length) badRequest('PACK_LOCAL_CONFLICT')
  const fresh: Wanted[] = []
  for (const w of want) {
    const target = await resolveInside(server.id, w.path, false)
    const recorded = old?.files.some((f) => f.path === w.path && f.sha1 === w.sha1)
    const previous = old?.files.find((file) => file.path === w.path) ?? old?.overrides.find((file) => file.path === w.path)
    const actual = recorded ? null : await sha1Of(target)
    if (actual && actual !== w.sha1 && actual !== previous?.sha1) badRequest('PACK_LOCAL_CONFLICT')
    const ok = recorded ? await exists(target) : Boolean(w.sha1) && actual === w.sha1
    if (!ok) fresh.push(w)
  }
  const stale = (old?.files ?? []).filter((f) => !paths.has(f.path))
  const recordedOverrides = new Map(old?.overrides.map((o) => [o.path, o.sha1]) ?? [])
  const changedOverrides: Override[] = []
  for (const o of extra) if (recordedOverrides.get(o.path) !== o.sha1 || !(await exists(await resolveInside(server.id, o.path, false)))) changedOverrides.push(o)
  const keep = new Set(extra.map((o) => o.path))
  const goneOverrides = (old?.overrides ?? []).filter((o) => !keep.has(o.path) && !paths.has(o.path))
  return { want, fresh, stale, before, extra, changedOverrides, goneOverrides }
}

async function localFiles(server: ServerRow, packId: string) {
  const manifest = await readManifest(server)
  const managed = new Set([...(manifest?.files ?? []), ...(manifest?.overrides ?? [])].map((e) => e.path))
  const entries = entriesOf(packId)
  const files: string[] = []
  for (const dir of ['mods', 'client/mods']) {
    const root = await resolveInside(server.id, dir)
    for (const file of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
      const relative = dir + '/' + file.name
      if (!file.isFile() || !/\.jar$/i.test(file.name) || managed.has(relative)) continue
      const hash = await sha1Of(path.join(root, file.name))
      if (hash && !entries.some((e) => e.sha1 === hash)) files.push(relative)
    }
  }
  return files
}

export async function importLocalFiles(server: ServerRow, packId: string) {
  if (!linkable(server)) badRequest('PACK_SERVER_UNSUPPORTED')
  const files = await localFiles(server, packId)
  let changed = false
  try {
    for (const file of files) {
      await addLocalJar(packId, path.posix.basename(file), file.startsWith('client/') ? 'client' : 'server', await resolveInside(server.id, file, false))
      changed = true
    }
  } finally {
    if (changed) bump(packId)
  }
}

export async function packDiff(server: ServerRow, packId: string): Promise<PackDiff> {
  if (!linkable(server)) badRequest('PACK_SERVER_UNSUPPORTED')
  const pack = loadPack(packId)
  const p = await plan(server, pack)
  const local = await localFiles(server, packId)
  const manual: string[] = []
  for (const w of p.want) if (w.entry.downloadUrl === null && !(w.sha1 && (await exists(jarFile(pack.id, w.sha1))))) manual.push(w.name)
  const keys = new Set(p.want.map((w) => w.key))
  return {
    ...(local.length ? { local } : {}),
    added: p.fresh.filter((w) => !p.before.has(w.key)).map((w) => w.name),
    updated: p.fresh.filter((w) => p.before.has(w.key)).map((w) => w.name),
    removed: p.stale.filter((f) => !keys.has(f.key)).map((f) => f.name),
    overrides: p.changedOverrides.length + p.goneOverrides.length,
    manual,
  }
}

async function writeInside(server: ServerRow, relative: string, write: (target: string) => Promise<void>) {
  const target = await resolveInside(server.id, relative, false)
  await fs.mkdir(path.dirname(target), { recursive: true })
  if ((await fs.lstat(target).catch(() => null))?.isSymbolicLink()) badRequest('PATH_INVALID')
  await write(target)
}

async function place(server: ServerRow, packId: string, w: Wanted): Promise<boolean> {
  const data = w.entry.downloadUrl ? await download(w.entry.downloadUrl, w.sha1 || undefined) : w.sha1 ? await fs.readFile(jarFile(packId, w.sha1)).catch(() => null) : null
  if (!data) return false
  await writeInside(server, w.path, (target) => fs.writeFile(target, data))
  return true
}

export async function syncPack(server: ServerRow, packId: string, progress: Progress = () => {}, automatic = false): Promise<{ skipped: string[] }> {
  if (!linkable(server)) badRequest('PACK_SERVER_UNSUPPORTED')
  const pack = loadPack(packId)
  const p = await plan(server, pack)
  if (automatic) {
    for (const w of p.fresh) {
      if (!w.entry.downloadUrl && (!w.sha1 || !(await exists(jarFile(pack.id, w.sha1))))) throw new Error(`Upload ${w.name} in the modpack builder before starting`)
    }
  }
  const skipped: string[] = []
  const total = p.fresh.length + p.changedOverrides.length
  let done = 0
  progress(0, total, 'download')
  for (let i = 0; i < p.fresh.length; i += 4) {
    const results = await Promise.allSettled(
      p.fresh.slice(i, i + 4).map(async (w) => {
        if (!(await place(server, pack.id, w))) skipped.push(w.name)
        progress(++done, total, 'download')
      }),
    )
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
  }
  if (automatic && skipped.length) throw new Error(`Missing modpack files: ${skipped.join(', ')}`)
  for (const f of p.stale) {
    const file = await resolveInside(server.id, f.path, false)
    if ((await sha1Of(file)) === f.sha1) await fs.rm(file, { force: true })
  }
  for (const o of p.changedOverrides) {
    await writeInside(server, o.path, (target) => fs.copyFile(o.file, target))
    progress(++done, total, 'overrides')
  }
  for (const o of p.goneOverrides) {
    const target = await resolveInside(server.id, o.path, false)
    if ((await sha1Of(target)) === o.sha1) await fs.rm(target, { force: true })
  }
  if ((p.fresh.length || p.stale.length || p.changedOverrides.length || p.goneOverrides.length) && statusOf(server.id) === 'running') instance(server.id).restartNeeded = true
  const placed = p.want.filter((w) => !skipped.includes(w.name)).map(({ entry: _entry, ...rest }) => rest)
  const manifest: Manifest = { packId: pack.id, revision: pack.revision, files: placed, overrides: p.extra.map((o) => ({ path: o.path, sha1: o.sha1 })) }
  await fs.writeFile(await resolveInside(server.id, MANIFEST, false), JSON.stringify(manifest, null, 2))
  return { skipped }
}

export const packBusy = new Set<string>()

export async function linkPack(server: ServerRow, packId: string, progress?: Progress, automatic = false) {
  const pack = loadPack(packId)
  const variables = resolveVariables(requireGame(server.game), { ...server.variables, KIND: 'core', TYPE: pack.loader.toUpperCase(), VERSION: pack.minecraft }, server.variables)
  const { skipped } = await syncPack(server, packId, progress, automatic)
  if (loadPack(packId).revision !== pack.revision) badRequest('PACK_HISTORY_CHANGED')
  const row = db.update(servers).set({ variables, packId, packRevision: skipped.length ? null : pack.revision, packAutoSync: server.packId === packId && server.packAutoSync }).where(eq(servers.id, server.id)).returning().get()!
  return { row, skipped }
}

export async function syncBeforeStart(server: ServerRow): Promise<ServerRow> {
  if (packBusy.has(server.id)) badRequest('PACK_SYNC_RUNNING')
  const current = db.select().from(servers).where(eq(servers.id, server.id)).get()
  if (!current) badRequest('SERVER_NOT_FOUND')
  if (!current.packAutoSync || !current.packId || loadPack(current.packId).revision === current.packRevision) return current
  packBusy.add(current.id)
  try {
    return (await linkPack(current, current.packId, undefined, true)).row
  } finally {
    packBusy.delete(current.id)
  }
}

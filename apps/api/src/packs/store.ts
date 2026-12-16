import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { and, desc, eq, inArray } from 'drizzle-orm'
import type { Pack, PackEntry, PackEntryType, PackLoader, PackPlatform, PackRetargetChange, PackSummary, PackUpdate } from '@hako/shared'
import { PACK_TYPES, dependencyFor, packProblems, satisfies } from '@hako/shared'
import { db, now } from '../db/client'
import { packEntries, packs, servers, users } from '../db/schema'
import { env } from '../env'
import { accessOf } from '../lib/access'
import type { UserRow } from '../lib/auth'
import { badRequest, notFound } from '../lib/http'
import type { Progress } from '../lib/jobs'
import { recordRevision } from './history'
import { type ResolvedEntry, type Target, newestVersions, resolveEntry } from './catalog'

export type PackRow = typeof packs.$inferSelect
export type EntryRow = typeof packEntries.$inferSelect

export const OVERRIDE_DIRS = ['overrides', 'client-overrides', 'server-overrides'] as const

export const packDir = (id: string) => path.join(env.dataDir, 'packs', id)
export const packTree = (id: string) => path.join(packDir(id), 'tree')
export const jarFile = (id: string, sha1: string) => path.join(packDir(id), 'jars', `${sha1}.jar`)

const target = (pack: PackRow): Target => ({ minecraft: pack.minecraft, loader: pack.loader })

export function loadPack(id: string): PackRow {
  const row = db.select().from(packs).where(eq(packs.id, id)).get()
  if (!row) notFound('PACK_NOT_FOUND')
  return row
}

export function entriesOf(packId: string): EntryRow[] {
  return db.select().from(packEntries).where(eq(packEntries.packId, packId)).all()
}

export function bump(id: string) {
  const row = loadPack(id)
  db.update(packs).set({ revision: row.revision + 1, updatedAt: now() }).where(eq(packs.id, id)).run()
  recordRevision(id)
}

function toEntry(row: EntryRow): PackEntry {
  const { packId: _pack, sha512: _sha512, ...rest } = row
  return { ...rest, uploaded: row.downloadUrl === null && Boolean(row.sha1) && existsSync(jarFile(row.packId, row.sha1)) }
}

function summary(row: PackRow, rows: EntryRow[], user: UserRow): PackSummary {
  const counts = Object.fromEntries(PACK_TYPES.map((t) => [t, 0])) as Record<PackEntryType, number>
  for (const e of rows) counts[e.type]++
  const linked = db.select().from(servers).where(eq(servers.packId, row.id)).all()
  const author = row.createdBy ? db.select({ username: users.username }).from(users).where(eq(users.id, row.createdBy)).get()?.username ?? null : null
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    icon: row.icon,
    minecraft: row.minecraft,
    loader: row.loader,
    loaderVersion: row.loaderVersion,
    revision: row.revision,
    author,
    canDelete: user.role === 'admin' || row.createdBy === user.id,
    counts,
    size: rows.reduce((sum, e) => sum + (e.enabled ? e.size : 0), 0),
    servers: linked.filter((s) => accessOf(s, user)).map((s) => ({ id: s.id, name: s.name, autoSync: s.packAutoSync, outdated: s.packRevision !== row.revision })),
    updatedAt: row.updatedAt,
  }
}

export function listPacks(user: UserRow): PackSummary[] {
  return db
    .select()
    .from(packs)
    .orderBy(desc(packs.updatedAt))
    .all()
    .map((row) => summary(row, entriesOf(row.id), user))
}

export function toPack(id: string, user: UserRow): Pack {
  const row = loadPack(id)
  const rows = entriesOf(id)
  const entries = rows.map(toEntry)
  return { ...summary(row, rows, user), entries, problems: packProblems(target(row), entries) }
}

export async function createPack(input: { name: string; minecraft: string; loader: PackLoader }, user: UserRow): Promise<string> {
  const id = randomBytes(4).toString('hex')
  const at = now()
  db.insert(packs).values({ id, ...input, createdBy: user.id, createdAt: at, updatedAt: at }).run()
  recordRevision(id, user.id)
  for (const dir of OVERRIDE_DIRS) await fs.mkdir(path.join(packTree(id), dir), { recursive: true })
  return id
}

export function updatePack(id: string, input: { name?: string; description?: string; icon?: string | null; loaderVersion?: string | null }) {
  loadPack(id)
  db.update(packs).set(input).where(eq(packs.id, id)).run()
  bump(id)
}

export async function deletePack(id: string, user: UserRow) {
  const row = loadPack(id)
  if (user.role !== 'admin' && row.createdBy !== user.id) badRequest('FORBIDDEN')
  db.update(servers).set({ packId: null, packRevision: null, packAutoSync: false }).where(eq(servers.packId, id)).run()
  db.delete(packs).where(eq(packs.id, id)).run()
  await fs.rm(packDir(id), { recursive: true, force: true })
}

function values(r: ResolvedEntry) {
  const { platform: _p, projectId: _id, type: _t, side: _s, ...rest } = r
  return rest
}

function insert(pack: PackRow, r: ResolvedEntry, explicit: boolean): EntryRow {
  return db.insert(packEntries).values({ packId: pack.id, ...r, explicit, createdAt: now() }).returning().get()!
}

async function addMissingDependencies(pack: PackRow, from: ResolvedEntry[]): Promise<string[]> {
  const added: string[] = []
  const have = entriesOf(pack.id)
  const queue = from.flatMap((r) => r.dependencies.filter((d) => d.kind === 'required'))
  while (queue.length) {
    const dep = dependencyFor(queue.shift()!, pack.loader)
    if (have.some((e) => satisfies(e, dep))) continue
    try {
      const resolved = await resolveEntry(dep.platform, dep.projectId, target(pack))
      if (have.some((e) => satisfies(e, resolved))) continue
      have.push(insert(pack, resolved, false))
      added.push(resolved.name)
      queue.push(...resolved.dependencies.filter((d) => d.kind === 'required'))
    } catch (e) {
      console.warn(`[hako] pack ${pack.id}: dependency ${dep.platform}:${dep.projectId} was not added: ${e instanceof Error ? e.message : e}`)
    }
  }
  return added
}

export async function addEntry(id: string, platform: PackPlatform, projectId: string, versionId?: string): Promise<string[]> {
  const pack = loadPack(id)
  const resolved = await resolveEntry(platform, projectId, target(pack), versionId)
  const existing = entriesOf(id).find((e) => satisfies(e, resolved))
  if (existing && (existing.platform !== resolved.platform || existing.projectId !== resolved.projectId)) badRequest('PACK_ENTRY_EXISTS')
  if (existing) db.update(packEntries).set({ ...values(resolved), explicit: true }).where(eq(packEntries.id, existing.id)).run()
  else insert(pack, resolved, true)
  const added = [resolved.name, ...(await addMissingDependencies(pack, [resolved]))]
  bump(id)
  return added
}

function entryOf(packId: string, entryId: number): EntryRow {
  const row = db.select().from(packEntries).where(and(eq(packEntries.packId, packId), eq(packEntries.id, entryId))).get()
  if (!row) notFound('PACK_ENTRY_NOT_FOUND')
  return row
}

export async function updateEntry(id: string, entryId: number, patch: { enabled?: boolean; pinned?: boolean; explicit?: boolean; side?: 'client' | 'server' | 'both'; versionId?: string }) {
  const pack = loadPack(id)
  const row = entryOf(id, entryId)
  const { versionId, ...flags } = patch
  if (versionId && versionId !== row.versionId) {
    if (row.platform === 'local') badRequest('PACK_ENTRY_NOT_FOUND')
    const resolved = await resolveEntry(row.platform, row.projectId, target(pack), versionId)
    db.update(packEntries).set({ ...values(resolved), ...flags }).where(eq(packEntries.id, row.id)).run()
    await addMissingDependencies(pack, [resolved])
  } else if (Object.keys(flags).length) db.update(packEntries).set(flags).where(eq(packEntries.id, row.id)).run()
  bump(id)
}

export async function removeEntries(id: string, ids: number[]) {
  loadPack(id)
  if (!ids.length) return
  const gone = db.select().from(packEntries).where(and(eq(packEntries.packId, id), inArray(packEntries.id, ids))).all()
  db.delete(packEntries).where(and(eq(packEntries.packId, id), inArray(packEntries.id, ids))).run()
  for (const e of gone) if (e.downloadUrl === null && !entriesOf(id).some((x) => x.sha1 === e.sha1)) await fs.rm(jarFile(id, e.sha1), { force: true })
  bump(id)
}

export async function uploadJar(id: string, entryId: number, body: ReadableStream<Uint8Array> | null) {
  const row = entryOf(id, entryId)
  if (row.downloadUrl !== null || !row.sha1) badRequest('PACK_UPLOAD_UNNEEDED')
  const file = jarFile(id, row.sha1)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.upload-${randomBytes(4).toString('hex')}`
  const hash = createHash('sha1')
  try {
    await pipeline(
      body ? Readable.fromWeb(body as NodeReadableStream<Uint8Array>) : Readable.from([]),
      new Transform({
        transform(chunk, _enc, done) {
          hash.update(chunk)
          done(null, chunk)
        },
      }),
      createWriteStream(tmp),
    )
    if (hash.digest('hex') !== row.sha1) badRequest('PACK_FILE_MISMATCH')
    await fs.rename(tmp, file)
  } finally {
    await fs.rm(tmp, { force: true })
  }
  bump(id)
}

export async function packUpdates(id: string): Promise<PackUpdate[]> {
  const pack = loadPack(id)
  const rows = entriesOf(id).filter((e) => !e.pinned && e.platform !== 'local')
  const found = await newestVersions(rows, target(pack))
  return rows.flatMap((e) => {
    const next = found.get(e.id)
    return next && next.versionId !== e.versionId ? [{ entryId: e.id, ...next }] : []
  })
}

async function moveTo(pack: PackRow, rows: EntryRow[], versions: Map<number, string>, to: Target, progress: Progress): Promise<number> {
  let count = 0
  let done = 0
  const total = rows.filter((e) => versions.has(e.id) && versions.get(e.id) !== e.versionId).length
  progress(0, total, 'resolve')
  const added: ResolvedEntry[] = []
  for (let i = 0; i < rows.length; i += 4) {
    await Promise.all(
      rows.slice(i, i + 4).map(async (e) => {
        const versionId = versions.get(e.id)
        if (e.platform === 'local' || !versionId || versionId === e.versionId) return
        try {
          const resolved = await resolveEntry(e.platform, e.projectId, to, versionId)
          db.update(packEntries).set(values(resolved)).where(eq(packEntries.id, e.id)).run()
          added.push(resolved)
          count++
          progress(++done, total, 'resolve')
        } catch (err) {
          progress(++done, total, 'resolve')
          console.warn(`[hako] pack ${pack.id}: ${e.name} was not updated: ${err instanceof Error ? err.message : err}`)
        }
      }),
    )
  }
  await addMissingDependencies({ ...pack, ...to }, added)
  return count
}

export async function applyUpdates(id: string, ids: number[], progress: Progress = () => {}): Promise<number> {
  const pack = loadPack(id)
  const updates = await packUpdates(id)
  const rows = entriesOf(id).filter((e) => ids.includes(e.id))
  const count = await moveTo(pack, rows, new Map(updates.map((u) => [u.entryId, u.versionId])), target(pack), progress)
  bump(id)
  return count
}

export async function retarget(id: string, to: Target & { loaderVersion?: string | null }, apply: boolean, progress: Progress = () => {}): Promise<PackRetargetChange[]> {
  const pack = loadPack(id)
  const rows = entriesOf(id).filter((e) => e.platform !== 'local')
  const found = await newestVersions(rows, to)
  const changes = rows.map((e) => ({ entryId: e.id, from: e.version, to: found.get(e.id)?.version ?? null }))
  if (!apply) return changes
  // shortcut: one upstream lookup per changed entry, fine for packs of a few hundred mods, batch the lookups if Modrinth rate limits bite
  await moveTo(pack, rows, new Map([...found].flatMap(([k, v]) => (v ? [[k, v.versionId]] : []))), to, progress)
  db.update(packs).set({ minecraft: to.minecraft, loader: to.loader, loaderVersion: to.loaderVersion ?? null }).where(eq(packs.id, id)).run()
  bump(id)
  return changes
}

export function updateEntries(id: string, ids: number[], patch: { enabled?: boolean; side?: 'client' | 'server' | 'both' }) {
  loadPack(id)
  if (Object.keys(patch).length) db.update(packEntries).set(patch).where(and(eq(packEntries.packId, id), inArray(packEntries.id, ids))).run()
  bump(id)
}

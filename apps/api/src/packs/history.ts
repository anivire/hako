import { AsyncLocalStorage } from 'node:async_hooks'
import { gzipSync, gunzipSync } from 'node:zlib'
import { and, desc, eq, lt } from 'drizzle-orm'
import { PACK_LOADERS, PACK_PLATFORMS, type PackChange, type PackRevision } from '@hako/shared'
import { db, now } from '../db/client'
import { type PackSnapshot, packEntries, packRevisions, packs, users } from '../db/schema'
import { badRequest } from '../lib/http'
import { projectVersions, resolveEntry } from './catalog'

type Snapshot = PackSnapshot & { state?: string; restoredFrom?: number }
type Settings = Pick<typeof packs.$inferSelect, 'name' | 'icon' | 'description' | 'minecraft' | 'loader' | 'loaderVersion'>
type State = { settings: Settings; rows: Omit<typeof packEntries.$inferSelect, 'id' | 'packId'>[] }

const KEEP = 300
const PAGE = 100

export const actor = new AsyncLocalStorage<number>()

function snapshotOf(packId: string): { revision: number; snapshot: Snapshot } | null {
  const pack = db.select().from(packs).where(eq(packs.id, packId)).get()
  if (!pack) return null
  const rows = db.select().from(packEntries).where(eq(packEntries.packId, packId)).all()
  const { name, icon, description, minecraft, loader, loaderVersion } = pack
  const state: State = {
    settings: { name, icon, description, minecraft, loader, loaderVersion },
    rows: rows.map(({ id: _id, packId: _pack, ...entry }) => entry),
  }
  return {
    revision: pack.revision,
    snapshot: {
      state: gzipSync(JSON.stringify(state), { level: 1 }).toString('base64'),
      target: `${pack.loader} ${pack.minecraft}`,
      entries: rows.map((e) => ({ key: `${e.platform}:${e.projectId}`, name: e.name, icon: e.icon, version: e.version, enabled: e.enabled, side: e.side })),
    },
  }
}

function saveRevision(packId: string, userId: number | null, restoredFrom?: number) {
  const current = snapshotOf(packId)
  if (!current) return
  if (restoredFrom) current.snapshot.restoredFrom = restoredFrom
  db.insert(packRevisions).values({ packId, revision: current.revision, userId, snapshot: current.snapshot, createdAt: now() }).run()
  const cutoff = db.select({ id: packRevisions.id }).from(packRevisions).where(eq(packRevisions.packId, packId)).orderBy(desc(packRevisions.id)).limit(1).offset(KEEP).get()
  if (cutoff) db.delete(packRevisions).where(and(eq(packRevisions.packId, packId), lt(packRevisions.id, cutoff.id + 1))).run()
}

export function recordRevision(packId: string, userId = actor.getStore() ?? null) {
  try {
    saveRevision(packId, userId)
  } catch (e) {
    console.warn(`[hako] pack ${packId}: history was not recorded: ${e instanceof Error ? e.message : e}`)
  }
}

async function legacyState(pack: typeof packs.$inferSelect, snapshot: PackSnapshot): Promise<State> {
  const [kind, minecraft] = snapshot.target.split(' ')
  const loader = PACK_LOADERS.find((value) => value === kind)
  if (!loader || !minecraft) badRequest('PACK_RESTORE_FAILED')
  const { name, icon, description } = pack
  const loaderVersion = pack.loader === loader && pack.minecraft === minecraft ? pack.loaderVersion : null
  const settings = { name, icon, description, minecraft, loader, loaderVersion }
  const current = db.select().from(packEntries).where(eq(packEntries.packId, pack.id)).all()
  const rows: State['rows'] = []
  for (const entry of snapshot.entries) {
    const [source, projectId] = entry.key.split(':')
    const platform = PACK_PLATFORMS.find((value) => value === source)
    if (!platform || !projectId) badRequest('PACK_RESTORE_FAILED')
    const existing = current.find((e) => e.platform === platform && e.projectId === projectId)
    const flags = { enabled: entry.enabled, side: entry.side, explicit: existing?.explicit ?? true, pinned: existing?.pinned ?? false, createdAt: existing?.createdAt ?? now() }
    if (existing?.version === entry.version) {
      const { id: _id, packId: _pack, ...data } = existing
      rows.push({ ...data, ...flags })
      continue
    }
    const matches = (await projectVersions(platform, projectId, settings)).filter((v) => v.version === entry.version)
    const compatible = matches.filter((v) => v.compatible)
    const version = matches.length === 1 ? matches[0] : compatible.length === 1 ? compatible[0] : null
    if (!version) badRequest('PACK_RESTORE_FAILED')
    const resolved = await resolveEntry(platform, projectId, settings, version.id)
    if (resolved.versionId !== version.id || resolved.version !== entry.version) badRequest('PACK_RESTORE_FAILED')
    rows.push({ ...resolved, ...flags })
  }
  return { settings, rows }
}

export async function restoreRevision(packId: string, revision: number, current: number) {
  const pack = db.select().from(packs).where(eq(packs.id, packId)).get()
  if (!pack || pack.revision !== current || revision >= current) badRequest('PACK_HISTORY_CHANGED')
  const lookup = (number: number) => db.select().from(packRevisions).where(and(eq(packRevisions.packId, packId), eq(packRevisions.revision, number))).get()
  const snapshot: Snapshot | undefined = lookup(revision)?.snapshot
  if (!snapshot) badRequest('PACK_RESTORE_FAILED')
  const state: State = snapshot.state
    ? JSON.parse(gunzipSync(Buffer.from(snapshot.state, 'base64')).toString())
    : await legacyState(pack, snapshot)
  db.transaction(() => {
    const previous = lookup(current)
    const latest = db.select({ revision: packs.revision }).from(packs).where(eq(packs.id, packId)).get()
    if (latest?.revision !== current) badRequest('PACK_HISTORY_CHANGED')
    if (!previous) saveRevision(packId, actor.getStore() ?? null)
    else if (!(previous.snapshot as Snapshot).state) db.update(packRevisions).set({ snapshot: snapshotOf(packId)!.snapshot }).where(eq(packRevisions.id, previous.id)).run()
    db.update(packs).set({ ...state.settings, revision: current + 1, updatedAt: now() }).where(eq(packs.id, packId)).run()
    db.delete(packEntries).where(eq(packEntries.packId, packId)).run()
    for (const row of state.rows) db.insert(packEntries).values({ ...row, packId }).run()
    saveRevision(packId, actor.getStore() ?? null, revision)
  })
}

export function diffSnapshots(before: PackSnapshot, after: PackSnapshot): PackChange[] {
  const changes: PackChange[] = []
  if (before.target !== after.target) changes.push({ kind: 'target', from: before.target, to: after.target })
  const old = new Map(before.entries.map((e) => [e.key, e]))
  const next = new Map(after.entries.map((e) => [e.key, e]))
  for (const e of after.entries) {
    const was = old.get(e.key)
    if (!was) {
      changes.push({ kind: 'added', name: e.name, icon: e.icon })
      continue
    }
    if (was.version !== e.version) changes.push({ kind: 'version', name: e.name, icon: e.icon, from: was.version, to: e.version })
    if (was.enabled !== e.enabled) changes.push({ kind: e.enabled ? 'enabled' : 'disabled', name: e.name, icon: e.icon })
    if (was.side !== e.side) changes.push({ kind: 'side', name: e.name, icon: e.icon, from: was.side, to: e.side })
  }
  for (const e of before.entries) if (!next.has(e.key)) changes.push({ kind: 'removed', name: e.name, icon: e.icon })
  return changes
}

export function packHistory(packId: string): PackRevision[] {
  const rows = db
    .select({ revision: packRevisions.revision, snapshot: packRevisions.snapshot, at: packRevisions.createdAt, user: users.username })
    .from(packRevisions)
    .leftJoin(users, eq(users.id, packRevisions.userId))
    .where(eq(packRevisions.packId, packId))
    .orderBy(desc(packRevisions.id))
    .limit(PAGE + 1)
    .all()
  return rows.slice(0, PAGE).map((row, i) => {
    const prev = rows[i + 1]
    const snapshot: Snapshot = row.snapshot
    return { legacy: !snapshot.state, restoredFrom: snapshot.restoredFrom, revision: row.revision, user: row.user, at: row.at, baseline: !prev, changes: prev ? diffSnapshots(prev.snapshot, row.snapshot) : [] }
  })
}

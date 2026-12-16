import { AsyncLocalStorage } from 'node:async_hooks'
import { and, desc, eq, lt } from 'drizzle-orm'
import type { PackChange, PackRevision } from '@hako/shared'
import { db, now } from '../db/client'
import { type PackSnapshot, packEntries, packRevisions, packs, users } from '../db/schema'

const KEEP = 300
const PAGE = 100

export const actor = new AsyncLocalStorage<number>()

function snapshotOf(packId: string): { revision: number; snapshot: PackSnapshot } | null {
  const pack = db.select().from(packs).where(eq(packs.id, packId)).get()
  if (!pack) return null
  const rows = db.select().from(packEntries).where(eq(packEntries.packId, packId)).all()
  return {
    revision: pack.revision,
    snapshot: {
      target: `${pack.loader} ${pack.minecraft}`,
      entries: rows.map((e) => ({ key: `${e.platform}:${e.projectId}`, name: e.name, icon: e.icon, version: e.version, enabled: e.enabled, side: e.side })),
    },
  }
}

export function recordRevision(packId: string, userId = actor.getStore() ?? null) {
  try {
    const current = snapshotOf(packId)
    if (!current) return
    db.insert(packRevisions).values({ packId, revision: current.revision, userId, snapshot: current.snapshot, createdAt: now() }).run()
    const cutoff = db.select({ id: packRevisions.id }).from(packRevisions).where(eq(packRevisions.packId, packId)).orderBy(desc(packRevisions.id)).limit(1).offset(KEEP).get()
    if (cutoff) db.delete(packRevisions).where(and(eq(packRevisions.packId, packId), lt(packRevisions.id, cutoff.id + 1))).run()
  } catch (e) {
    console.warn(`[hako] pack ${packId}: history was not recorded: ${e instanceof Error ? e.message : e}`)
  }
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
    return { revision: row.revision, user: row.user, at: row.at, baseline: !prev, changes: prev ? diffSnapshots(prev.snapshot, row.snapshot) : [] }
  })
}

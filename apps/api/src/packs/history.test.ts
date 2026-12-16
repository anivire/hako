import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hako-history-'))

process.env.DATABASE_PATH = path.join(process.env.DATA_DIR, 'test.db')

const { diffSnapshots, packHistory, recordRevision, restoreRevision } = await import('./history')
const { db, now, runMigrations } = await import('../db/client')
const { packs, packEntries, packRevisions } = await import('../db/schema')
const { eq } = await import('drizzle-orm')

runMigrations()

const mod = (key: string, extra: Partial<{ version: string; enabled: boolean; side: 'client' | 'server' | 'both' }> = {}) => ({ key, name: key, icon: null, version: '1', enabled: true, side: 'both' as const, ...extra })

test('diffSnapshots lists added, removed and changed entries', () => {
  const before = { target: 'fabric 1.21.1', entries: [mod('a'), mod('b'), mod('c'), mod('d')] }
  const after = { target: 'fabric 1.21.4', entries: [mod('a', { version: '2' }), mod('b', { enabled: false }), mod('c', { side: 'client' }), mod('e')] }
  assert.deepEqual(diffSnapshots(before, after), [
    { kind: 'target', from: 'fabric 1.21.1', to: 'fabric 1.21.4' },
    { kind: 'version', name: 'a', icon: null, from: '1', to: '2' },
    { kind: 'disabled', name: 'b', icon: null },
    { kind: 'side', name: 'c', icon: null, from: 'both', to: 'client' },
    { kind: 'added', name: 'e', icon: null },
    { kind: 'removed', name: 'd', icon: null },
  ])
  assert.deepEqual(diffSnapshots(after, after), [])
})

test('restore saves a reversible revision with exact versions and settings and rejects stale requests', async () => {
  const id = 'restore-test'
  const at = now()
  db.insert(packs).values({ id, name: 'Before', minecraft: '1.21.1', loader: 'fabric', loaderVersion: '0.16.9', createdAt: at, updatedAt: at }).run()
  db.insert(packEntries).values({
    packId: id, platform: 'curseforge', projectId: '123', slug: 'test', versionId: '456', type: 'mod', side: 'client',
    name: 'Test', version: '2', fileName: 'test.jar', size: 20, sha1: 'abc', enabled: false, pinned: true, explicit: false,
    gameVersions: ['1.21.1'], loaders: ['fabric'], dependencies: [], createdAt: at,
  }).run()
  recordRevision(id)
  db.delete(packEntries).where(eq(packEntries.packId, id)).run()
  db.update(packs).set({ name: 'After', loader: 'forge', loaderVersion: null, revision: 2 }).where(eq(packs.id, id)).run()
  recordRevision(id)
  const entries = () => db.select().from(packEntries).where(eq(packEntries.packId, id)).all()
  const pack = () => db.select().from(packs).where(eq(packs.id, id)).get()!
  await restoreRevision(id, 1, 2)
  assert.equal(pack().name, 'Before')
  assert.equal(pack().loaderVersion, '0.16.9')
  const [entry] = entries()
  assert.ok(entry)
  assert.equal(entry.versionId, '456')
  assert.equal(entry.enabled, false)
  assert.equal(entry.pinned, true)
  assert.equal(entry.explicit, false)
  assert.equal(packHistory(id)[0]?.restoredFrom, 1)
  await assert.rejects(restoreRevision(id, 1, 2), /PACK_HISTORY_CHANGED/)
  assert.equal(pack().revision, 3)
  await restoreRevision(id, 2, 3)
  assert.equal(pack().name, 'After')
  assert.equal(entries().length, 0)
  assert.deepEqual(packHistory(id).map((item) => item.revision), [4, 3, 2, 1])
})

test('legacy history restores its target and saves the previous state for undo', async () => {
  const id = 'legacy-test'
  const at = now()
  db.insert(packs).values({ id, name: 'Legacy', revision: 2, minecraft: '1.21.1', loader: 'fabric', createdAt: at, updatedAt: at }).run()
  for (const revision of [1, 2]) {
    db.insert(packRevisions).values({ packId: id, revision, createdAt: at, snapshot: { target: revision === 1 ? 'forge 1.20.1' : 'fabric 1.21.1', entries: [] } }).run()
  }
  await restoreRevision(id, 1, 2)
  assert.equal(db.select().from(packs).where(eq(packs.id, id)).get()?.loader, 'forge')
  assert.deepEqual(packHistory(id).map((item) => item.legacy), [false, false, true])
  await restoreRevision(id, 2, 3)
  assert.equal(db.select().from(packs).where(eq(packs.id, id)).get()?.loader, 'fabric')
})

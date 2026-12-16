import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { PackDependency, PackEntry } from '@hako/shared'

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hako-packs-'))

const dep = (projectId: string, kind: PackDependency['kind'] = 'required'): PackDependency => ({ platform: 'modrinth', projectId, slug: projectId, name: projectId, kind })
const entry = (id: number, projectId: string, extra: Partial<PackEntry> = {}): PackEntry => ({
  id,
  platform: 'modrinth',
  projectId,
  slug: projectId,
  versionId: `v${id}`,
  type: 'mod',
  side: 'both',
  name: projectId,
  version: '1',
  icon: null,
  url: null,
  fileName: `${projectId}.jar`,
  size: 10,
  sha1: `sha${id}`,
  downloadUrl: 'https://cdn.modrinth.com/x.jar',
  uploaded: false,
  enabled: true,
  pinned: false,
  explicit: true,
  gameVersions: ['1.21.1'],
  loaders: ['fabric'],
  dependencies: [],
  createdAt: '',
  ...extra,
})

test('removing a mod frees only the dependencies nothing else needs', async () => {
  const { packOrphans, requiredBy } = await import('@hako/shared')
  const list = [entry(1, 'create', { dependencies: [dep('api'), dep('flywheel')] }), entry(2, 'sodium', { dependencies: [dep('api')] }), entry(3, 'api', { explicit: false }), entry(4, 'flywheel', { explicit: false })]
  assert.deepEqual(packOrphans(list, [1]).map((e) => e.projectId), ['flywheel'])
  assert.deepEqual(packOrphans(list, [1, 2]).map((e) => e.projectId), ['api', 'flywheel'])
  assert.deepEqual(requiredBy(list, list[2]!).map((e) => e.projectId), ['create', 'sodium'])
  const crossPlatform = { ...entry(5, 'fabric-api-cf'), platform: 'curseforge' as const, slug: 'api' }
  assert.deepEqual(packOrphans([...list.slice(0, 2), crossPlatform], [2]), [])
})

test('pack problems name missing, clashing, outdated, duplicated and manual entries', async () => {
  const { packProblems } = await import('@hako/shared')
  const target = { minecraft: '1.21.1', loader: 'fabric' as const }
  const problems = packProblems(target, [
    entry(1, 'create', { dependencies: [dep('flywheel'), dep('optifine', 'incompatible')] }),
    entry(2, 'optifine'),
    entry(3, 'old', { gameVersions: ['1.20.1'] }),
    entry(4, 'forge-only', { loaders: ['forge'] }),
    entry(5, 'twin', { platform: 'curseforge', projectId: '99', slug: 'create' }),
    entry(6, 'manual', { downloadUrl: null }),
    entry(7, 'pack', { type: 'resourcepack', loaders: ['minecraft'] }),
    entry(8, 'off', { enabled: false, gameVersions: [] }),
  ])
  assert.deepEqual(
    problems.map((p) => `${p.kind}:${p.entryId}`),
    ['missing:1', 'incompatible:1', 'version:3', 'version:4', 'duplicate:5', 'manual:6'],
  )
  const quilt = packProblems({ minecraft: '1.21.1', loader: 'quilt' }, [entry(1, 'fabric-mod')])
  assert.deepEqual(quilt, [])
})

test('on NeoForge a Fabric API dependency is met by Forgified Fabric API', async () => {
  const { packProblems } = await import('@hako/shared')
  const target = { minecraft: '1.21.1', loader: 'neoforge' as const }
  const fabricMod = entry(1, 'lambdynamiclights', { loaders: ['neoforge'], dependencies: [{ platform: 'modrinth', projectId: 'P7dR8mSH', slug: 'fabric-api', name: 'Fabric API', kind: 'required' }] })
  const missing = packProblems(target, [fabricMod])
  assert.equal(missing.length, 1)
  assert.equal(missing[0]!.kind === 'missing' && missing[0]!.dependency.slug, 'forgified-fabric-api')
  assert.deepEqual(packProblems(target, [fabricMod, entry(2, 'Aqlf1Shp', { slug: 'forgified-fabric-api', loaders: ['neoforge'] })]), [])
})

test('search results from both platforms merge by slug', async () => {
  const { mergeResults } = await import('./catalog')
  const item = (platform: 'modrinth' | 'curseforge', id: string, slug: string, name = slug) => ({ platform, id, slug, name, description: '', author: '', icon: null, downloads: 0, updatedAt: null, url: `https://${platform}/${slug}`, also: [] })
  const merged = mergeResults([
    [item('modrinth', 'a', 'sodium'), item('modrinth', 'b', 'jei')],
    [item('curseforge', '1', 'sodium'), item('curseforge', '2', 'create'), item('curseforge', '3', 'other', 'JEI')],
  ])
  assert.deepEqual(merged.map((m) => `${m.platform}:${m.slug}:${m.also.length}`), ['modrinth:sodium:1', 'modrinth:jei:1', 'curseforge:create:0'])
})

test('mrpack index lists downloadable files with their sides', async () => {
  const { mrpackIndex } = await import('./export')
  const row = (e: PackEntry) => ({ ...e, packId: 'p', sha512: e.id === 1 ? 'big' : null })
  const index = mrpackIndex({ name: 'P', revision: 3, minecraft: '1.21.1', loader: 'fabric' }, '0.16.9', [
    row(entry(1, 'sodium', { side: 'client' })),
    row(entry(2, 'shaders', { type: 'shader' })),
    row(entry(3, 'manual', { downloadUrl: null })),
    row(entry(4, 'off', { enabled: false })),
  ])
  assert.deepEqual(index.dependencies, { minecraft: '1.21.1', 'fabric-loader': '0.16.9' })
  assert.deepEqual(
    index.files.map((f) => [f.path, f.env.client, f.env.server, Object.keys(f.hashes).join('+')]),
    [
      ['mods/sodium.jar', 'required', 'unsupported', 'sha1+sha512'],
      ['shaderpacks/shaders.jar', 'required', 'unsupported', 'sha1'],
    ],
  )
})

test('syncing a server places pack files, keeps foreign ones and cleans up after itself', async () => {
  const { db, runMigrations } = await import('../db/client')
  runMigrations()
  const { loadGames } = await import('../games/registry')
  loadGames()
  const { packEntries, servers, users } = await import('../db/schema')
  const { createPack, jarFile, packTree } = await import('./store')
  const { packDiff, serverOnlyMods, syncPack } = await import('./sync')
  const { serverDir } = await import('../runtime/instances')
  const user = db.insert(users).values({ username: 'u', passwordHash: 'x', role: 'admin', createdAt: '' }).returning().get()!
  const id = await createPack({ name: 'P', minecraft: '1.21.1', loader: 'fabric' }, user)
  const jar = Buffer.from('manual jar')
  const sha1 = createHash('sha1').update(jar).digest('hex')
  fs.mkdirSync(path.dirname(jarFile(id, sha1)), { recursive: true })
  fs.writeFileSync(jarFile(id, sha1), jar)
  const base = { packId: id, platform: 'curseforge' as const, versionId: '1', version: '1', icon: null, url: null, size: jar.length, sha512: null, downloadUrl: null, explicit: true, gameVersions: ['1.21.1'], loaders: ['fabric'], dependencies: [], createdAt: '' }
  db.insert(packEntries).values({ ...base, projectId: '1', slug: 'a', type: 'mod', side: 'server', name: 'A', fileName: 'a.jar', sha1 }).run()
  db.insert(packEntries).values({ ...base, projectId: '2', slug: 'b', type: 'mod', side: 'client', name: 'B', fileName: 'b.jar', sha1 }).run()
  fs.mkdirSync(path.join(packTree(id), 'overrides/config'), { recursive: true })
  fs.writeFileSync(path.join(packTree(id), 'overrides/config/x.toml'), 'a = 1')
  const server = db.insert(servers).values({ id: 'mc1', name: 'm', game: 'minecraft', memory: 4096, variables: { KIND: 'core', TYPE: 'FABRIC' }, ownerId: user.id, createdAt: '' }).returning().get()!
  const dir = serverDir('mc1')
  fs.mkdirSync(path.join(dir, 'mods'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'mods/mine.jar'), 'mine')
  assert.deepEqual(await packDiff(server, id), { added: ['A', 'B'], updated: [], removed: [], overrides: 2, manual: [] })
  assert.deepEqual(await syncPack(server, id), { skipped: [] })
  assert.equal(fs.readFileSync(path.join(dir, 'mods/a.jar'), 'utf8'), 'manual jar')
  assert.equal(fs.readFileSync(path.join(dir, 'client/mods/b.jar'), 'utf8'), 'manual jar')
  assert.equal(fs.readFileSync(path.join(dir, 'client/config/x.toml'), 'utf8'), 'a = 1')
  assert.deepEqual([...(await serverOnlyMods(server))], ['mods/a.jar'])
  fs.writeFileSync(path.join(dir, 'config/x.toml'), 'edited on the server')
  assert.deepEqual(await packDiff(server, id), { added: [], updated: [], removed: [], overrides: 0, manual: [] })
  db.delete(packEntries).run()
  fs.rmSync(path.join(packTree(id), 'overrides/config/x.toml'))
  await syncPack(server, id)
  assert.equal(fs.existsSync(path.join(dir, 'mods/a.jar')), false)
  assert.equal(fs.existsSync(path.join(dir, 'mods/mine.jar')), true)
  assert.equal(fs.readFileSync(path.join(dir, 'config/x.toml'), 'utf8'), 'edited on the server')
  assert.equal(fs.existsSync(path.join(dir, 'client/config/x.toml')), false)
})

test('importing a server turns its mods into a pack and keeps the rest as overrides', async () => {
  const { db, runMigrations } = await import('../db/client')
  runMigrations()
  const { servers, users } = await import('../db/schema')
  const { entriesOf, packTree } = await import('./store')
  const { importServer } = await import('./import')
  const { packDiff, syncPack } = await import('./sync')
  const { serverDir } = await import('../runtime/instances')
  const { loadGames } = await import('../games/registry')
  loadGames()
  const user = db.insert(users).values({ username: 'importer', passwordHash: 'x', role: 'user', createdAt: '' }).returning().get()!
  const server = db.insert(servers).values({ id: 'imp1', name: 'Old', game: 'minecraft', memory: 4096, variables: { KIND: 'core', TYPE: 'FABRIC' }, ownerId: user.id, createdAt: '' }).returning().get()!
  const dir = serverDir('imp1')
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), text)
  }
  write('mods/api-renamed.jar', 'api')
  write('mods/unknown.jar', 'unknown')
  write('client/mods/zoom.jar', 'zoom')
  write('config/api.toml', 'x = 1')
  write('client/options.txt', 'fov:90')
  const sha = (text: string) => createHash('sha1').update(text).digest('hex')
  const resolved = (projectId: string, fileName: string, text: string, deps: PackDependency[] = []) => ({ platform: 'modrinth' as const, projectId, slug: projectId, versionId: `v-${projectId}`, type: 'mod' as const, side: 'both' as const, name: projectId, version: '1', icon: null, url: null, fileName, size: text.length, sha1: sha(text), sha512: null, downloadUrl: 'https://cdn.modrinth.com/never', gameVersions: ['1.21.1'], loaders: ['fabric'], dependencies: deps })
  const id = await importServer(server, user, { loader: 'fabric', minecraft: '1.21.1' }, async () => new Map([[sha('api'), resolved('api', 'api.jar', 'api')], [sha('zoom'), resolved('zoom', 'zoom.jar', 'zoom', [dep('api')])]]))
  assert.deepEqual(entriesOf(id).map((e) => `${e.name}:${e.side}:${e.explicit}`).sort(), ['api:both:false', 'unknown:server:true', 'zoom:client:true'])
  assert.equal(fs.readFileSync(path.join(dir, 'mods/api.jar'), 'utf8'), 'api')
  const local = entriesOf(id).find((e) => e.platform === 'local')!
  assert.equal(local.sha1, sha('unknown'))
  assert.equal(fs.readFileSync((await import('./store')).jarFile(id, local.sha1), 'utf8'), 'unknown')
  assert.equal(fs.readFileSync(path.join(packTree(id), 'server-overrides/config/api.toml'), 'utf8'), 'x = 1')
  assert.equal(fs.readFileSync(path.join(packTree(id), 'client-overrides/options.txt'), 'utf8'), 'fov:90')
  assert.deepEqual((await packDiff(server, id)).added.length, 0)
  await syncPack(server, id)
  assert.deepEqual(await packDiff(server, id), { added: [], updated: [], removed: [], overrides: 0, manual: [] })
  assert.equal(fs.readFileSync(path.join(dir, 'mods/unknown.jar'), 'utf8'), 'unknown')
})

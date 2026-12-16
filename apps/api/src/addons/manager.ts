import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { AddonEntry, AddonSourceInfo, AddonUpdate, AddonsOverview, ModpackStatus, PackStats } from '@hako/shared'
import { interpolate, serverGame } from '../games/registry'
import { badRequest, fetchJson, notFound } from '../lib/http'
import type { ServerRow } from '../runtime/instances'
import { resolveInside } from '../services/files'
import { type ModpackClient, type PackFile, modpackClient, uploadedMrpack } from './client-pack'
import { download } from './download'
import { curseforge } from './curseforge'
import { gameVersion, modrinth } from './modrinth'
import { thunderstore } from './thunderstore'
import type { AddonContext, AddonSource, IdentifiedFile, ManagedSource } from './types'
import { workshop } from './workshop'
import { readManifest, serverOnlyMods } from '../packs/sync'
import { eq } from 'drizzle-orm'
import { db } from '../db/client'
import { packEntries } from '../db/schema'

const SOURCES: AddonSource[] = [modrinth, curseforge]
const MANAGED: ManagedSource[] = [thunderstore, workshop]

function managed(server: ServerRow): { source: ManagedSource; ctx: AddonContext } | null {
  const game = serverGame(server)
  const vars = { ...server.variables, SERVER_ID: server.id, SERVER_NAME: server.name }
  for (const a of game?.addons ?? []) {
    const source = MANAGED.find((s) => s.id === a.source)
    if (source) return { source, ctx: { params: Object.fromEntries(Object.entries(a.params).map(([k, v]) => [k, interpolate(v, vars)])) } }
  }
  return null
}
const DISABLED = '.disabled'
const CLIENT_DIR = 'client'
const SCAN_DIRS = ['mods', 'plugins', 'client/mods']
const hashes = new Map<string, { key: string; sha1: string }>()

interface ScannedFile {
  path: string
  fileName: string
  size: number
  enabled: boolean
  sha1: string
  mtime: number
}

interface Prepared {
  source: AddonSource
  ctx: AddonContext
  available: boolean
}

function configured(server: ServerRow): Prepared[] {
  const game = serverGame(server)
  if (!game) return []
  const vars = { ...server.variables, SERVER_ID: server.id, SERVER_NAME: server.name }
  return game.addons.flatMap((a) => {
    const source = SOURCES.find((s) => s.id === a.source)
    if (!source) return []
    const params = Object.fromEntries(Object.entries(a.params).map(([k, v]) => [k, interpolate(v, vars)]))
    const ctx = { params: linked(server) ? { ...params, loader: '', gameVersion: '' } : params }
    return [{ source, ctx, available: source.available(ctx) }]
  })
}

const UNLINKABLE = ['fabric', 'quilt', 'forge', 'neoforge']

export function addonKind(server: ServerRow): 'mods' | 'plugins' | null {
  if (!serverGame(server)?.addons.length) return null
  if (managed(server) || linked(server)) return 'mods'
  return configured(server).map((p) => p.source.kind(p.ctx)).find(Boolean) ?? null
}

function linked(server: ServerRow) {
  return server.variables.KIND === 'modpack'
}

async function sha1(file: string, size: number, mtime: number): Promise<string> {
  const key = `${size}:${mtime}`
  const hit = hashes.get(file)
  if (hit?.key === key) return hit.sha1
  const value = createHash('sha1').update(await fs.readFile(file)).digest('hex')
  hashes.set(file, { key, sha1: value })
  return value
}

async function scan(server: ServerRow, dirs: string[]): Promise<ScannedFile[]> {
  const out: ScannedFile[] = []
  for (const dir of new Set(dirs)) {
    const full = await resolveInside(server.id, dir)
    const entries = await fs.readdir(full, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (!e.isFile() || !/\.jar(\.disabled)?$/i.test(e.name)) continue
      const file = path.join(full, e.name)
      const stat = await fs.stat(file)
      const enabled = !e.name.endsWith(DISABLED)
      out.push({ path: path.posix.join(dir, e.name), fileName: enabled ? e.name : e.name.slice(0, -DISABLED.length), size: stat.size, enabled, mtime: stat.mtimeMs, sha1: await sha1(file, stat.size, stat.mtimeMs) })
    }
  }
  return out.sort((a, b) => a.fileName.localeCompare(b.fileName))
}

async function load(server: ServerRow) {
  const prepared = configured(server)
  const files = await scan(server, [...SCAN_DIRS, ...prepared.flatMap((p) => p.source.dir(p.ctx) ?? [])])
  const known = new Map<string, { source: AddonSource; info: IdentifiedFile; pack?: boolean }>()
  const manifest = server.packId ? await readManifest(server) : null
  const placed = new Map<string, { sha1: string; name?: string; side?: AddonEntry['side']; key?: string }>()
  if (manifest && manifest.packId === server.packId) {
    for (const file of manifest.overrides ?? []) placed.set(file.path, file)
    for (const file of manifest.files) placed.set(file.path, file)
  }
  if (server.packId) {
    for (const e of db.select().from(packEntries).where(eq(packEntries.packId, server.packId)).all()) {
      const source = SOURCES.find((s) => s.id === e.platform)
      if (source) known.set(e.sha1, { source, pack: true, info: { projectId: e.projectId, versionId: e.versionId, version: e.version, name: e.name, icon: e.icon, url: e.url, loaders: e.loaders, gameVersions: e.gameVersions } })
    }
  }
  for (const p of prepared) {
    const found = await p.source.identify(files.map((f) => f.sha1)).catch(() => new Map<string, IdentifiedFile>())
    for (const [hash, info] of found) if (!known.has(hash)) known.set(hash, { source: p.source, info })
    if (!p.available) {
      const inferred = p.source.infer([...found.values()])
      if (inferred) {
        p.ctx = { params: { ...p.ctx.params, ...inferred } }
        p.available = p.source.available(p.ctx)
      }
    }
  }
  const synced = new Map(files.flatMap((file) => {
    const item = placed.get(file.enabled ? file.path : file.path.slice(0, -DISABLED.length))
    return item && item.sha1 === file.sha1 ? [[file.path, item] as const] : []
  }))
  return { prepared: prepared.filter((p) => p.available), files, known, synced }
}

export async function addonTarget(server: ServerRow): Promise<{ loader: string; minecraft: string } | null> {
  const ctx = (await load(server)).prepared[0]?.ctx
  return ctx?.params.loader ? { loader: ctx.params.loader.toLowerCase(), minecraft: await gameVersion(ctx) } : null
}

export async function addonsOverview(server: ServerRow): Promise<AddonsOverview> {
  const m = managed(server)
  if (m) return { sources: [{ id: m.source.id, name: m.source.name, versions: false, updates: m.source.updatable }], entries: await m.source.list(server, m.ctx), modpack: false, pack: false, shared: null, loader: null, gameVersion: null }
  const { prepared, files, known, synced } = await load(server)
  const entries: AddonEntry[] = files.map((f) => {
    const k = known.get(f.sha1)
    const item = synced.get(f.path)
    const [platform, projectId] = item?.key?.split(':') ?? []
    const local = platform === 'local'
    return {
      fromPack: Boolean(item || k?.pack),
      side: item?.side,
      path: f.path,
      fileName: f.fileName,
      size: f.size,
      enabled: f.enabled,
      source: local ? null : platform ?? k?.source.id ?? null,
      projectId: local ? null : projectId ?? k?.info.projectId ?? null,
      versionId: k?.info.versionId ?? null,
      name: item?.name ?? k?.info.name ?? f.fileName.replace(/\.jar$/i, ''),
      version: k?.info.version ?? null,
      icon: k?.info.icon ?? null,
      url: platform && platform !== k?.source.id ? null : k?.info.url ?? null,
      addedAt: new Date(f.mtime).toISOString(),
    }
  })
  const pack = (server.variables.PACK_SHARE || linked(server)) && packable(server) ? await packFiles(server).catch(() => null) : null
  if (pack) entries.push(...(await withSides(server, pack, files, entries)))
  const first = prepared[0]
  return {
    sources: [
      ...prepared.map((p) => ({ id: p.source.id, name: p.source.name, versions: true, updates: true }) satisfies AddonSourceInfo),
      ...configured(server).flatMap((p) => {
        const missing = p.available ? null : p.source.missing?.(p.ctx)
        return missing && !prepared.some((x) => x.source === p.source) ? [{ id: p.source.id, name: p.source.name, versions: true, updates: false, missing } satisfies AddonSourceInfo] : []
      }),
    ],
    entries,
    modpack: linked(server),
    pack: packable(server),
    shared: server.variables.PACK_SHARE && pack ? packStats(pack.files) : null,
    loader: first?.ctx.params.loader ?? null,
    gameVersion: first ? await gameVersion(first.ctx).catch(() => first.ctx.params.gameVersion ?? null) : null,
  }
}

export function packable(server: ServerRow): boolean {
  return !managed(server) && addonKind(server) === 'mods' && Boolean(serverGame(server)?.variables.some((v) => v.key === 'PACK_SHARE'))
}

const PLAYER_DIRS = ['resourcepacks', 'shaderpacks']

async function addTree(out: Map<string, PackFile>, root: string, prefix = '') {
  for (const e of await fs.readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (!e.isFile() || e.name.endsWith(DISABLED)) continue
    const file = path.join(e.parentPath, e.name)
    const rel = prefix + path.relative(root, file).split(path.sep).join('/')
    const stat = await fs.stat(file)
    out.set(rel, { path: rel, file, size: stat.size, sha1: await sha1(file, stat.size, stat.mtimeMs) })
  }
}

export interface PackContents {
  files: PackFile[]
  minecraft: string | null
  loader: string | null
  loaderVersion: string | null
}

export async function packFiles(server: ServerRow): Promise<PackContents> {
  if (!packable(server)) notFound('PACK_UNSUPPORTED')
  const out = new Map<string, PackFile>()
  const modpack = linked(server) ? await modpackClient(server) : null
  let base: Omit<PackContents, 'files'>
  if (modpack) {
    for (const f of modpack.files) out.set(f.path, f)
    for (const dir of modpack.dirs) await addTree(out, dir)
    base = { minecraft: modpack.minecraft, loader: modpack.loader, loaderVersion: modpack.loaderVersion }
  } else {
    const { prepared, files } = await load(server)
    const serverOnly = await serverOnlyMods(server)
    for (const f of files) if (f.enabled && f.path.startsWith('mods/') && !serverOnly.has(f.path)) out.set(f.path, { path: f.path, file: await resolveInside(server.id, f.path, false), sha1: f.sha1 })
    for (const dir of PLAYER_DIRS) await addTree(out, await resolveInside(server.id, dir, false), `${dir}/`)
    const ctx = prepared[0]?.ctx
    base = { minecraft: ctx?.params.gameVersion ? await gameVersion(ctx) : null, loader: ctx?.params.loader?.toLowerCase() || null, loaderVersion: null }
  }
  await addTree(out, await resolveInside(server.id, CLIENT_DIR, false))
  return { ...base, files: [...out.values()].sort((a, b) => a.path.localeCompare(b.path)) }
}

const CONFIG_DIRS = ['config/', 'defaultconfigs/']

export function packStats(files: PackFile[]): PackStats {
  const stats: PackStats = { mods: 0, resourcepacks: 0, shaderpacks: 0, configs: 0, other: 0, size: 0 }
  for (const f of files) {
    stats.size += f.size ?? 0
    if (f.path.startsWith('mods/') && f.path.endsWith('.jar')) stats.mods++
    else if (f.path.startsWith('resourcepacks/')) stats.resourcepacks++
    else if (f.path.startsWith('shaderpacks/')) stats.shaderpacks++
    else if (CONFIG_DIRS.some((d) => f.path.startsWith(d)) || !f.path.includes('/')) stats.configs++
    else stats.other++
  }
  return stats
}

async function withSides(server: ServerRow, pack: PackContents, files: ScannedFile[], entries: AddonEntry[]): Promise<AddonEntry[]> {
  const isMod = (f: PackFile) => f.path.startsWith('mods/') && f.path.endsWith('.jar')
  const forPlayers = new Set(pack.files.filter(isMod).map((f) => f.sha1))
  const mods = pack.files.filter(isMod)
  const bySha = new Map(files.map((f) => [f.path, f.sha1]))
  for (const e of entries) e.side = e.path.startsWith(`${CLIENT_DIR}/`) ? 'client' : forPlayers.has(bySha.get(e.path)!) ? 'both' : 'server'
  const present = new Set(files.map((f) => f.sha1))
  const installed = files.some((f) => !f.path.startsWith(`${CLIENT_DIR}/`))
  const extra = mods.filter((f) => !present.has(f.sha1))
  const known = new Map<string, IdentifiedFile & { source: string }>()
  for (const p of configured(server)) for (const [hash, info] of await p.source.identify(extra.map((f) => f.sha1)).catch(() => new Map<string, IdentifiedFile>())) if (!known.has(hash)) known.set(hash, { ...info, source: p.source.id })
  return extra.map((f) => {
    const info = known.get(f.sha1)
    const fileName = f.path.slice(f.path.lastIndexOf('/') + 1)
    return { path: f.path, fileName, size: f.size ?? 0, enabled: true, source: info?.source ?? null, projectId: info?.projectId ?? null, versionId: info?.versionId ?? null, name: info?.name ?? fileName.replace(/\.jar$/i, ''), version: info?.version ?? null, icon: info?.icon ?? null, url: info?.url ?? null, side: f.client === false ? 'server' : f.server === false || installed ? 'client' : 'both' }
  })
}

export async function addonSource(server: ServerRow, id: string): Promise<{ source: Pick<ManagedSource, 'search' | 'versions'>; ctx: AddonContext }> {
  const m = managed(server)
  if (m) return m.source.id === id ? m : badRequest('ADDONS_UNSUPPORTED')
  const found = (await load(server)).prepared.find((p) => p.source.id === id)
  if (!found) badRequest('ADDONS_UNSUPPORTED')
  return found
}

export async function addonUpdates(server: ServerRow): Promise<AddonUpdate[]> {
  if (server.packId) return []
  const m = managed(server)
  if (m) return m.source.checkUpdates(server, m.ctx)
  const { prepared, files, known } = await load(server)
  const out: AddonUpdate[] = []
  for (const p of prepared) {
    const mine = files.filter((f) => known.get(f.sha1)?.source === p.source)
    const latest = await p.source.latest(p.ctx, mine.map((f) => f.sha1))
    for (const f of mine) {
      const next = latest.get(f.sha1)
      if (next && next.versionId !== known.get(f.sha1)!.info.versionId) out.push({ path: f.path, ...next })
    }
  }
  return out
}


async function writeAddon(server: ServerRow, source: AddonSource, ctx: AddonContext, projectId: string, versionId?: string) {
  const resolved = await source.resolve(ctx, projectId, versionId)
  if (!/^[\w.+\-() ]+$/.test(resolved.fileName)) badRequest('ADDON_DOWNLOAD_FAILED')
  const target = await resolveInside(server.id, path.posix.join(resolved.dir, resolved.fileName), false)
  const data = await download(resolved.url, resolved.sha1)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, data)
  return { resolved, path: path.posix.join(resolved.dir, resolved.fileName) }
}

export async function installAddon(server: ServerRow, sourceId: string, projectId: string, versionId?: string): Promise<string[]> {
  if (server.packId || linked(server)) badRequest('MODPACK_LINKED')
  const m = managed(server)
  if (m) return m.source.id === sourceId ? m.source.install(server, m.ctx, projectId) : badRequest('ADDONS_UNSUPPORTED')
  const { prepared, files, known } = await load(server)
  const p = prepared.find((x) => x.source.id === sourceId)
  if (!p) badRequest('ADDONS_UNSUPPORTED')
  const present = new Set(files.flatMap((f) => {
    const match = known.get(f.sha1)
    return match?.source === p.source ? [match.info.projectId] : []
  }))
  const installed: string[] = []
  const queue: { projectId: string; versionId?: string }[] = [{ projectId, versionId }]
  while (queue.length) {
    const next = queue.shift()!
    if (next.projectId !== projectId && present.has(next.projectId)) continue
    try {
      const { resolved, path: written } = await writeAddon(server, p.source, p.ctx, next.projectId, next.versionId)
      for (const file of files) {
        const match = known.get(file.sha1)
        if (match?.source !== p.source || match.info.projectId !== next.projectId || file.path === written) continue
        await fs.rm(await resolveInside(server.id, file.path, false), { force: true })
      }
      present.add(next.projectId)
      installed.push(resolved.name)
      for (const dep of resolved.dependencies) if (!present.has(dep)) queue.push({ projectId: dep })
    } catch (e) {
      if (next.projectId === projectId) throw e
      console.warn(`[hako] dependency ${next.projectId} of ${projectId} was not installed: ${e instanceof Error ? e.message : e}`)
    }
  }
  return installed
}

export async function updateAddons(server: ServerRow, paths: string[]): Promise<number> {
  if (server.packId || linked(server)) badRequest('MODPACK_LINKED')
  const m = managed(server)
  if (m) return m.source.update(server, m.ctx, paths)
  const updates = new Map((await addonUpdates(server)).map((u) => [u.path, u]))
  const { prepared, files, known } = await load(server)
  let count = 0
  for (const target of paths) {
    const update = updates.get(target)
    const file = files.find((f) => f.path === target)
    const k = file && known.get(file.sha1)
    const p = k && prepared.find((x) => x.source === k.source)
    if (!update || !file || !k || !p) continue
    const { path: written } = await writeAddon(server, p.source, p.ctx, k.info.projectId, update.versionId)
    if (written !== file.path) await fs.rm(await resolveInside(server.id, file.path, false), { force: true })
    if (!file.enabled) await fs.rename(await resolveInside(server.id, written, false), await resolveInside(server.id, written + DISABLED, false))
    count += 1
  }
  return count
}

function addonPath(relative: string) {
  const normalized = path.posix.normalize(relative)
  if (!SCAN_DIRS.some((d) => normalized.startsWith(`${d}/`)) || !/\.jar(\.disabled)?$/i.test(normalized)) notFound('ADDON_NOT_FOUND')
  return normalized
}

export async function setAddonEnabled(server: ServerRow, relative: string, enabled: boolean) {
  if (server.packId || linked(server)) badRequest('MODPACK_LINKED')
  const m = managed(server)
  if (m) return m.source.setEnabled(server, m.ctx, relative, enabled)
  const current = addonPath(relative)
  const isEnabled = !current.endsWith(DISABLED)
  if (isEnabled === enabled) return
  const next = enabled ? current.slice(0, -DISABLED.length) : current + DISABLED
  await fs.rename(await resolveInside(server.id, current, false), await resolveInside(server.id, next, false)).catch(() => notFound('ADDON_NOT_FOUND'))
}

export async function removeAddon(server: ServerRow, relative: string) {
  if (server.packId || linked(server)) badRequest('MODPACK_LINKED')
  const m = managed(server)
  if (m) return m.source.remove(server, m.ctx, relative)
  await fs.rm(await resolveInside(server.id, addonPath(relative), false), { force: true })
}

async function readEnv(server: ServerRow, file: string): Promise<Record<string, string>> {
  const text = await fs.readFile(await resolveInside(server.id, file, false), 'utf8').catch(() => '')
  return Object.fromEntries([...text.matchAll(/^([A-Z_]+)="?(.*?)"?$/gm)].map((m) => [m[1]!, m[2]!]))
}

export async function modpackStatus(server: ServerRow): Promise<ModpackStatus | null> {
  if (!linked(server)) return null
  const onServer = (await scan(server, [...SCAN_DIRS, ...configured(server).flatMap((p) => p.source.dir(p.ctx) ?? [])])).some((f) => !f.path.startsWith(`${CLIENT_DIR}/`))
  if (uploadedMrpack(server)) {
    const pack = await modpackClient(server)
    return { name: pack?.name || server.name, icon: server.icon, url: null, current: pack?.version || null, latest: null, pinned: false, local: true, installed: onServer }
  }
  const installed = { ...(await readEnv(server, '.install-curseforge.env')), ...(await readEnv(server, '.install-modrinth.env')) }
  const base: ModpackStatus = { name: installed.MODPACK_NAME ?? null, icon: null, url: null, current: installed.MODPACK_VERSION ?? null, latest: null, pinned: Boolean(server.variables.MODRINTH_VERSION || server.variables.CF_FILE_ID), installed: onServer }
  const slug = server.variables.MODRINTH_MODPACK
  if (!slug || server.variables.PLATFORM !== 'MODRINTH') return base
  try {
    const project = await fetchJson<{ title: string; slug: string; icon_url: string | null }>(`https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}`)
    const versions = await fetchJson<{ version_number: string; version_type: string }[]>(`https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}/version`)
    const latest = versions.find((v) => v.version_type === 'release') ?? versions[0]
    return { ...base, name: project.title, icon: project.icon_url, url: `https://modrinth.com/modpack/${project.slug}`, latest: latest?.version_number ?? null }
  } catch {
    return base
  }
}

async function keepClientSide(server: ServerRow, pack: ModpackClient) {
  for (const f of pack.files) {
    if (f.server !== false || f.client === false || !f.url) continue
    const target = await resolveInside(server.id, `${CLIENT_DIR}/${f.path}`, false)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, await download(f.url, f.sha1))
  }
  const root = await resolveInside(server.id, CLIENT_DIR, false)
  for (const dir of pack.dirs) {
    await fs.cp(dir, root, {
      recursive: true,
      force: true,
      filter: async (src) => {
        const rel = path.relative(dir, src).split(path.sep).join('/')
        if (!rel.startsWith('mods/')) return true
        return !(await fs.stat(await resolveInside(server.id, rel, false)).catch(() => null))
      },
    })
  }
}

export async function unlinkModpack(server: ServerRow): Promise<Record<string, string>> {
  if (!linked(server)) badRequest('MODPACK_NOT_LINKED')
  const { prepared, files } = await load(server)
  if (!files.some((f) => !f.path.startsWith(`${CLIENT_DIR}/`))) badRequest('MODPACK_NOT_INSTALLED')
  const pack = await modpackClient(server)
  const loader = pack?.loader ?? prepared[0]?.ctx.params.loader
  const version = pack?.minecraft ?? prepared[0]?.ctx.params.gameVersion
  if (!loader || !version || !UNLINKABLE.includes(loader)) badRequest('MODPACK_UNKNOWN')
  if (pack) await keepClientSide(server, pack)
  return { KIND: 'core', TYPE: loader.toUpperCase(), VERSION: version }
}

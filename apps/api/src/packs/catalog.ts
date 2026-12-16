import type { PackCategory, PackDependency, PackEntryType, PackLoader, PackPlatform, PackProject, PackProjectDetails, PackSearchResult, PackSide, PackSort, PackVersion } from '@hako/shared'
import { acceptedLoaders, versionFits } from '@hako/shared'
import { cf } from '../addons/curseforge'
import { HTTPException } from 'hono/http-exception'
import { env } from '../env'
import { badRequest } from '../lib/http'
import { cachedJson } from '../options'
import { curseforgeKey } from '../services/settings'

export interface Target {
  minecraft: string
  loader: PackLoader
}

export interface ResolvedEntry {
  platform: PackPlatform
  projectId: string
  slug: string
  versionId: string
  type: PackEntryType
  side: PackSide
  name: string
  version: string
  icon: string | null
  url: string | null
  fileName: string
  size: number
  sha1: string
  sha512: string | null
  downloadUrl: string | null
  gameVersions: string[]
  loaders: string[]
  dependencies: PackDependency[]
}

const MR = 'https://api.modrinth.com/v2'
const PAGE = 20
const CF_CLASSES: Record<PackEntryType, number> = { mod: 6, resourcepack: 12, shader: 6552, datapack: 6945 }
const CF_LOADERS: Record<PackLoader, number> = { forge: 1, fabric: 4, quilt: 4, neoforge: 6 }
const CF_SORT: Record<PackSort, string> = { relevance: '2', downloads: '6', updated: '3', newest: '11' }
const CF_CHANNEL = { 1: 'release', 2: 'beta', 3: 'alpha' } as const
const LOADER_NAMES = ['forge', 'fabric', 'quilt', 'neoforge']

interface MrHit {
  project_id: string
  slug: string
  title: string
  description: string
  author: string
  icon_url: string | null
  downloads: number
  date_modified: string
  project_type: string
}

interface MrProject {
  id: string
  slug: string
  title: string
  description: string
  body: string
  icon_url: string | null
  project_type: string
  client_side: string
  server_side: string
  downloads: number
  updated: string
  license: { id: string; name: string } | null
  categories: string[]
  gallery: { url: string; raw_url?: string; title: string | null; description: string | null; featured: boolean }[]
  source_url: string | null
  issues_url: string | null
  wiki_url: string | null
  discord_url: string | null
  donation_urls: { url: string }[] | null
}

interface MrVersion {
  id: string
  project_id: string
  name: string
  version_number: string
  version_type: 'release' | 'beta' | 'alpha'
  game_versions: string[]
  loaders: string[]
  date_published: string
  changelog: string | null
  files: { url: string; filename: string; primary: boolean; size: number; hashes: { sha1?: string; sha512?: string } }[]
  dependencies: { project_id: string | null; version_id: string | null; dependency_type: string }[]
}

interface CfMod {
  id: number
  slug: string
  name: string
  summary: string
  classId: number
  downloadCount: number
  dateModified: string
  logo: { thumbnailUrl: string } | null
  links: { websiteUrl: string | null; wikiUrl: string | null; issuesUrl: string | null; sourceUrl: string | null }
  authors: { id: number; name: string }[]
  categories: { name: string }[]
  screenshots: { title: string | null; description: string | null; url: string; thumbnailUrl: string }[]
}

interface CfFile {
  id: number
  modId: number
  displayName: string
  fileName: string
  releaseType: 1 | 2 | 3
  fileDate: string
  fileLength: number
  downloadUrl: string | null
  gameVersions: string[]
  hashes: { value: string; algo: number }[]
  dependencies: { modId: number; relationType: number }[]
  fileFingerprint: number
}

const MR_GAP = 220
let nextSlot = 0
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function mrRequest<T>(url: string, body?: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const at = Math.max(Date.now(), nextSlot)
    nextSlot = at + MR_GAP
    if (at > Date.now()) await sleep(at - Date.now())
    const res = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'User-Agent': env.userAgent, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) }).catch(() => null)
    if (res?.status === 429 && attempt < 3) {
      await sleep(Math.min(60, Number(res.headers.get('x-ratelimit-reset')) || 5) * 1000)
      continue
    }
    if (!res?.ok) throw new HTTPException(502, { message: 'UPSTREAM_FAILED' })
    return (await res.json()) as T
  }
}

const mr = <T>(path: string) => cachedJson<T>(`${MR}${path}`, (url) => mrRequest<T>(url))
const cfGet = <T>(path: string) => cachedJson<T>(path, (p) => cf<T>(p))

function mrType(projectType: string): PackEntryType {
  if (projectType === 'mod' || projectType === 'resourcepack' || projectType === 'shader' || projectType === 'datapack') return projectType
  badRequest('PACK_TYPE_UNSUPPORTED')
}

function cfType(classId: number): PackEntryType {
  const found = (Object.entries(CF_CLASSES) as [PackEntryType, number][]).find(([, id]) => id === classId)
  if (!found) badRequest('PACK_TYPE_UNSUPPORTED')
  return found[0]
}

function mrSide(type: PackEntryType, p: { client_side: string; server_side: string }): PackSide {
  if (type === 'resourcepack' || type === 'shader') return 'client'
  if (type === 'datapack') return 'server'
  return p.server_side === 'unsupported' ? 'client' : p.client_side === 'unsupported' ? 'server' : 'both'
}

function cfSide(type: PackEntryType): PackSide {
  return type === 'resourcepack' || type === 'shader' ? 'client' : type === 'datapack' ? 'server' : 'both'
}

const cfUrl = (m: CfMod) => m.links.websiteUrl ?? `https://www.curseforge.com/minecraft/${m.slug}`
const cfSha1 = (f: CfFile) => f.hashes.find((h) => h.algo === 1)?.value ?? ''
const cfLoaders = (f: CfFile) => f.gameVersions.map((v) => v.toLowerCase()).filter((v) => LOADER_NAMES.includes(v))
const cfGameVersions = (f: CfFile) => f.gameVersions.filter((v) => /^\d/.test(v))

async function mrSearch(target: Target, o: SearchOptions): Promise<{ items: PackProject[]; more: boolean }> {
  const facets = [[`project_type:${o.type}`]]
  if (o.type === 'mod') facets.push(acceptedLoaders(target.loader).map((l) => `categories:${l}`))
  if (o.compatible) facets.push([`versions:${target.minecraft}`])
  if (o.author) facets.push([`author:${o.author}`])
  if (o.category) facets.push([`categories:${o.category}`])
  const index = o.sort === 'relevance' && !o.q ? 'downloads' : o.sort
  const q = new URLSearchParams({ query: o.q, facets: JSON.stringify(facets), offset: String(o.page * PAGE), limit: String(PAGE), index })
  const res = await mr<{ hits: MrHit[]; total_hits: number }>(`/search?${q}`)
  return {
    more: (o.page + 1) * PAGE < res.total_hits,
    items: res.hits.map((h) => ({ platform: 'modrinth', id: h.project_id, slug: h.slug, name: h.title, description: h.description, author: h.author, authorId: h.author, icon: h.icon_url || null, downloads: h.downloads, updatedAt: h.date_modified, url: `https://modrinth.com/${h.project_type}/${h.slug}`, also: [] })),
  }
}

async function cfCategoryId(type: PackEntryType, category: string): Promise<number | null> {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '')
  const list = await cfGet<{ id: number; name: string; slug: string }[]>(`/categories?gameId=432&classId=${CF_CLASSES[type]}`)
  return list.find((c) => norm(c.slug).includes(norm(category)) || norm(c.name).includes(norm(category)))?.id ?? null
}

async function cfSearch(target: Target, o: SearchOptions): Promise<{ items: PackProject[]; more: boolean }> {
  const index = o.page * PAGE
  if (index >= 10_000) return { items: [], more: false }
  const q = new URLSearchParams({ gameId: '432', classId: String(CF_CLASSES[o.type]), sortField: CF_SORT[o.sort], sortOrder: 'desc', index: String(index), pageSize: String(PAGE) })
  if (o.q) q.set('searchFilter', o.q)
  if (o.author) q.set('authorId', o.author)
  if (o.type === 'mod') q.set('modLoaderType', String(CF_LOADERS[target.loader]))
  if (o.compatible) q.set('gameVersion', target.minecraft)
  if (o.category) {
    const id = await cfCategoryId(o.type, o.category)
    if (!id) return { items: [], more: false }
    q.set('categoryId', String(id))
  }
  const data = await cfGet<CfMod[]>(`/mods/search?${q}`).catch((e: unknown) => {
    if (e instanceof HTTPException && e.message === 'CURSEFORGE_KEY_INVALID') badRequest('CURSEFORGE_SEARCH_DENIED')
    throw e
  })
  return {
    more: data.length === PAGE && index + PAGE < 10_000,
    items: data.map((m) => ({ platform: 'curseforge', id: String(m.id), slug: m.slug, name: m.name, description: m.summary, author: m.authors[0]?.name ?? '', authorId: m.authors[0] ? String(m.authors[0].id) : undefined, icon: m.logo?.thumbnailUrl ?? null, downloads: m.downloadCount, updatedAt: m.dateModified, url: cfUrl(m), also: [] })),
  }
}

export interface SearchOptions {
  author?: string
  q: string
  type: PackEntryType
  sort: PackSort
  category: string
  compatible: boolean
  page: number
  platforms: PackPlatform[]
}

export function mergeResults(lists: PackProject[][]): PackProject[] {
  const out: PackProject[] = []
  const bySlug = new Map<string, PackProject>()
  const longest = Math.max(0, ...lists.map((l) => l.length))
  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      const item = list[i]
      if (!item) continue
      const twin = bySlug.get(item.slug) ?? bySlug.get(item.name.toLowerCase())
      if (twin && twin.platform !== item.platform) {
        twin.also.push({ platform: item.platform, id: item.id, url: item.url })
        continue
      }
      bySlug.set(item.slug, item)
      bySlug.set(item.name.toLowerCase(), item)
      out.push(item)
    }
  }
  return out
}

export async function search(target: Target, o: SearchOptions): Promise<PackSearchResult> {
  const jobs: Promise<{ items: PackProject[]; more: boolean }>[] = []
  if (o.platforms.includes('modrinth')) jobs.push(mrSearch(target, o))
  if (o.platforms.includes('curseforge') && curseforgeKey()) jobs.push(cfSearch(target, o))
  const settled = await Promise.allSettled(jobs)
  const ok = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []))
  if (!ok.length && settled[0]?.status === 'rejected') throw settled[0].reason
  return { items: mergeResults(ok.map((r) => r.items)), more: ok.some((r) => r.more) }
}

export async function categories(type: PackEntryType): Promise<PackCategory[]> {
  const tags = await mr<{ name: string; project_type: string; header: string }[]>('/tag/category')
  return tags.filter((t) => t.project_type === (type === 'datapack' ? 'mod' : type) && t.header === 'categories').map((t) => ({ id: t.name, label: t.name.replace(/-/g, ' ') }))
}

export async function projectDetails(platform: PackPlatform, id: string): Promise<PackProjectDetails> {
  if (platform === 'modrinth') {
    const p = await mr<MrProject>(`/project/${encodeURIComponent(id)}`)
    const members = await mr<{ user: { username: string } }[]>(`/project/${encodeURIComponent(id)}/members`).catch(() => [])
    const type = mrType(p.project_type)
    const links: PackProjectDetails['links'] = []
    if (p.source_url) links.push({ kind: 'source', url: p.source_url })
    if (p.issues_url) links.push({ kind: 'issues', url: p.issues_url })
    if (p.wiki_url) links.push({ kind: 'wiki', url: p.wiki_url })
    if (p.discord_url) links.push({ kind: 'discord', url: p.discord_url })
    for (const d of p.donation_urls ?? []) links.push({ kind: 'donate', url: d.url })
    return {
      platform,
      id: p.id,
      slug: p.slug,
      name: p.title,
      summary: p.description,
      body: p.body,
      format: 'markdown',
      icon: p.icon_url || null,
      url: `https://modrinth.com/${p.project_type}/${p.slug}`,
      type,
      side: mrSide(type, p),
      downloads: p.downloads,
      updatedAt: p.updated,
      license: (p.license?.id && !p.license.id.startsWith('LicenseRef') ? p.license.id : p.license?.name) || null,
      authors: members.map((m) => ({ platform: 'modrinth', id: m.user.username, name: m.user.username })),
      categories: p.categories,
      gallery: [...p.gallery].sort((a, b) => Number(b.featured) - Number(a.featured)).map((g) => ({ url: g.raw_url ?? g.url, thumb: g.url, title: g.title, description: g.description || null })),
      links,
    }
  }
  const m = await cfGet<CfMod>(`/mods/${encodeURIComponent(id)}`)
  const body = await cfGet<string>(`/mods/${encodeURIComponent(id)}/description`).catch(() => m.summary)
  const type = cfType(m.classId)
  const links: PackProjectDetails['links'] = []
  if (m.links.sourceUrl) links.push({ kind: 'source', url: m.links.sourceUrl })
  if (m.links.issuesUrl) links.push({ kind: 'issues', url: m.links.issuesUrl })
  if (m.links.wikiUrl) links.push({ kind: 'wiki', url: m.links.wikiUrl })
  return {
    platform,
    id: String(m.id),
    slug: m.slug,
    name: m.name,
    summary: m.summary,
    body,
    format: 'html',
    icon: m.logo?.thumbnailUrl ?? null,
    url: cfUrl(m),
    type,
    side: null,
    downloads: m.downloadCount,
    updatedAt: m.dateModified,
    license: null,
    authors: m.authors.map((a) => ({ platform: 'curseforge', id: String(a.id), name: a.name })),
    categories: m.categories.map((c) => c.name),
    gallery: m.screenshots.map((s) => ({ url: s.url, thumb: s.thumbnailUrl || s.url, title: s.title, description: s.description || null })),
    links,
  }
}

async function mrDependencies(deps: MrVersion['dependencies']): Promise<PackDependency[]> {
  const kinds = new Set(['required', 'optional', 'incompatible'])
  const wanted = deps.filter((d) => kinds.has(d.dependency_type) && (d.project_id || d.version_id))
  const byVersion = wanted.filter((d) => !d.project_id).map((d) => d.version_id!)
  const versionProjects = byVersion.length ? await mr<{ id: string; project_id: string }[]>(`/versions?ids=${encodeURIComponent(JSON.stringify(byVersion.sort()))}`) : []
  const projectOf = (d: MrVersion['dependencies'][number]) => d.project_id ?? versionProjects.find((v) => v.id === d.version_id)?.project_id
  const ids = [...new Set(wanted.map(projectOf).filter((x): x is string => Boolean(x)))].sort()
  const projects = ids.length ? await mr<{ id: string; slug: string; title: string }[]>(`/projects?ids=${encodeURIComponent(JSON.stringify(ids))}`) : []
  return wanted.flatMap((d) => {
    const p = projects.find((x) => x.id === projectOf(d))
    return p ? [{ platform: 'modrinth' as const, projectId: p.id, slug: p.slug, name: p.title, kind: d.dependency_type as PackDependency['kind'] }] : []
  })
}

async function cfDependencies(deps: CfFile['dependencies']): Promise<PackDependency[]> {
  const kinds: Record<number, PackDependency['kind']> = { 3: 'required', 2: 'optional', 5: 'incompatible' }
  const wanted = deps.filter((d) => kinds[d.relationType])
  if (!wanted.length) return []
  const mods = await cf<CfMod[]>('/mods', { modIds: [...new Set(wanted.map((d) => d.modId))] })
  return wanted.flatMap((d) => {
    const m = mods.find((x) => x.id === d.modId)
    return m ? [{ platform: 'curseforge' as const, projectId: String(m.id), slug: m.slug, name: m.name, kind: kinds[d.relationType]! }] : []
  })
}

const byDate = <T extends { publishedAt: string }>(list: T[]) => list.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))

function mrFile(v: MrVersion) {
  return v.files.find((f) => f.primary) ?? v.files[0]
}

async function mrVersions(id: string, type: PackEntryType, target: Target): Promise<{ list: PackVersion[]; raw: MrVersion[] }> {
  const raw = await mr<MrVersion[]>(`/project/${encodeURIComponent(id)}/version`)
  const list = raw.flatMap((v) => {
    const file = mrFile(v)
    if (!file) return []
    const version = { gameVersions: v.game_versions, loaders: v.loaders }
    return [{ id: v.id, name: v.name, version: v.version_number, channel: v.version_type, ...version, publishedAt: v.date_published, changelog: v.changelog || null, format: 'markdown' as const, fileName: file.filename, size: file.size, manual: false, compatible: versionFits(type, target, version), dependencies: [] }]
  })
  return { list: byDate(list), raw }
}

async function cfFiles(id: string, type: PackEntryType, target: Target, all: boolean): Promise<CfFile[]> {
  const q = new URLSearchParams({ pageSize: '50', gameVersion: target.minecraft })
  if (type === 'mod') q.set('modLoaderType', String(CF_LOADERS[target.loader]))
  const fitting = await cfGet<CfFile[]>(`/mods/${encodeURIComponent(id)}/files?${q}`)
  if (!all) return fitting
  const recent = await cfGet<CfFile[]>(`/mods/${encodeURIComponent(id)}/files?pageSize=50`)
  return [...fitting, ...recent.filter((f) => !fitting.some((x) => x.id === f.id))]
}

function cfVersion(f: CfFile, type: PackEntryType, target: Target): PackVersion {
  const version = { gameVersions: cfGameVersions(f), loaders: cfLoaders(f) }
  return { id: String(f.id), name: f.displayName, version: f.displayName.replace(/\.(jar|zip)$/i, ''), channel: CF_CHANNEL[f.releaseType] ?? 'release', ...version, publishedAt: f.fileDate, changelog: null, format: 'html', fileName: f.fileName, size: f.fileLength, manual: !f.downloadUrl, compatible: versionFits(type, target, version), dependencies: [] }
}

export async function projectVersions(platform: PackPlatform, id: string, target: Target): Promise<PackVersion[]> {
  if (platform === 'modrinth') {
    const p = await mr<MrProject>(`/project/${encodeURIComponent(id)}`)
    const { list, raw } = await mrVersions(id, mrType(p.project_type), target)
    const recent = raw.filter((v) => list.slice(0, 40).some((x) => x.id === v.id))
    const all = await mrDependencies(recent.flatMap((v) => v.dependencies.filter((d) => d.project_id))).catch(() => [])
    const deps = new Map(recent.map((v) => [v.id, all.filter((d, i, a) => v.dependencies.some((x) => x.project_id === d.projectId && x.dependency_type === d.kind) && a.findIndex((y) => y.projectId === d.projectId && y.kind === d.kind) === i)]))
    return list.map((v) => ({ ...v, dependencies: deps.get(v.id) ?? [] }))
  }
  const m = await cfGet<CfMod>(`/mods/${encodeURIComponent(id)}`)
  const type = cfType(m.classId)
  const files = await cfFiles(id, type, target, true)
  return byDate(files.map((f) => cfVersion(f, type, target)))
}

export async function versionChangelog(platform: PackPlatform, projectId: string, versionId: string): Promise<string | null> {
  if (platform === 'modrinth') return (await mr<MrVersion>(`/version/${encodeURIComponent(versionId)}`)).changelog || null
  return cfGet<string>(`/mods/${encodeURIComponent(projectId)}/files/${encodeURIComponent(versionId)}/changelog`).catch(() => null)
}

function pick<T extends { channel: string; compatible: boolean }>(list: T[]): T | undefined {
  const ok = list.filter((v) => v.compatible)
  return ok.find((v) => v.channel === 'release') ?? ok[0]
}

export async function resolveEntry(platform: PackPlatform, projectId: string, target: Target, versionId?: string): Promise<ResolvedEntry> {
  if (platform === 'modrinth') {
    const p = await mr<MrProject>(`/project/${encodeURIComponent(projectId)}`)
    const type = mrType(p.project_type)
    let v: MrVersion | undefined
    if (versionId) v = await mr<MrVersion>(`/version/${encodeURIComponent(versionId)}`)
    else {
      const { list, raw } = await mrVersions(p.id, type, target)
      const best = pick(list)
      v = best && raw.find((r) => r.id === best.id)
    }
    if (!v || v.project_id !== p.id) badRequest('ADDON_NO_VERSION')
    const file = mrFile(v)
    if (!file) badRequest('ADDON_NO_VERSION')
    return {
      platform,
      projectId: p.id,
      slug: p.slug,
      versionId: v.id,
      type,
      side: mrSide(type, p),
      name: p.title,
      version: v.version_number,
      icon: p.icon_url || null,
      url: `https://modrinth.com/${p.project_type}/${p.slug}`,
      fileName: file.filename,
      size: file.size,
      sha1: file.hashes.sha1 ?? '',
      sha512: file.hashes.sha512 ?? null,
      downloadUrl: file.url,
      gameVersions: v.game_versions,
      loaders: v.loaders,
      dependencies: await mrDependencies(v.dependencies),
    }
  }
  const m = await cfGet<CfMod>(`/mods/${encodeURIComponent(projectId)}`)
  const type = cfType(m.classId)
  let f: CfFile | undefined
  if (versionId) f = await cfGet<CfFile>(`/mods/${encodeURIComponent(projectId)}/files/${encodeURIComponent(versionId)}`)
  else {
    const files = await cfFiles(projectId, type, target, false)
    const best = pick(files.map((x) => cfVersion(x, type, target)))
    f = best && files.find((x) => String(x.id) === best.id)
  }
  if (!f || f.modId !== m.id) badRequest('ADDON_NO_VERSION')
  return {
    platform,
    projectId: String(m.id),
    slug: m.slug,
    versionId: String(f.id),
    type,
    side: cfSide(type),
    name: m.name,
    version: cfVersion(f, type, target).version,
    icon: m.logo?.thumbnailUrl ?? null,
    url: cfUrl(m),
    fileName: f.fileName,
    size: f.fileLength,
    sha1: cfSha1(f),
    sha512: null,
    downloadUrl: f.downloadUrl,
    gameVersions: cfGameVersions(f),
    loaders: cfLoaders(f),
    dependencies: await cfDependencies(f.dependencies),
  }
}

export interface Candidate {
  id: number
  platform: PackPlatform | 'local'
  projectId: string
  type: PackEntryType
  sha1: string
  versionId: string
}

const MR_UPDATE_LOADERS: Partial<Record<PackEntryType, string[]>> = { resourcepack: ['minecraft'], datapack: ['datapack'] }

export async function newestVersions(entries: Candidate[], target: Target): Promise<Map<number, { versionId: string; version: string } | null>> {
  const out = new Map<number, { versionId: string; version: string } | null>()
  const modrinth = entries.filter((e) => e.platform === 'modrinth' && e.sha1)
  for (const type of new Set(modrinth.map((e) => e.type))) {
    const group = modrinth.filter((e) => e.type === type)
    const loaders = type === 'mod' ? acceptedLoaders(target.loader) : MR_UPDATE_LOADERS[type]
    for (let i = 0; i < group.length; i += 200) {
      const chunk = group.slice(i, i + 200)
      const res = await mrRequest<Record<string, MrVersion>>(`${MR}/version_files/update`, { hashes: chunk.map((e) => e.sha1), algorithm: 'sha1', game_versions: [target.minecraft], ...(loaders ? { loaders } : {}) })
      for (const e of chunk) {
        const v = res[e.sha1]
        if (!v) out.set(e.id, null)
        else if (v.version_type === 'release') out.set(e.id, { versionId: v.id, version: v.version_number })
      }
    }
  }
  const rest = entries.filter((e) => e.platform !== 'local' && !out.has(e.id))
  for (let i = 0; i < rest.length; i += 4) {
    await Promise.all(
      rest.slice(i, i + 4).map(async (e) => {
        if (e.platform === 'modrinth') {
          const best = pick((await mrVersions(e.projectId, e.type, target).catch(() => ({ list: [] }))).list)
          return void out.set(e.id, best ? { versionId: best.id, version: best.version } : null)
        }
        const files = await cfFiles(e.projectId, e.type, target, false).catch(() => [])
        const best = pick(files.map((f) => cfVersion(f, e.type, target)))
        out.set(e.id, best ? { versionId: best.id, version: best.version } : null)
      }),
    )
  }
  return out
}

export async function identifyFiles(hashes: string[]): Promise<Map<string, ResolvedEntry>> {
  const versions: Record<string, MrVersion> = {}
  for (let i = 0; i < hashes.length; i += 200) Object.assign(versions, await mrRequest<Record<string, MrVersion>>(`${MR}/version_files`, { hashes: hashes.slice(i, i + 200), algorithm: 'sha1' }))
  const ids = [...new Set(Object.values(versions).map((v) => v.project_id))].sort()
  const projects: MrProject[] = []
  for (let i = 0; i < ids.length; i += 100) projects.push(...(await mr<MrProject[]>(`/projects?ids=${encodeURIComponent(JSON.stringify(ids.slice(i, i + 100)))}`)))
  const deps = await mrDependencies(Object.values(versions).flatMap((v) => v.dependencies.filter((d) => d.project_id)))
  const out = new Map<string, ResolvedEntry>()
  for (const [hash, v] of Object.entries(versions)) {
    const p = projects.find((x) => x.id === v.project_id)
    const file = v.files.find((f) => f.hashes.sha1 === hash)
    if (!p || !file || !['mod', 'resourcepack', 'shader', 'datapack'].includes(p.project_type)) continue
    const type = mrType(p.project_type)
    out.set(hash, {
      platform: 'modrinth',
      projectId: p.id,
      slug: p.slug,
      versionId: v.id,
      type,
      side: mrSide(type, p),
      name: p.title,
      version: v.version_number,
      icon: p.icon_url || null,
      url: `https://modrinth.com/${p.project_type}/${p.slug}`,
      fileName: file.filename,
      size: file.size,
      sha1: hash,
      sha512: file.hashes.sha512 ?? null,
      downloadUrl: file.url,
      gameVersions: v.game_versions,
      loaders: v.loaders,
      dependencies: deps.filter((d, i) => v.dependencies.some((x) => x.project_id === d.projectId && x.dependency_type === d.kind) && deps.findIndex((y) => y.projectId === d.projectId && y.kind === d.kind) === i),
    })
  }
  return out
}

export async function identifyCurseforge(fingerprints: number[]): Promise<Map<number, ResolvedEntry>> {
  const out = new Map<number, ResolvedEntry>()
  if (!fingerprints.length || !curseforgeKey()) return out
  const res = await cf<{ exactMatches: { id: number; file: CfFile }[] }>('/fingerprints/432', { fingerprints })
  if (!res.exactMatches.length) return out
  const mods = await cf<CfMod[]>('/mods', { modIds: [...new Set(res.exactMatches.map((m) => m.id))] })
  const deps = await cfDependencies(res.exactMatches.flatMap((m) => m.file.dependencies))
  const kinds: Record<number, PackDependency['kind']> = { 3: 'required', 2: 'optional', 5: 'incompatible' }
  for (const { file } of res.exactMatches) {
    const m = mods.find((x) => x.id === file.modId)
    if (!m || !(Object.values(CF_CLASSES) as number[]).includes(m.classId)) continue
    const type = cfType(m.classId)
    out.set(file.fileFingerprint, {
      platform: 'curseforge',
      projectId: String(m.id),
      slug: m.slug,
      versionId: String(file.id),
      type,
      side: cfSide(type),
      name: m.name,
      version: file.displayName.replace(/.(jar|zip)$/i, ''),
      icon: m.logo?.thumbnailUrl ?? null,
      url: cfUrl(m),
      fileName: file.fileName,
      size: file.fileLength,
      sha1: cfSha1(file),
      sha512: null,
      downloadUrl: file.downloadUrl,
      gameVersions: cfGameVersions(file),
      loaders: cfLoaders(file),
      dependencies: deps.filter((d, i) => file.dependencies.some((x) => String(x.modId) === d.projectId && kinds[x.relationType] === d.kind) && deps.findIndex((y) => y.projectId === d.projectId && y.kind === d.kind) === i),
    })
  }
  return out
}

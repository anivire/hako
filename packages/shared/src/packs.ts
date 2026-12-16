import { z } from 'zod'

export const PACK_LOADERS = ['fabric', 'quilt', 'forge', 'neoforge'] as const
export type PackLoader = (typeof PACK_LOADERS)[number]
export const PACK_TYPES = ['mod', 'resourcepack', 'shader', 'datapack'] as const
export type PackEntryType = (typeof PACK_TYPES)[number]
export const PACK_PLATFORMS = ['modrinth', 'curseforge'] as const
export type PackPlatform = (typeof PACK_PLATFORMS)[number]
export type PackSide = 'client' | 'server' | 'both'
export const PACK_SORTS = ['relevance', 'downloads', 'updated', 'newest'] as const
export type PackSort = (typeof PACK_SORTS)[number]

export interface PackDependency {
  platform: PackPlatform
  projectId: string
  slug: string
  name: string
  kind: 'required' | 'optional' | 'incompatible'
}

export interface PackEntry {
  id: number
  platform: PackPlatform | 'local'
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
  downloadUrl: string | null
  uploaded: boolean
  enabled: boolean
  pinned: boolean
  explicit: boolean
  gameVersions: string[]
  loaders: string[]
  dependencies: PackDependency[]
  createdAt: string
}

export type PackProblem =
  | { kind: 'missing'; entryId: number; dependency: PackDependency }
  | { kind: 'incompatible'; entryId: number; otherId: number }
  | { kind: 'duplicate'; entryId: number; otherId: number }
  | { kind: 'version'; entryId: number }
  | { kind: 'manual'; entryId: number }

export const packAutoSyncSchema = z.object({ packId: z.string().min(1).max(32), enabled: z.boolean() })

export interface PackServerLink {
  autoSync: boolean
  id: string
  name: string
  outdated: boolean
}

export interface PackSummary {
  id: string
  name: string
  description: string
  icon: string | null
  minecraft: string
  loader: PackLoader
  loaderVersion: string | null
  revision: number
  author: string | null
  canDelete: boolean
  counts: Record<PackEntryType, number>
  size: number
  servers: PackServerLink[]
  updatedAt: string
}

export interface Pack extends PackSummary {
  entries: PackEntry[]
  problems: PackProblem[]
}

export type PackAuthor = { platform: PackPlatform; id: string; name: string }

export interface PackProject {
  platform: PackPlatform
  id: string
  slug: string
  name: string
  description: string
  author: string
  authorId?: string
  icon: string | null
  downloads: number
  updatedAt: string | null
  url: string
  also: { platform: PackPlatform; id: string; url: string }[]
}

export interface PackSearchResult {
  items: PackProject[]
  more: boolean
}

export interface PackProjectDetails {
  platform: PackPlatform
  id: string
  slug: string
  name: string
  summary: string
  body: string
  format: 'markdown' | 'html'
  icon: string | null
  url: string
  type: PackEntryType
  side: PackSide | null
  downloads: number
  updatedAt: string | null
  license: string | null
  authors: PackAuthor[]
  categories: string[]
  gallery: { url: string; thumb: string; title: string | null; description: string | null }[]
  links: { kind: 'source' | 'issues' | 'wiki' | 'discord' | 'website' | 'donate'; url: string }[]
}

export interface PackVersion {
  id: string
  name: string
  version: string
  channel: 'release' | 'beta' | 'alpha'
  gameVersions: string[]
  loaders: string[]
  publishedAt: string
  changelog: string | null
  format: 'markdown' | 'html'
  fileName: string
  size: number
  manual: boolean
  compatible: boolean
  dependencies: PackDependency[]
}

export interface PackUpdate {
  entryId: number
  versionId: string
  version: string
}

export type PackChange =
  | { kind: 'added' | 'removed' | 'enabled' | 'disabled'; name: string; icon: string | null }
  | { kind: 'version' | 'side'; name: string; icon: string | null; from: string; to: string }
  | { kind: 'target'; from: string; to: string }

export const packRestoreSchema = z.object({
  revision: z.number().int().positive(),
  current: z.number().int().positive(),
})

export interface PackRevision {
  legacy: boolean
  restoredFrom?: number
  revision: number
  user: string | null
  at: string
  baseline: boolean
  changes: PackChange[]
}

export interface PackRetargetChange {
  entryId: number
  from: string
  to: string | null
}

export const packSyncSchema = z.object({
  packId: z.string().min(1).max(32),
  importLocal: z.boolean().default(false),
})

export interface PackDiff {
  local?: string[]
  added: string[]
  removed: string[]
  updated: string[]
  overrides: number
  manual: string[]
}

export interface JobInfo {
  id: string
  state: 'running' | 'done' | 'failed'
  done: number
  total: number
  step: string | null
  result: unknown
  error: string | null
}

export const packEntriesUpdateSchema = z.object({
  ids: z.array(z.number().int()).min(1).max(5000),
  patch: z.object({ enabled: z.boolean().optional(), side: z.enum(['client', 'server', 'both']).optional() }),
})

export interface PackCategory {
  id: string
  label: string
}

const name = z.string().trim().min(1).max(64)

export const packCreateSchema = z.object({
  name,
  minecraft: z.string().min(1).max(32),
  loader: z.enum(PACK_LOADERS),
})

export const packUpdateSchema = z.object({
  name: name.optional(),
  description: z.string().max(2000).optional(),
  icon: z
    .string()
    .max(400_000)
    .refine((v) => /^https:\/\/[^\s"'<>]+$/.test(v) || /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v))
    .nullable()
    .optional(),
  loaderVersion: z.string().max(64).nullable().optional(),
})

export const packEntryAddSchema = z.object({
  platform: z.enum(PACK_PLATFORMS),
  projectId: z.string().min(1).max(64),
  versionId: z.string().min(1).max(64).optional(),
})

export const packEntryUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  pinned: z.boolean().optional(),
  explicit: z.boolean().optional(),
  side: z.enum(['client', 'server', 'both']).optional(),
  versionId: z.string().min(1).max(64).optional(),
})

export const packIdsSchema = z.object({ ids: z.array(z.number().int()).max(5000) })

export const packRetargetSchema = z.object({
  minecraft: z.string().min(1).max(32),
  loader: z.enum(PACK_LOADERS),
  loaderVersion: z.string().min(1).max(64).nullable().default(null),
  apply: z.boolean().default(false),
})

const ACCEPTED: Record<PackLoader, string[]> = { fabric: ['fabric'], quilt: ['quilt', 'fabric'], forge: ['forge'], neoforge: ['neoforge'] }

export function acceptedLoaders(loader: PackLoader): string[] {
  return ACCEPTED[loader]
}

export function versionFits(type: PackEntryType, target: { minecraft: string; loader: PackLoader }, version: { gameVersions: string[]; loaders: string[] }): boolean {
  if (!version.gameVersions.includes(target.minecraft)) return false
  return type !== 'mod' || version.loaders.some((l) => ACCEPTED[target.loader].includes(l))
}

type GraphEntry = Pick<PackEntry, 'id' | 'platform' | 'projectId' | 'slug' | 'enabled' | 'explicit' | 'dependencies'>

const FORGIFIED_FABRIC_API = { platform: 'modrinth', projectId: 'Aqlf1Shp', slug: 'forgified-fabric-api', name: 'Forgified Fabric API' } as const

export function satisfies(entry: Pick<PackEntry, 'platform' | 'projectId' | 'slug'>, dep: Pick<PackDependency, 'platform' | 'projectId' | 'slug'>): boolean {
  if (dep.slug === 'fabric-api' && entry.slug === FORGIFIED_FABRIC_API.slug) return true
  return (entry.platform === dep.platform && entry.projectId === dep.projectId) || (Boolean(dep.slug) && entry.slug === dep.slug)
}

export function dependencyFor(dep: PackDependency, loader: PackLoader): PackDependency {
  return dep.slug === 'fabric-api' && (loader === 'neoforge' || loader === 'forge') ? { ...FORGIFIED_FABRIC_API, kind: dep.kind } : dep
}

export function requiredBy<T extends GraphEntry>(entries: T[], target: T): T[] {
  return entries.filter((e) => e.id !== target.id && e.dependencies.some((d) => d.kind === 'required' && satisfies(target, d)))
}

export function packOrphans<T extends GraphEntry>(entries: T[], removed: number[]): T[] {
  const gone = new Set(removed)
  const left = entries.filter((e) => !gone.has(e.id))
  const keep = new Set<number>()
  const queue = left.filter((e) => e.explicit)
  while (queue.length) {
    const e = queue.pop()!
    if (keep.has(e.id)) continue
    keep.add(e.id)
    for (const d of e.dependencies) if (d.kind === 'required') for (const x of left) if (!keep.has(x.id) && satisfies(x, d)) queue.push(x)
  }
  return left.filter((e) => !keep.has(e.id) && entries.some((p) => gone.has(p.id) && p.dependencies.some((d) => d.kind === 'required' && satisfies(e, d))))
}

export function packProblems(target: { minecraft: string; loader: PackLoader }, entries: PackEntry[]): PackProblem[] {
  const on = entries.filter((e) => e.enabled)
  const out: PackProblem[] = []
  for (const e of on) {
    if (e.platform !== 'local' && !versionFits(e.type, target, e)) out.push({ kind: 'version', entryId: e.id })
    if (e.downloadUrl === null && !e.uploaded) out.push({ kind: 'manual', entryId: e.id })
    for (const d of e.dependencies) {
      if (d.kind === 'required' && !on.some((x) => x.id !== e.id && satisfies(x, d))) out.push({ kind: 'missing', entryId: e.id, dependency: dependencyFor(d, target.loader) })
      if (d.kind === 'incompatible') {
        const other = on.find((x) => x.id !== e.id && satisfies(x, d))
        if (other) out.push({ kind: 'incompatible', entryId: e.id, otherId: other.id })
      }
    }
    const twin = on.find((x) => x.id < e.id && x.type === e.type && ((e.slug && x.slug === e.slug) || (e.sha1 && x.sha1 === e.sha1)))
    if (twin) out.push({ kind: 'duplicate', entryId: e.id, otherId: twin.id })
  }
  return out
}

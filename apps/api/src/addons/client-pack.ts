import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { createInflateRaw } from 'node:zlib'
import { variableVisible } from '@hako/shared'
import { env } from '../env'
import { serverGame } from '../games/registry'
import { badRequest, fetchJson, notFound } from '../lib/http'
import type { ServerRow } from '../runtime/instances'
import { resolveInside } from '../services/files'
import { curseforgeFile, curseforgePackFiles } from './curseforge'

export interface PackFile {
  path: string
  sha1: string
  size?: number
  client?: boolean
  server?: boolean
  file?: string
  url?: string
}

interface Stored {
  name?: string | null
  version?: string | null
  files: PackFile[]
  minecraft: string | null
  loader: string | null
  loaderVersion: string | null
  overrides: string[]
}

export interface ModpackClient extends Omit<Stored, 'overrides'> {
  dirs: string[]
}

interface MrIndex {
  name?: string
  versionId?: string
  files: { path: string; hashes: { sha1?: string }; env?: { client?: string; server?: string }; downloads: string[]; fileSize?: number }[]
  dependencies: Record<string, string>
}

const CACHE = path.join(env.dataDir, 'modpacks')
const MR_LOADERS: Record<string, string> = { 'fabric-loader': 'fabric', 'quilt-loader': 'quilt', forge: 'forge', neoforge: 'neoforge' }
const META_FILES = ['modrinth.index.json', 'manifest.json']
const building = new Map<string, Promise<Stored>>()

export function safeRelative(raw: string): string | null {
  const clean = path.posix.normalize(raw.replace(/\\/g, '/'))
  if (!clean || clean === '.' || clean === '..' || clean.startsWith('../') || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean)) return null
  return clean
}

export function parseMrpack(index: MrIndex): Omit<Stored, 'overrides'> {
  const files = index.files.flatMap((f) => {
    const rel = safeRelative(f.path)
    const url = f.downloads[0]
    return rel && url && f.hashes.sha1 ? [{ path: rel, sha1: f.hashes.sha1, url, size: f.fileSize, client: f.env?.client !== 'unsupported', server: f.env?.server !== 'unsupported' }] : []
  })
  const key = Object.keys(MR_LOADERS).find((k) => index.dependencies[k])
  return { name: index.name ?? null, version: index.versionId ?? null, files, minecraft: index.dependencies.minecraft ?? null, loader: key ? MR_LOADERS[key]! : null, loaderVersion: key ? index.dependencies[key]! : null }
}

export function parseCurseforgeLoader(id: string): { loader: string | null; loaderVersion: string | null } {
  const at = id.indexOf('-')
  return at > 0 ? { loader: id.slice(0, at).toLowerCase(), loaderVersion: id.slice(at + 1) } : { loader: null, loaderVersion: null }
}

async function readJson<T>(file: string): Promise<T | null> {
  return fs.readFile(file, 'utf8').then((text) => JSON.parse(text) as T).catch(() => null)
}

const MAX32 = 0xffffffff

function zip64Field(extra: Buffer, wanted: boolean[]): number[] {
  for (let p = 0; p + 4 <= extra.length; p += 4 + extra.readUInt16LE(p + 2)) {
    if (extra.readUInt16LE(p) !== 1) continue
    let at = p + 4
    return wanted.map((need) => {
      if (!need) return -1
      const value = Number(extra.readBigUInt64LE(at))
      at += 8
      return value
    })
  }
  return wanted.map(() => -1)
}

export async function extractZip(file: string, dir: string): Promise<Record<string, string>> {
  const handle = await fs.open(file, 'r')
  const meta: Record<string, string> = {}
  try {
    const { size } = await handle.stat()
    const tail = Buffer.alloc(Math.min(size, 65_557 + 20))
    await handle.read(tail, 0, tail.length, size - tail.length)
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    if (eocd < 0) badRequest('PACK_UNSUPPORTED')
    let count = tail.readUInt16LE(eocd + 10)
    let cdSize = tail.readUInt32LE(eocd + 12)
    let cdOffset = tail.readUInt32LE(eocd + 16)
    if (cdOffset === MAX32 || count === 0xffff) {
      if (eocd < 20 || tail.readUInt32LE(eocd - 20) !== 0x07064b50) badRequest('PACK_UNSUPPORTED')
      const record = Buffer.alloc(56)
      await handle.read(record, 0, 56, Number(tail.readBigUInt64LE(eocd - 12)))
      count = Number(record.readBigUInt64LE(32))
      cdSize = Number(record.readBigUInt64LE(40))
      cdOffset = Number(record.readBigUInt64LE(48))
    }
    const cd = Buffer.alloc(cdSize)
    await handle.read(cd, 0, cdSize, cdOffset)
    for (let p = 0, i = 0; i < count; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) badRequest('PACK_UNSUPPORTED')
      const method = cd.readUInt16LE(p + 10)
      let compressed = cd.readUInt32LE(p + 20)
      const plain = cd.readUInt32LE(p + 24)
      const nameLength = cd.readUInt16LE(p + 28)
      const extraLength = cd.readUInt16LE(p + 30)
      let local = cd.readUInt32LE(p + 42)
      const name = cd.toString('utf8', p + 46, p + 46 + nameLength)
      const [, big, offset] = zip64Field(cd.subarray(p + 46 + nameLength, p + 46 + nameLength + extraLength), [plain === MAX32, compressed === MAX32, local === MAX32])
      if (big! >= 0) compressed = big!
      if (offset! >= 0) local = offset!
      p += 46 + nameLength + extraLength + cd.readUInt16LE(p + 32)
      const rel = META_FILES.includes(name) ? null : safeRelative(name)
      if (name.endsWith('/') || (!META_FILES.includes(name) && !rel?.includes('/'))) continue
      if (method !== 0 && method !== 8) badRequest('PACK_UNSUPPORTED')
      const head = Buffer.alloc(30)
      await handle.read(head, 0, 30, local)
      const start = local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
      const source = compressed > 0 ? createReadStream(file, { start, end: start + compressed - 1 }) : Readable.from([])
      const data = method === 8 ? source.pipe(createInflateRaw()) : source
      if (!rel) {
        const parts: Buffer[] = []
        for await (const chunk of data) parts.push(chunk as Buffer)
        meta[name] = Buffer.concat(parts).toString('utf8')
        continue
      }
      const target = path.join(dir, rel)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await pipeline(data, createWriteStream(target))
    }
  } finally {
    await handle.close()
  }
  return meta
}

async function downloadTo(url: string, file: string, sha1?: string) {
  const res = await fetch(url, { headers: { 'User-Agent': env.userAgent }, signal: AbortSignal.timeout(600_000) })
  if (!res.ok || !res.body) badRequest('ADDON_DOWNLOAD_FAILED')
  const hash = createHash('sha1')
  await pipeline(
    Readable.fromWeb(res.body as NodeReadableStream<Uint8Array>),
    async function* (chunks: AsyncIterable<Uint8Array>) {
      for await (const chunk of chunks) {
        hash.update(chunk)
        yield chunk
      }
    },
    createWriteStream(file),
  )
  if (sha1 && hash.digest('hex') !== sha1) badRequest('ADDON_DOWNLOAD_FAILED')
}

async function unpackUrl(url: string, tmp: string, sha1?: string) {
  const file = path.join(tmp, '.source.zip')
  await downloadTo(url, file, sha1)
  return extractZip(file, tmp)
}

function mrpack(meta: Record<string, string>): Stored {
  const index = meta['modrinth.index.json']
  if (!index) notFound('PACK_UNSUPPORTED')
  return { ...parseMrpack(JSON.parse(index) as MrIndex), overrides: ['overrides', 'client-overrides'] }
}

async function modrinthPack(versionId: string, tmp: string): Promise<Stored> {
  const version = await fetchJson<{ files: { url: string; primary: boolean; hashes: { sha1?: string } }[] }>(`https://api.modrinth.com/v2/version/${encodeURIComponent(versionId)}`)
  const file = version.files.find((f) => f.primary) ?? version.files[0]
  if (!file) notFound('PACK_UNSUPPORTED')
  return mrpack(await unpackUrl(file.url, tmp, file.hashes.sha1))
}

async function curseforgePack(modId: number, fileId: number, tmp: string): Promise<Stored> {
  const file = await curseforgeFile(modId, fileId)
  const raw = (await unpackUrl(file.url, tmp, file.sha1))['manifest.json']
  if (!raw) notFound('PACK_UNSUPPORTED')
  const manifest = JSON.parse(raw) as { name?: string; version?: string; minecraft: { version: string; modLoaders: { id: string; primary?: boolean }[] }; files: { fileID: number; required?: boolean }[]; overrides?: string }
  const primary = manifest.minecraft.modLoaders.find((l) => l.primary) ?? manifest.minecraft.modLoaders[0]
  const files = await curseforgePackFiles(manifest.files.filter((f) => f.required !== false).map((f) => f.fileID))
  return { name: manifest.name ?? null, version: manifest.version ?? null, files, minecraft: manifest.minecraft.version, ...parseCurseforgeLoader(primary?.id ?? ''), overrides: [manifest.overrides || 'overrides'] }
}

async function extract(dir: string, build: (tmp: string) => Promise<Stored>): Promise<Stored> {
  const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`
  await fs.mkdir(tmp, { recursive: true })
  try {
    const built = await build(tmp)
    const stored = { ...built, overrides: built.overrides.filter((o) => /^[\w.-]+$/.test(o)) }
    for (const entry of await fs.readdir(tmp)) if (!stored.overrides.includes(entry)) await fs.rm(path.join(tmp, entry), { recursive: true, force: true })
    await fs.writeFile(path.join(tmp, 'pack.json'), JSON.stringify(stored))
    await fs.rm(dir, { recursive: true, force: true })
    await fs.rename(tmp, dir)
    return stored
  } catch (e) {
    await fs.rm(tmp, { recursive: true, force: true })
    throw e
  }
}

async function cached(key: string, build: (tmp: string) => Promise<Stored>): Promise<ModpackClient> {
  const dir = path.join(CACHE, key)
  let stored = await readJson<Stored>(path.join(dir, 'pack.json'))
  if (!stored) {
    let job = building.get(key)
    if (!job) {
      job = extract(dir, build).finally(() => building.delete(key))
      building.set(key, job)
    }
    stored = await job
  }
  const { overrides, ...rest } = stored
  return { ...rest, dirs: overrides.map((o) => path.join(dir, o)) }
}

export function uploadedMrpack(server: ServerRow): string | null {
  return serverGame(server)?.variables.find((v) => v.type === 'file' && v.file?.path.toLowerCase().endsWith('.mrpack') && variableVisible(v, server.variables))?.file?.path ?? null
}

export async function modpackClient(server: ServerRow): Promise<ModpackClient | null> {
  try {
    const upload = uploadedMrpack(server)
    if (upload) {
      const file = await resolveInside(server.id, upload, false)
      const stat = await fs.stat(file).catch(() => null)
      if (stat?.isFile()) return await cached(`local-${server.id}-${stat.size}-${Math.floor(stat.mtimeMs)}`, async (tmp) => mrpack(await extractZip(file, tmp)))
    }
    const mr = await readJson<{ versionId?: string }>(await resolveInside(server.id, '.modrinth-modpack-manifest.json', false))
    if (mr?.versionId && /^\w+$/.test(mr.versionId)) return await cached(`modrinth-${mr.versionId}`, (tmp) => modrinthPack(mr.versionId!, tmp))
    const cf = await readJson<{ modId?: number; fileId?: number }>(await resolveInside(server.id, '.curseforge-manifest.json', false))
    if (cf && Number.isInteger(cf.modId) && Number.isInteger(cf.fileId)) return await cached(`curseforge-${cf.modId}-${cf.fileId}`, (tmp) => curseforgePack(cf.modId!, cf.fileId!, tmp))
  } catch (e) {
    console.warn(`[hako] modpack client files for ${server.id} are unavailable, falling back to server mods: ${e instanceof Error ? e.message : e}`)
  }
  return null
}

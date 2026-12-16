import { randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import type { FileEntry, FileMatch } from '@hako/shared'
import * as tar from 'tar'
import { badRequest, notFound } from '../lib/http'
import { readZip, safeRelative } from '../lib/zip'
import { serverDir } from '../runtime/instances'

export const MAX_EDIT_BYTES = 2 * 1024 * 1024

export async function resolveInside(serverId: string, relative: string, allowRoot = true): Promise<string> {
  const root = serverDir(serverId)
  await fs.mkdir(root, { recursive: true })
  const realRoot = await fs.realpath(root)
  const target = path.resolve(realRoot, `.${path.sep}${relative.replace(/\\/g, '/')}`)
  if (target === realRoot ? !allowRoot : !target.startsWith(realRoot + path.sep)) badRequest('PATH_INVALID')
  let existing = target
  while (true) {
    try {
      const real = await fs.realpath(existing)
      if (real !== realRoot && !real.startsWith(realRoot + path.sep)) badRequest('PATH_INVALID')
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      existing = path.dirname(existing)
    }
  }
  return target
}

export async function listDir(serverId: string, relative: string): Promise<FileEntry[]> {
  const dir = await resolveInside(serverId, relative)
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    notFound('PATH_NOT_FOUND')
  }
  const out = await Promise.all(
    entries.map(async (e) => {
      const stat = await fs.stat(path.join(dir, e.name)).catch(() => null)
      return { name: e.name, dir: stat?.isDirectory() ?? e.isDirectory(), size: stat?.size ?? 0, modifiedAt: stat?.mtime.toISOString() ?? new Date(0).toISOString() }
    }),
  )
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
}

export async function readText(serverId: string, relative: string): Promise<string> {
  const file = await resolveInside(serverId, relative)
  const stat = await fs.stat(file).catch(() => notFound('PATH_NOT_FOUND'))
  if (!stat.isFile()) badRequest('NOT_A_FILE')
  if (stat.size > MAX_EDIT_BYTES) badRequest('FILE_TOO_LARGE')
  const data = await fs.readFile(file)
  if (data.includes(0)) badRequest('FILE_BINARY')
  return data.toString('utf8')
}

export async function writeFile(serverId: string, relative: string, data: string | Uint8Array) {
  const file = await resolveInside(serverId, relative, false)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, data)
}

export async function writeUpload(serverId: string, relative: string, body: ReadableStream<Uint8Array> | null) {
  const file = await resolveInside(serverId, relative, false)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.upload-${randomBytes(4).toString('hex')}`
  try {
    await pipeline(body ? Readable.fromWeb(body as NodeReadableStream<Uint8Array>) : Readable.from([]), createWriteStream(tmp))
    await fs.rename(tmp, file)
  } catch (e) {
    await fs.rm(tmp, { force: true })
    throw e
  }
}

export async function makeDir(serverId: string, relative: string) {
  await fs.mkdir(await resolveInside(serverId, relative), { recursive: true })
}

export async function removePath(serverId: string, relative: string) {
  const target = await resolveInside(serverId, relative, false)
  await fs.rm(target, { recursive: true, force: true })
}

export async function movePath(serverId: string, from: string, to: string) {
  const source = await resolveInside(serverId, from, false)
  const target = await resolveInside(serverId, to, false)
  if (target === source || target.startsWith(source + path.sep)) badRequest('PATH_INVALID')
  await fs.stat(source).catch(() => notFound('PATH_NOT_FOUND'))
  if (await fs.stat(target).then(() => true, () => false)) badRequest('PATH_EXISTS')
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.rename(source, target)
}

const SEARCH_LIMIT = 200
const SEARCH_VISITS = 50_000

export async function searchFiles(serverId: string, query: string): Promise<FileMatch[]> {
  const root = await resolveInside(serverId, '')
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const out: FileMatch[] = []
  const queue = ['']
  let visited = 0
  while (queue.length && out.length < SEARCH_LIMIT && visited < SEARCH_VISITS) {
    const rel = queue.shift()!
    const entries = await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isSymbolicLink() || ++visited > SEARCH_VISITS) continue
      const child = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) queue.push(child)
      if (out.length < SEARCH_LIMIT && e.name.toLowerCase().includes(needle)) {
        const stat = await fs.stat(path.join(root, child)).catch(() => null)
        out.push({ path: child, name: e.name, dir: e.isDirectory(), size: stat?.size ?? 0, modifiedAt: stat?.mtime.toISOString() ?? new Date(0).toISOString() })
      }
    }
  }
  return out
}

export function archiveKind(name: string): 'zip' | 'tar' | null {
  const lower = name.toLowerCase()
  if (lower.endsWith('.zip')) return 'zip'
  if (lower.endsWith('.tar') || lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar'
  return null
}

export async function extractArchive(serverId: string, relative: string): Promise<{ files: number }> {
  const file = await resolveInside(serverId, relative, false)
  const kind = archiveKind(file)
  if (!kind) badRequest('ARCHIVE_UNSUPPORTED')
  const stat = await fs.stat(file).catch(() => notFound('PATH_NOT_FOUND'))
  if (!stat.isFile()) badRequest('NOT_A_FILE')
  const base = path.posix.dirname(relative.replace(/\\/g, '/').replace(/^\/+/, ''))
  const destRel = base === '.' ? '' : base
  let files = 0
  if (kind === 'zip') {
    await readZip(file, async (name, open) => {
      const rel = safeRelative(name)
      if (!rel) return
      const target = await resolveInside(serverId, destRel ? `${destRel}/${rel}` : rel, false)
      if (name.endsWith('/')) return void (await fs.mkdir(target, { recursive: true }))
      await fs.mkdir(path.dirname(target), { recursive: true })
      if ((await fs.lstat(target).catch(() => null))?.isSymbolicLink()) badRequest('PATH_INVALID')
      await pipeline(open(), createWriteStream(target))
      files++
    })
    return { files }
  }
  const dest = await resolveInside(serverId, destRel)
  await tar
    .x({
      file,
      cwd: dest,
      strict: true,
      preserveOwner: false,
      filter: (_, entry) => {
        const type = 'type' in entry ? entry.type : null
        if (type === 'File' || type === 'OldFile') files++
        return type === 'File' || type === 'OldFile' || type === 'Directory'
      },
    })
    .catch(() => badRequest('ARCHIVE_INVALID'))
  return { files }
}

import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { PACK_LOADERS, type PackLoader, requiredBy } from '@hako/shared'
import { db, now } from '../db/client'
import { packEntries, packs } from '../db/schema'
import type { UserRow } from '../lib/auth'
import { badRequest } from '../lib/http'
import type { Progress } from '../lib/jobs'
import { curseforgeFingerprint } from '../lib/murmur2'
import type { ServerRow } from '../runtime/instances'
import { resolveInside } from '../services/files'
import { type ResolvedEntry, identifyCurseforge, identifyFiles } from './catalog'
import { addLocalJar } from './local'
import { type EntryRow, bump, createPack, entriesOf, packTree } from './store'
import { linkable, placement } from './sync'

const FOLDERS = [
  { dir: 'mods', client: false },
  { dir: 'client/mods', client: true },
  { dir: 'resourcepacks', client: true },
  { dir: 'client/resourcepacks', client: true },
  { dir: 'shaderpacks', client: true },
  { dir: 'client/shaderpacks', client: true },
]
const SERVER_CONFIGS = ['config', 'defaultconfigs']
const DISABLED = '.disabled'
const ARCHIVE = /\.(jar|zip)(\.disabled)?$/i

interface Found {
  rel: string
  file: string
  client: boolean
  enabled: boolean
  sha1: string
  fingerprint: number
}

export type Identify = (files: { sha1: string; fingerprint: number }[]) => Promise<Map<string, ResolvedEntry>>

export const identifyBoth: Identify = async (files) => {
  const known = await identifyFiles([...new Set(files.map((f) => f.sha1))])
  const rest = files.filter((f) => !known.has(f.sha1))
  const curseforge = await identifyCurseforge([...new Set(rest.map((f) => f.fingerprint))]).catch(() => new Map<number, ResolvedEntry>())
  for (const f of rest) {
    const found = curseforge.get(f.fingerprint)
    if (found) known.set(f.sha1, found)
  }
  return known
}

async function scan(server: ServerRow, progress: Progress): Promise<Found[]> {
  const listed: Omit<Found, 'sha1' | 'fingerprint'>[] = []
  for (const { dir, client } of FOLDERS) {
    const root = await resolveInside(server.id, dir)
    for (const e of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (e.isFile() && ARCHIVE.test(e.name)) listed.push({ rel: `${dir}/${e.name}`, file: path.join(root, e.name), client, enabled: !e.name.endsWith(DISABLED) })
    }
  }
  const out: Found[] = []
  for (const f of listed) {
    progress(out.length, listed.length, 'scan')
    const data = await fs.readFile(f.file)
    out.push({ ...f, sha1: createHash('sha1').update(data).digest('hex'), fingerprint: curseforgeFingerprint(data) })
  }
  return out
}

async function copyInto(from: string, to: string) {
  if (await fs.stat(from).then((s) => s.isDirectory(), () => false)) await fs.cp(from, to, { recursive: true, force: true, verbatimSymlinks: true, filter: async (src) => !(await fs.lstat(src)).isSymbolicLink() })
}

export async function importServer(server: ServerRow, user: UserRow, target: { loader: string; minecraft: string } | null, identify: Identify = identifyBoth, progress: Progress = () => {}): Promise<string> {
  if (!linkable(server)) badRequest('PACK_SERVER_UNSUPPORTED')
  if (!target || !(PACK_LOADERS as readonly string[]).includes(target.loader)) badRequest('PACK_SERVER_UNSUPPORTED')
  const files = await scan(server, progress)
  progress(0, 1, 'identify')
  const known = await identify(files)
  const id = await createPack({ name: server.name, minecraft: target.minecraft, loader: target.loader as PackLoader }, user)
  if (server.icon) db.update(packs).set({ icon: server.icon }).where(eq(packs.id, id)).run()
  const tree = packTree(id)
  const added: EntryRow[] = []
  for (const [i, f] of files.entries()) {
    progress(i, files.length, 'copy')
    const r = known.get(f.sha1)
    if (r && !added.some((e) => e.platform === r.platform && e.projectId === r.projectId)) {
      const side = r.type !== 'mod' ? r.side : f.client ? 'client' : r.side === 'client' ? 'both' : r.side
      const row = db.insert(packEntries).values({ packId: id, ...r, side, enabled: f.enabled, explicit: true, createdAt: now() }).returning().get()!
      added.push(row)
      const wanted = placement(row, 'world')
      if (f.enabled && wanted !== f.rel) {
        const to = await resolveInside(server.id, wanted, false)
        await fs.mkdir(path.dirname(to), { recursive: true })
        await fs.rename(f.file, to)
      }
    } else if (!r && /^(client\/)?mods\/.*\.jar(\.disabled)?$/i.test(f.rel)) {
      await addLocalJar(id, path.basename(f.rel).replace(/\.disabled$/i, ''), f.client ? 'client' : 'server', f.file, f.enabled)
    } else if (!r && f.enabled) {
      const rel = f.rel.replace(/^client\//, '')
      const to = path.join(tree, f.client ? 'client-overrides' : 'server-overrides', rel)
      await fs.mkdir(path.dirname(to), { recursive: true })
      await fs.copyFile(f.file, to)
    }
  }
  const rows = entriesOf(id)
  for (const e of rows) if (requiredBy(rows, e).length) db.update(packEntries).set({ explicit: false }).where(eq(packEntries.id, e.id)).run()
  for (const dir of SERVER_CONFIGS) await copyInto(await resolveInside(server.id, dir), path.join(tree, 'server-overrides', dir))
  const client = await resolveInside(server.id, 'client')
  for (const e of await fs.readdir(client, { withFileTypes: true }).catch(() => [])) {
    if (['mods', 'resourcepacks', 'shaderpacks'].includes(e.name) || e.isSymbolicLink()) continue
    const from = path.join(client, e.name)
    const to = path.join(tree, 'client-overrides', e.name)
    if (e.isDirectory()) await copyInto(from, to)
    else if (e.isFile()) await fs.copyFile(from, to)
  }
  bump(id)
  return id
}

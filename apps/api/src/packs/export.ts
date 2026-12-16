import fs from 'node:fs/promises'
import path from 'node:path'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { badRequest, fetchJson } from '../lib/http'
import { pickLoaderVersion } from '../services/pack'
import { type EntryRow, type PackRow, OVERRIDE_DIRS, entriesOf, jarFile, packTree } from './store'

const PRISM_META = 'https://meta.prismlauncher.org/v1'
const LOADER_UIDS = { fabric: 'net.fabricmc.fabric-loader', quilt: 'org.quiltmc.quilt-loader', forge: 'net.minecraftforge', neoforge: 'net.neoforged' } as const
const MRPACK_LOADERS = { fabric: 'fabric-loader', quilt: 'quilt-loader', forge: 'forge', neoforge: 'neoforge' } as const

export async function loaderVersions(pack: Pick<PackRow, 'loader' | 'minecraft'>): Promise<string[]> {
  const meta = await fetchJson<{ versions: { version: string; requires?: { uid: string; equals?: string }[] }[] }>(`${PRISM_META}/${LOADER_UIDS[pack.loader]}/index.json`)
  return meta.versions.filter((v) => !v.requires?.some((r) => r.uid === 'net.minecraft' && r.equals && r.equals !== pack.minecraft)).map((v) => v.version)
}

async function loaderVersion(pack: PackRow): Promise<string> {
  if (pack.loaderVersion) return pack.loaderVersion
  const meta = await fetchJson<{ versions: Parameters<typeof pickLoaderVersion>[0] }>(`${PRISM_META}/${LOADER_UIDS[pack.loader]}/index.json`)
  const picked = pickLoaderVersion(meta.versions, pack.minecraft)
  if (!picked) badRequest('PACK_UNKNOWN_LOADER')
  return picked
}

function folder(e: EntryRow): string {
  return { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks', datapack: 'datapacks' }[e.type]
}

function env(e: EntryRow) {
  const side = e.type === 'mod' ? e.side : e.type === 'datapack' ? 'both' : 'client'
  return { client: side === 'server' ? 'unsupported' : 'required', server: side === 'client' ? 'unsupported' : 'required' }
}

async function addTree(zip: Zippable, root: string, prefix: string) {
  for (const e of await fs.readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (!e.isFile()) continue
    const file = path.join(e.parentPath, e.name)
    zip[prefix + path.relative(root, file).split(path.sep).join('/')] = await fs.readFile(file)
  }
}

export function mrpackIndex(pack: Pick<PackRow, 'name' | 'revision' | 'minecraft' | 'loader'>, loader: string, entries: EntryRow[]) {
  return {
    formatVersion: 1,
    game: 'minecraft',
    versionId: String(pack.revision),
    name: pack.name,
    files: entries
      .filter((e) => e.enabled && e.downloadUrl)
      .map((e) => ({ path: `${folder(e)}/${e.fileName}`, hashes: { sha1: e.sha1, ...(e.sha512 ? { sha512: e.sha512 } : {}) }, env: env(e), downloads: [e.downloadUrl!], fileSize: e.size })),
    dependencies: { minecraft: pack.minecraft, [MRPACK_LOADERS[pack.loader]]: loader },
  }
}

export async function exportMrpack(pack: PackRow): Promise<Uint8Array> {
  const entries = entriesOf(pack.id)
  const zip: Zippable = { 'modrinth.index.json': strToU8(JSON.stringify(mrpackIndex(pack, await loaderVersion(pack), entries), null, 2)) }
  for (const dir of OVERRIDE_DIRS) await addTree(zip, path.join(packTree(pack.id), dir), `${dir}/`)
  for (const e of entries.filter((x) => x.enabled && !x.downloadUrl && x.sha1)) {
    const data = await fs.readFile(jarFile(pack.id, e.sha1)).catch(() => null)
    if (data) zip[`${e.side === 'server' ? 'server-overrides' : env(e).server === 'unsupported' ? 'client-overrides' : 'overrides'}/${folder(e)}/${e.fileName}`] = data
  }
  // shortcut: the archive is built in memory, fine while overrides are configs and a few manual jars, stream it if packs carry big files
  return zipSync(zip)
}

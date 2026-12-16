import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { eq } from 'drizzle-orm'
import { strToU8, zipSync } from 'fflate'
import { download } from '../addons/download'
import type { PackFile } from '../addons/client-pack'
import { type PackContents, packable, packFiles } from '../addons/manager'
import { db } from '../db/client'
import { servers } from '../db/schema'
import { env } from '../env'
import { badRequest, fetchJson, notFound } from '../lib/http'
import type { ServerRow } from '../runtime/instances'

const str = (value: string) => JSON.stringify(value)
const TOML = { 'Content-Type': 'application/toml; charset=utf-8', 'Cache-Control': 'no-store' }
const BOOTSTRAP = 'packwiz-installer-bootstrap.jar'
const BOOTSTRAP_URL = `https://github.com/packwiz/packwiz-installer-bootstrap/releases/latest/download/${BOOTSTRAP}`
const PRISM_META = 'https://meta.prismlauncher.org/v1'
const LOADERS: Record<string, { uid: string; intermediary: boolean }> = {
  fabric: { uid: 'net.fabricmc.fabric-loader', intermediary: true },
  quilt: { uid: 'org.quiltmc.quilt-loader', intermediary: true },
  forge: { uid: 'net.minecraftforge', intermediary: false },
  neoforge: { uid: 'net.neoforged', intermediary: false },
}

interface MetaVersion {
  version: string
  recommended?: boolean
  type?: string
  requires?: { uid: string; equals?: string }[]
}

export function pickLoaderVersion(versions: MetaVersion[], minecraft: string): string | null {
  const fits = versions.filter((v) => !v.requires?.some((r) => r.uid === 'net.minecraft' && r.equals && r.equals !== minecraft))
  return (fits.find((v) => v.recommended) ?? fits.find((v) => v.type !== 'beta' && v.type !== 'alpha') ?? fits[0])?.version ?? null
}

const ini = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

export function instanceFiles(name: string, packUrl: string, minecraft: string, loader: { uid: string; intermediary: boolean }, loaderVersion: string, iconKey?: string): Record<string, string> {
  const clean = name.replace(/[\u0000-\u001f]/g, ' ')
  const components = [{ uid: 'net.minecraft', version: minecraft, important: true }, ...(loader.intermediary ? [{ uid: 'net.fabricmc.intermediary', version: minecraft }] : []), { uid: loader.uid, version: loaderVersion }]
  return {
    'instance.cfg': ['[General]', 'InstanceType=OneSix', `name=${ini(clean)}`, ...(iconKey ? [`iconKey=${iconKey}`] : []), 'OverrideCommands=true', `PreLaunchCommand=${ini(`"$INST_JAVA" -jar ${BOOTSTRAP} ${packUrl}`)}`, ''].join('\n'),
    'mmc-pack.json': JSON.stringify({ formatVersion: 1, components }, null, 2),
  }
}

async function bootstrapJar(): Promise<Uint8Array> {
  const file = path.join(env.dataDir, BOOTSTRAP)
  const cached = await fs.readFile(file).catch(() => null)
  if (cached) return cached
  const data = await download(BOOTSTRAP_URL)
  await fs.writeFile(file, data)
  return data
}

const ICON_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

export async function iconFile(icon: string | null): Promise<{ ext: string; data: Uint8Array } | null> {
  if (!icon) return null
  const inline = /^data:(image\/[a-z]+);base64,(.+)$/.exec(icon)
  if (inline) return ICON_TYPES[inline[1]!] ? { ext: ICON_TYPES[inline[1]!]!, data: Buffer.from(inline[2]!, 'base64') } : null
  const res = await fetch(icon, { headers: { 'User-Agent': env.userAgent }, signal: AbortSignal.timeout(10_000) }).catch(() => null)
  const ext = ICON_TYPES[(res?.headers.get('content-type') ?? '').split(';')[0]!.trim()]
  if (!res?.ok || !ext) return null
  const data = new Uint8Array(await res.arrayBuffer())
  return data.length <= 2 * 1024 * 1024 ? { ext, data } : null
}

async function instanceZip(server: ServerRow, token: string, { minecraft, loader: loaderId, loaderVersion: known }: Omit<PackContents, 'files'>): Promise<Response> {
  const loader = LOADERS[loaderId ?? '']
  if (!loader || !minecraft) badRequest('PACK_UNKNOWN_LOADER')
  const loaderVersion = known ?? pickLoaderVersion((await fetchJson<{ versions: MetaVersion[] }>(`${PRISM_META}/${loader.uid}/index.json`)).versions, minecraft)
  if (!loaderVersion) badRequest('PACK_UNKNOWN_LOADER')
  const icon = await iconFile(server.icon)
  const iconKey = icon ? `hako-${server.id}` : undefined
  const text = instanceFiles(server.name, `${env.appUrl}/api/share/pack/${token}/pack.toml`, minecraft, loader, loaderVersion, iconKey)
  const zip = zipSync({ 'instance.cfg': strToU8(text['instance.cfg']!), 'mmc-pack.json': strToU8(text['mmc-pack.json']!), '.minecraft': { [BOOTSTRAP]: await bootstrapJar() }, ...(icon ? { [`${iconKey}.${icon.ext}`]: icon.data } : {}) })
  return new Response(zip, { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(server.name)}.zip`, 'Cache-Control': 'no-store' } })
}

const sha1 = (text: string) => createHash('sha1').update(text).digest('hex')

export function metafile(entry: Pick<PackFile, 'path' | 'sha1' | 'url'>): string {
  const name = entry.path.slice(entry.path.lastIndexOf('/') + 1)
  return [`name = ${str(name)}`, `filename = ${str(name)}`, 'side = "both"', '', '[download]', `url = ${str(entry.url ?? '')}`, 'hash-format = "sha1"', `hash = ${str(entry.sha1)}`, ''].join('\n')
}

const PLAYER_OWNED = new Set(['options.txt', 'servers.dat'])

export function packIndex(files: Pick<PackFile, 'path' | 'sha1' | 'url'>[]): string {
  const entries = files.map((f) => (f.url ? `\n[[files]]\nfile = ${str(`${f.path}.pw.toml`)}\nhash = ${str(sha1(metafile(f)))}\nmetafile = true` : `\n[[files]]\nfile = ${str(f.path)}\nhash = ${str(f.sha1)}${PLAYER_OWNED.has(f.path) ? '\npreserve = true' : ''}`))
  return ['hash-format = "sha1"', ...entries].join('\n') + '\n'
}

export function packManifest(name: string, index: string, gameVersion: string | null): string {
  const hash = sha1(index)
  const lines = [`name = ${str(name)}`, `version = ${str(hash.slice(0, 8))}`, 'pack-format = "packwiz:1.1.0"', '', '[index]', 'file = "index.toml"', 'hash-format = "sha1"', `hash = ${str(hash)}`]
  if (gameVersion) lines.push('', '[versions]', `minecraft = ${str(gameVersion)}`)
  return lines.join('\n') + '\n'
}

export function setPackShare(server: ServerRow, on: boolean): ServerRow {
  if (!packable(server)) badRequest('PACK_UNSUPPORTED')
  const variables = { ...server.variables, PACK_SHARE: on ? server.variables.PACK_SHARE || randomBytes(18).toString('base64url') : '' }
  return db.update(servers).set({ variables }).where(eq(servers.id, server.id)).returning().get()!
}

export function packServer(token: string): ServerRow {
  const row = token.length >= 16 ? db.select().from(servers).all().find((s) => s.variables.PACK_SHARE === token) : undefined
  if (!row) notFound('SERVER_NOT_FOUND')
  return row
}

export async function packResponse(server: ServerRow, token: string, rest: string): Promise<Response> {
  const { files, ...contents } = await packFiles(server)
  if (rest.endsWith('.zip') && !rest.includes('/') && !files.some((f) => f.path === rest)) return instanceZip(server, token, contents)
  const index = packIndex(files)
  if (rest === 'index.toml') return new Response(index, { headers: TOML })
  if (rest === 'pack.toml') return new Response(packManifest(server.name, index, contents.minecraft), { headers: TOML })
  const remote = files.find((f) => f.url && `${f.path}.pw.toml` === rest)
  if (remote) return new Response(metafile(remote), { headers: TOML })
  const entry = files.find((f) => f.file && f.path === rest)
  if (!entry?.file) notFound('PATH_NOT_FOUND')
  const stat = await fs.stat(entry.file).catch(() => notFound('PATH_NOT_FOUND'))
  return new Response(Readable.toWeb(createReadStream(entry.file)) as ReadableStream, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(stat.size) } })
}

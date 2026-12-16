import { env } from '../env'
import { badRequest, notFound } from './http'

const MAX_ICON = 5 * 1024 * 1024
const ICON_HOSTS = new Set(['cdn.modrinth.com', 'gcdn.thunderstore.io', 'ccdn.thunderstore.io', 'images.steamusercontent.com', 'steamuserimages-a.akamaihd.net', 'mc-heads.net', 'minotar.net', 'media.forgecdn.net'])

function iconUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    badRequest('PATH_INVALID')
  }
  if (url.protocol !== 'https:' || !ICON_HOSTS.has(url.hostname)) badRequest('PATH_INVALID')
  if (url.hostname === 'images.steamusercontent.com') for (const [k, v] of Object.entries({ imw: '128', imh: '128', ima: 'fit', impolicy: 'Letterbox' })) url.searchParams.set(k, v)
  return url
}

export async function proxyIcon(raw: string): Promise<Response> {
  const res = await fetch(iconUrl(raw), { headers: { 'User-Agent': env.userAgent }, redirect: 'error', signal: AbortSignal.timeout(15_000) }).catch(() => null)
  const type = res?.headers.get('content-type') ?? ''
  if (!res?.ok || !type.startsWith('image/') || Number(res.headers.get('content-length') ?? 0) > MAX_ICON) notFound('PATH_NOT_FOUND')
  const data = await res.arrayBuffer()
  if (data.byteLength > MAX_ICON) notFound('PATH_NOT_FOUND')
  return new Response(data, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' } })
}

const INDEX = 'modrinth.index.json'
const ICON = 'overrides/icon.png'

async function readEntries(file: Blob, wanted: string[]): Promise<Map<string, Blob>> {
  const found = new Map<string, Blob>()
  const tail = new DataView(await file.slice(Math.max(0, file.size - 65_557)).arrayBuffer())
  let eocd = -1
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return found
  const count = tail.getUint16(eocd + 10, true)
  const cdSize = tail.getUint32(eocd + 12, true)
  const cdOffset = tail.getUint32(eocd + 16, true)
  const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer())
  const decoder = new TextDecoder()
  for (let p = 0, i = 0; i < count && p + 46 <= cd.byteLength; i++) {
    const method = cd.getUint16(p + 10, true)
    const size = cd.getUint32(p + 20, true)
    const nameLength = cd.getUint16(p + 28, true)
    const local = cd.getUint32(p + 42, true)
    const name = decoder.decode(new Uint8Array(cd.buffer, p + 46, nameLength))
    p += 46 + nameLength + cd.getUint16(p + 30, true) + cd.getUint16(p + 32, true)
    if (!wanted.includes(name) || (method !== 0 && method !== 8)) continue
    const head = new DataView(await file.slice(local, local + 30).arrayBuffer())
    const start = local + 30 + head.getUint16(26, true) + head.getUint16(28, true)
    const raw = file.slice(start, start + size).stream()
    found.set(name, await new Response(method === 8 ? raw.pipeThrough(new DecompressionStream('deflate-raw')) : raw).blob())
  }
  return found
}

export async function mrpackInfo(file: Blob): Promise<{ name: string | null; icon: Blob | null }> {
  try {
    const entries = await readEntries(file, [INDEX, ICON])
    const index = entries.get(INDEX)
    const parsed = index ? (JSON.parse(await index.text()) as { name?: unknown }) : {}
    const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 64) : null
    return { name, icon: entries.get(ICON) ?? null }
  } catch {
    return { name: null, icon: null }
  }
}

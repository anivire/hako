const M = 0x5bd1e995

const skip = (b: number) => b === 9 || b === 10 || b === 13 || b === 32

export function curseforgeFingerprint(data: Uint8Array): number {
  let len = 0
  for (let i = 0; i < data.length; i++) if (!skip(data[i]!)) len++
  let h = (1 ^ len) >>> 0
  let k = 0
  let shift = 0
  for (let i = 0; i < data.length; i++) {
    const b = data[i]!
    if (skip(b)) continue
    k |= b << shift
    shift += 8
    if (shift < 32) continue
    k = Math.imul(k, M)
    k ^= k >>> 24
    k = Math.imul(k, M)
    h = Math.imul(h, M) ^ k
    k = 0
    shift = 0
  }
  if (shift) h = Math.imul(h ^ k, M)
  h ^= h >>> 13
  h = Math.imul(h, M)
  h ^= h >>> 15
  return h >>> 0
}

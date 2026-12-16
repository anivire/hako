const M = 0x5bd1e995

export function curseforgeFingerprint(data: Uint8Array): number {
  const bytes = data.filter((b) => b !== 9 && b !== 10 && b !== 13 && b !== 32)
  const len = bytes.length
  let h = (1 ^ len) >>> 0
  let i = 0
  for (; i + 4 <= len; i += 4) {
    let k = bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16) | (bytes[i + 3]! << 24)
    k = Math.imul(k, M)
    k ^= k >>> 24
    k = Math.imul(k, M)
    h = Math.imul(h, M) ^ k
  }
  const rest = len & 3
  if (rest === 3) h ^= bytes[i + 2]! << 16
  if (rest >= 2) h ^= bytes[i + 1]! << 8
  if (rest >= 1) h = Math.imul(h ^ bytes[i]!, M)
  h ^= h >>> 13
  h = Math.imul(h, M)
  h ^= h >>> 15
  return h >>> 0
}

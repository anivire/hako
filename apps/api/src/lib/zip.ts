import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { createInflateRaw } from 'node:zlib'
import { badRequest } from './http'

const MAX32 = 0xffffffff

export function safeRelative(raw: string): string | null {
  const clean = path.posix.normalize(raw.replace(/\\/g, '/'))
  if (!clean || clean === '.' || clean === '..' || clean.startsWith('../') || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean)) return null
  return clean
}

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

export async function readZip(file: string, visit: (name: string, open: () => Readable) => Promise<void>, error = 'ARCHIVE_UNSUPPORTED') {
  const handle = await fs.open(file, 'r')
  try {
    const { size } = await handle.stat()
    const tail = Buffer.alloc(Math.min(size, 65_557 + 20))
    await handle.read(tail, 0, tail.length, size - tail.length)
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    if (eocd < 0) badRequest(error)
    let count = tail.readUInt16LE(eocd + 10)
    let cdSize = tail.readUInt32LE(eocd + 12)
    let cdOffset = tail.readUInt32LE(eocd + 16)
    if (cdOffset === MAX32 || count === 0xffff) {
      if (eocd < 20 || tail.readUInt32LE(eocd - 20) !== 0x07064b50) badRequest(error)
      const record = Buffer.alloc(56)
      await handle.read(record, 0, 56, Number(tail.readBigUInt64LE(eocd - 12)))
      count = Number(record.readBigUInt64LE(32))
      cdSize = Number(record.readBigUInt64LE(40))
      cdOffset = Number(record.readBigUInt64LE(48))
    }
    const cd = Buffer.alloc(cdSize)
    await handle.read(cd, 0, cdSize, cdOffset)
    for (let p = 0, i = 0; i < count; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) badRequest(error)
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
      await visit(name, () => {
        if (method !== 0 && method !== 8) badRequest(error)
        const source = Readable.from((async function* () {
          const head = Buffer.alloc(30)
          await handle.read(head, 0, 30, local)
          const start = local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
          if (compressed > 0) yield* createReadStream(file, { start, end: start + compressed - 1 })
        })())
        return method === 8 ? source.pipe(createInflateRaw()) : source
      })
    }
  } finally {
    await handle.close()
  }
}

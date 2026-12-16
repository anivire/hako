import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import type { PackSide } from '@hako/shared'
import { db, now } from '../db/client'
import { packEntries, packs } from '../db/schema'
import { badRequest } from '../lib/http'
import { resolveIn } from '../services/files'
import { bump, entriesOf, jarFile, loadPack, packTree } from './store'

export async function addLocalJar(packId: string, fileName: string, side: PackSide, source: string | ReadableStream<Uint8Array>, enabled = true) {
  loadPack(packId)
  if (!/^[^.][^/\\:]*\.jar$/i.test(fileName) || /[/\\:\x00-\x1f]/.test(fileName) || fileName.length > 255) badRequest('PACK_BAD_JAR')
  const tmp = jarFile(packId, randomBytes(16).toString('hex'))
  await fs.mkdir(path.dirname(tmp), { recursive: true })
  const hash = createHash('sha1')
  let size = 0
  try {
    await pipeline(
      typeof source === 'string' ? createReadStream(source) : Readable.fromWeb(source as NodeReadableStream<Uint8Array>),
      new Transform({
        transform(chunk, _encoding, done) {
          size += chunk.length
          hash.update(chunk)
          done(null, chunk)
        },
      }),
      createWriteStream(tmp, { flags: 'wx' }),
    )
    if (!size) badRequest('PACK_BAD_JAR')
    if (typeof source !== 'string') {
      const file = await fs.open(tmp, 'r')
      const signature = Buffer.alloc(4)
      try {
        await file.read(signature, 0, 4, 0)
      } finally {
        await file.close()
      }
      if (signature.readUInt32LE() !== 0x04034b50) badRequest('PACK_BAD_JAR')
    }
    const sha1 = hash.digest('hex')
    const entries = entriesOf(packId)
    if (entries.some((e) => e.sha1 === sha1 || (e.type === 'mod' && e.fileName.toLowerCase() === fileName.toLowerCase()))) badRequest('PACK_ENTRY_EXISTS')
    await fs.rename(tmp, jarFile(packId, sha1))
    db.insert(packEntries).values({
      packId, platform: 'local', projectId: sha1, versionId: sha1, slug: '', name: fileName.slice(0, -4), version: fileName,
      type: 'mod', side, fileName, size, sha1, enabled, explicit: true, gameVersions: [], loaders: [], dependencies: [], createdAt: now(),
    }).run()
  } finally {
    await fs.rm(tmp, { force: true })
  }
}

export async function migrateLocalJars() {
  for (const { id } of db.select({ id: packs.id }).from(packs).all()) {
    let changed = false
    for (const [dir, side] of [['server-overrides', 'server'], ['client-overrides', 'client']] as const) {
      const root = await resolveIn(packTree(id), dir + '/mods')
      for (const file of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
        if (!file.isFile() || !/\.jar$/i.test(file.name)) continue
        const src = path.join(root, file.name)
        try {
          const existing = entriesOf(id).find((e) => e.type === 'mod' && e.fileName === file.name)
          if (existing) {
            if (existing.platform !== 'local' || existing.side !== side || existing.sha1 !== createHash('sha1').update(await fs.readFile(src)).digest('hex')) continue
          } else {
            await addLocalJar(id, file.name, side, src)
          }
          changed = true
          const archive = path.join(path.dirname(packTree(id)), 'imported', dir)
          await fs.mkdir(archive, { recursive: true })
          await fs.rename(src, path.join(archive, randomBytes(8).toString('hex') + '-' + file.name))
        } catch (e) {
          console.warn('[hako] local mod import failed', id, file.name, e)
        }
      }
    }
    if (changed) bump(id)
  }
}

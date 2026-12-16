import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { type Context, type Env, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { MAX_UPLOAD_BYTES } from '@hako/shared'
import { badRequest, notFound } from '../lib/http'
import { parseBody } from '../lib/validate'
import { MAX_EDIT_BYTES, extractArchive, listDir, makeDir, movePath, readText, removePath, resolveIn, searchFiles, writeFile, writeUpload } from '../services/files'

const pathQuery = (c: Context) => {
  const value = c.req.query('path') ?? ''
  if (value.length > 1024 || value.includes('\0')) badRequest('PATH_INVALID')
  return value
}

export function fileRoutes<E extends Env>(rootOf: (c: Context<E>) => string, changed: (c: Context<E>) => void = () => {}) {
  const done = (c: Context<E>) => {
    changed(c)
    return c.json({ ok: true })
  }
  return new Hono<E>()
    .get('/', async (c) => c.json(await listDir(rootOf(c), pathQuery(c))))
    .get('/search', async (c) => c.json(await searchFiles(rootOf(c), (c.req.query('q') ?? '').slice(0, 200))))
    .post('/extract', async (c) => {
      const result = await extractArchive(rootOf(c), pathQuery(c))
      changed(c)
      return c.json(result)
    })
    .get('/content', async (c) => c.json({ content: await readText(rootOf(c), pathQuery(c)) }))
    .put('/content', bodyLimit({ maxSize: MAX_EDIT_BYTES * 2, onError: () => badRequest('FILE_TOO_LARGE') }), async (c) => {
      const { content } = await parseBody(c, z.object({ content: z.string().max(MAX_EDIT_BYTES) }))
      await writeFile(rootOf(c as unknown as Context<E>), pathQuery(c), content)
      return done(c as unknown as Context<E>)
    })
    .post('/folder', async (c) => {
      await makeDir(rootOf(c), pathQuery(c))
      return done(c)
    })
    .post('/upload', bodyLimit({ maxSize: MAX_UPLOAD_BYTES, onError: () => badRequest('FILE_TOO_LARGE') }), async (c) => {
      await writeUpload(rootOf(c as unknown as Context<E>), pathQuery(c), c.req.raw.body)
      return done(c as unknown as Context<E>)
    })
    .post('/move', async (c) => {
      const { to } = await parseBody(c, z.object({ to: z.string().min(1).max(4096) }))
      await movePath(rootOf(c), pathQuery(c), to)
      return done(c)
    })
    .delete('/', async (c) => {
      await removePath(rootOf(c), pathQuery(c))
      return done(c)
    })
    .get('/download', async (c) => {
      const file = await resolveIn(rootOf(c), pathQuery(c), false)
      const stat = await fs.stat(file).catch(() => notFound('PATH_NOT_FOUND'))
      if (!stat.isFile()) badRequest('NOT_A_FILE')
      return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(stat.size), 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file))}` },
      })
    })
}

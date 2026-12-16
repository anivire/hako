import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { PACK_LOADERS, PACK_PLATFORMS, PACK_SORTS, PACK_TYPES, type PackPlatform, packCreateSchema, packEntryAddSchema, packEntryUpdateSchema, packEntriesUpdateSchema, packIdsSchema, packRestoreSchema, packRetargetSchema, packUpdateSchema } from '@hako/shared'
import { type AppEnv, requireAuth } from '../lib/auth'
import { badRequest } from '../lib/http'
import { proxyIcon } from '../lib/icon'
import { startJob } from '../lib/jobs'
import { parseBody } from '../lib/validate'
import { optionSource } from '../options'
import { categories, projectDetails, projectVersions, search, versionChangelog } from '../packs/catalog'
import { addLocalJar } from '../packs/local'
import { actor, packHistory, restoreRevision } from '../packs/history'
import { exportMrpack, loaderVersions } from '../packs/export'
import { addEntry, applyUpdates, bump, createPack, deletePack, listPacks, loadPack, packTree, packUpdates, removeEntries, retarget, toPack, updateEntries, updateEntry, updatePack, uploadJar } from '../packs/store'
import { fileRoutes } from './files'

const MAX_JAR = 256 * 1024 * 1024

const platformOf = (raw: string): PackPlatform => ((PACK_PLATFORMS as readonly string[]).includes(raw) ? (raw as PackPlatform) : badRequest('PACK_PLATFORM_UNKNOWN'))
const oneOf = <T extends string>(list: readonly T[], raw: string | undefined, fallback: T): T => ((list as readonly string[]).includes(raw ?? '') ? (raw as T) : fallback)
const target = (id: string, query: Record<string, string>) => {
  if (id === 'catalog') {
    const loader = PACK_LOADERS.find((value) => value === query.loader)
    const minecraft = query.minecraft
    if (!loader || !minecraft || !/^[a-zA-Z0-9._+-]{1,64}$/.test(minecraft)) badRequest('ADDONS_UNSUPPORTED')
    return { loader, minecraft }
  }
  const pack = loadPack(id)
  return { minecraft: pack.minecraft, loader: pack.loader }
}
const entryId = (raw: string) => {
  const id = Number(raw)
  if (!Number.isInteger(id)) badRequest('PACK_ENTRY_NOT_FOUND')
  return id
}

export const packRoutes = new Hono<AppEnv>()
  .use(requireAuth)
  .use((c, next) => actor.run(c.get('user').id, next))
  .get('/', (c) => c.json(listPacks(c.get('user'))))
  .post('/', async (c) => {
    const id = await createPack(await parseBody(c, packCreateSchema), c.get('user'))
    return c.json(toPack(id, c.get('user')))
  })
  .get('/icon', (c) => proxyIcon(c.req.query('url') ?? ''))
  .get('/minecraft-versions', async (c) => {
    const options = await optionSource('minecraft-versions')({ snapshots: c.req.query('snapshots') === 'true' ? 'true' : 'false' }, '')
    const list = options.filter((o) => o.value !== 'LATEST')
    const release = list.findIndex((o) => !o.hint)
    return c.json(list.filter((o, i) => !o.hint || i < release).map((o) => o.value))
  })
  .get('/categories/:type', async (c) => c.json(await categories(oneOf(PACK_TYPES, c.req.param('type'), 'mod'))))
  .get('/:id', (c) => c.json(toPack(c.req.param('id'), c.get('user'))))
  .get('/:id/history', (c) => {
    loadPack(c.req.param('id'))
    return c.json(packHistory(c.req.param('id')))
  })
  .post('/:id/history/restore', async (c) => {
    const { revision, current } = await parseBody(c, packRestoreSchema)
    await restoreRevision(c.req.param('id'), revision, current)
    return c.json(toPack(c.req.param('id'), c.get('user')))
  })
  .patch('/:id', async (c) => {
    updatePack(c.req.param('id'), await parseBody(c, packUpdateSchema))
    return c.json(toPack(c.req.param('id'), c.get('user')))
  })
  .delete('/:id', async (c) => {
    await deletePack(c.req.param('id'), c.get('user'))
    return c.json({ ok: true })
  })
  .get('/:id/loader-versions', async (c) => {
    const pack = loadPack(c.req.param('id'))
    return c.json(await loaderVersions({ loader: oneOf(PACK_LOADERS, c.req.query('loader'), pack.loader), minecraft: (c.req.query('minecraft') || pack.minecraft).slice(0, 32) }))
  })
  .get('/:id/search', async (c) => {
    const q = c.req.query()
    const platforms = (q.platforms ?? 'modrinth,curseforge').split(',').filter((p): p is PackPlatform => (PACK_PLATFORMS as readonly string[]).includes(p))
    return c.json(
      await search(target(c.req.param('id'), c.req.query()), {
        author: platforms.length === 1 && (platforms[0] === 'modrinth' ? /^[a-zA-Z0-9_-]{1,64}$/.test(q.author ?? '') : /^\d{1,15}$/.test(q.author ?? '')) ? q.author : undefined,
        q: (q.q ?? '').slice(0, 200),
        type: oneOf(PACK_TYPES, q.type, 'mod'),
        sort: oneOf(PACK_SORTS, q.sort, 'relevance'),
        category: (q.category ?? '').slice(0, 64),
        compatible: q.compatible !== 'false',
        page: Math.max(0, Math.min(500, Number(q.page) || 0)),
        platforms,
      }),
    )
  })
  .get('/:id/project/:platform/:project', async (c) => c.json(await projectDetails(platformOf(c.req.param('platform')), c.req.param('project'))))
  .get('/:id/project/:platform/:project/versions', async (c) => c.json(await projectVersions(platformOf(c.req.param('platform')), c.req.param('project'), target(c.req.param('id'), c.req.query()))))
  .get('/:id/project/:platform/:project/versions/:version/changelog', async (c) => c.json({ changelog: await versionChangelog(platformOf(c.req.param('platform')), c.req.param('project'), c.req.param('version')) }))
  .put('/:id/local', bodyLimit({ maxSize: MAX_JAR, onError: () => badRequest('FILE_TOO_LARGE') }), async (c) => {
    const id = c.req.param('id')
    const body = c.req.raw.body
    if (!body) badRequest('PACK_BAD_JAR')
    await addLocalJar(id, c.req.query('name') ?? '', 'server', body)
    bump(id)
    return c.json(toPack(id, c.get('user')))
  })
  .post('/:id/entries', async (c) => {
    const input = await parseBody(c, packEntryAddSchema)
    const added = await addEntry(c.req.param('id'), input.platform, input.projectId, input.versionId)
    return c.json({ pack: toPack(c.req.param('id'), c.get('user')), added })
  })
  .post('/:id/entries/remove', async (c) => {
    const { ids } = await parseBody(c, packIdsSchema)
    await removeEntries(c.req.param('id'), ids)
    return c.json(toPack(c.req.param('id'), c.get('user')))
  })
  .post('/:id/entries/bulk', async (c) => {
    const { ids, patch } = await parseBody(c, packEntriesUpdateSchema)
    updateEntries(c.req.param('id'), ids, patch)
    return c.json(toPack(c.req.param('id'), c.get('user')))
  })
  .patch('/:id/entries/:entry', async (c) => {
    await updateEntry(c.req.param('id'), entryId(c.req.param('entry')), await parseBody(c, packEntryUpdateSchema))
    return c.json(toPack(c.req.param('id'), c.get('user')))
  })
  .put('/:id/entries/:entry/file', bodyLimit({ maxSize: MAX_JAR, onError: () => badRequest('FILE_TOO_LARGE') }), async (c) => {
    await uploadJar(c.req.param('id'), entryId(c.req.param('entry')), c.req.raw.body)
    return c.json(toPack(c.req.param('id'), c.get('user')))
  })
  .get('/:id/updates', async (c) => c.json(await packUpdates(c.req.param('id'))))
  .post('/:id/updates', async (c) => {
    const { ids } = await parseBody(c, packIdsSchema)
    const id = c.req.param('id')
    const user = c.get('user')
    loadPack(id)
    return c.json(startJob(user.id, async (progress) => ({ updated: await applyUpdates(id, ids, progress), pack: toPack(id, user) })))
  })
  .post('/:id/retarget', async (c) => {
    const input = await parseBody(c, packRetargetSchema)
    const id = c.req.param('id')
    const user = c.get('user')
    if (!input.apply) return c.json({ changes: await retarget(id, input, false), pack: null })
    loadPack(id)
    return c.json(startJob(user.id, async (progress) => ({ changes: await retarget(id, input, true, progress), pack: toPack(id, user) })))
  })
  .get('/:id/export', async (c) => {
    const pack = loadPack(c.req.param('id'))
    return new Response(await exportMrpack(pack), {
      headers: { 'Content-Type': 'application/x-modrinth-modpack+zip', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(pack.name)}.mrpack`, 'Cache-Control': 'no-store' },
    })
  })
  .route(
    '/:id/files',
    fileRoutes<AppEnv>(
      (c) => packTree(loadPack(c.req.param('id')!).id),
      (c) => bump(c.req.param('id')!),
    ),
  )


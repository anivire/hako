import { RiDeleteBinFill, RiImageAddFill, RiLinkUnlinkM, RiRefreshLine } from '@remixicon/react'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { JobInfo, Pack, PackLoader, PackRetargetChange, Server } from '@hako/shared'
import { Alert, Badge, Button, Dialog, DialogContent, EmptyState, Field, Input, Select, Skeleton, Spinner, StatusDot, Switch, Textarea, Tooltip, toast } from '@hako/ui'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { ask } from '../../lib/confirm'
import { api } from '../../lib/api'
import { resizeIcon } from '../../lib/icon'
import { errorMessage, keys, useGames } from '../../lib/queries'
import { ServerAvatar } from '../game-icon'
import { JobProgress, LoaderPicker, MinecraftVersionSelect, PackAvatar, ProjectIcon, runPackJob } from './bits'

type Open = { open: boolean; onOpenChange: (open: boolean) => void }

export function UpdatesDialog({ pack, onPack, open, onOpenChange }: Open & { pack: Pack; onPack: (pack: Pack) => void }) {
  const { t } = useTranslation()
  const updates = useQuery({
    queryKey: ['pack-updates', pack.id, pack.revision],
    queryFn: () => api.packUpdates(pack.id),
    enabled: open,
    retry: false,
  })
  const [skip, setSkip] = useState<Set<number>>(new Set())
  const [job, setJob] = useState<JobInfo | null>(null)
  const apply = useMutation({
    mutationFn: (ids: number[]) => runPackJob<{ pack: Pack; updated: number }>(t('packs.updates.button'), () => api.applyPackUpdates(pack.id, ids), setJob),
    onSuccess: ({ pack: next, updated }) => {
      onPack(next)
      toast.success(t('packs.updates.done', { count: updated }))
      onOpenChange(false)
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const byId = new Map(pack.entries.map((e) => [e.id, e]))
  const list = updates.data ?? []
  const chosen = list.filter((u) => !skip.has(u.entryId)).map((u) => u.entryId)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('packs.updates.title')} description={t('packs.updates.hint')} className="w-[min(92vw,36rem)]">
        <div className="flex flex-col gap-3 px-6 pb-6 pt-2">
          {updates.isPending || updates.isFetching ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner />
              {t('packs.updates.checking')}
            </div>
          ) : updates.error ? (
            <EmptyState title={errorMessage(updates.error, t)} />
          ) : !list.length ? (
            <EmptyState title={t('packs.updates.none')} />
          ) : (
            <>
              <div className="flex max-h-[50vh] flex-col overflow-y-auto">
                {list.map((u) => {
                  const e = byId.get(u.entryId)
                  if (!e) return null
                  return (
                    <label key={u.entryId} className="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-muted">
                      <ProjectIcon src={e.icon} type={e.type} className="mt-0.5 size-8 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-medium">{e.name}</span>
                        <span className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono text-xs">
                          <span title={t('packs.updates.currentVersion')} className="break-all text-muted-foreground">
                            <span className="sr-only">{t('packs.updates.currentVersion')}{' '}</span>
                            {e.version}
                          </span>
                          <span className="inline-flex min-w-0 items-baseline gap-2 text-accent">
                            <span aria-hidden="true">&rarr;</span>
                            <span title={t('packs.updates.proposedVersion')} className="min-w-0 break-all">
                              <span className="sr-only">{t('packs.updates.proposedVersion')}{' '}</span>
                              {u.version}
                            </span>
                          </span>
                        </span>
                      </span>
                      <Switch
                        className="mt-1 shrink-0"
                        checked={!skip.has(u.entryId)}
                        onCheckedChange={(on) =>
                          setSkip((s) => {
                            const next = new Set(s)
                            if (on) next.delete(u.entryId)
                            else next.add(u.entryId)
                            return next
                          })
                        }
                      />
                    </label>
                  )
                })}
              </div>
              {apply.isPending ? <JobProgress job={job} /> : null}
              <Button variant="accent" loading={apply.isPending} disabled={!chosen.length} onClick={() => apply.mutate(chosen)}>
                {t('packs.updates.apply', { count: chosen.length })}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function RetargetDialog({ pack, onPack, open, onOpenChange }: Open & { pack: Pack; onPack: (pack: Pack) => void }) {
  const { t } = useTranslation()
  const [minecraft, setMinecraft] = useState(pack.minecraft)
  const [loader, setLoader] = useState<PackLoader>(pack.loader)
  const [loaderVersion, setLoaderVersion] = useState(pack.loaderVersion ?? '')
  const [changes, setChanges] = useState<PackRetargetChange[] | null>(null)
  const loaderList = useQuery({ queryKey: ['loader-versions', loader, minecraft], queryFn: () => api.loaderVersions(pack.id, { minecraft, loader }), enabled: open && Boolean(minecraft), staleTime: 3_600_000 })
  const save = useMutation({
    mutationFn: () => api.updatePack(pack.id, { loaderVersion: loaderVersion || null }),
    onSuccess: (next) => {
      onPack(next)
      toast.success(t('packs.retarget.done'))
      onOpenChange(false)
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const [job, setJob] = useState<JobInfo | null>(null)
  const check = useMutation({
    mutationFn: () => api.retargetPreview(pack.id, { minecraft, loader }),
    onSuccess: ({ changes: list }) => setChanges(list),
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const run = useMutation({
    mutationFn: () => runPackJob<{ pack: Pack }>(t('packs.retarget.title'), () => api.retargetPack(pack.id, { minecraft, loader, loaderVersion: loaderVersion || null }), setJob),
    onSuccess: ({ pack: next }) => {
      onPack(next)
      toast.success(t('packs.retarget.done'))
      onOpenChange(false)
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const byId = new Map(pack.entries.map((e) => [e.id, e]))
  const lost = changes?.filter((c) => !c.to) ?? []
  const same = minecraft === pack.minecraft && loader === pack.loader
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('packs.retarget.title')} description={t('packs.retarget.hint')} className="w-[min(92vw,34rem)]">
        <div className="flex flex-col gap-4 px-6 pb-6 pt-2">
          <Field label={t('packs.minecraft')}>
            <MinecraftVersionSelect
              value={minecraft}
              onChange={(v) => {
                setMinecraft(v)
                setLoaderVersion('')
                setChanges(null)
              }}
            />
          </Field>
          <Field label={t('packs.loader')}>
            <LoaderPicker
              value={loader}
              onChange={(v) => {
                setLoader(v)
                setLoaderVersion('')
                setChanges(null)
              }}
            />
          </Field>
          <Field label={t('packs.settings.loaderVersion')} hint={t('packs.settings.loaderVersionHint')}>
            <Select
              value={loaderVersion}
              onValueChange={setLoaderVersion}
              disabled={!loaderList.data}
              placeholder={loaderList.isPending ? t('packs.loading') : undefined}
              options={[{ value: '', label: t('packs.settings.loaderAuto') }, ...(loaderList.data ?? []).slice(0, 60).map((v) => ({ value: v, label: v }))]}
            />
          </Field>
          {changes ? (
            <Alert variant={lost.length ? 'warning' : 'success'} title={t('packs.retarget.summary', { ok: changes.length - lost.length, total: changes.length })}>
              {lost.length ? (
                <>
                  <p>{t('packs.retarget.lost')}</p>
                  <p className="mt-1 text-foreground">{lost.map((c) => byId.get(c.entryId)?.name).join(', ')}</p>
                </>
              ) : null}
            </Alert>
          ) : null}
          {run.isPending ? <JobProgress job={job} /> : null}
          {changes ? (
            <Button variant="accent" loading={run.isPending} onClick={() => run.mutate()}>
              {t('packs.retarget.apply')}
            </Button>
          ) : same ? (
            <Button variant="accent" loading={save.isPending} disabled={loaderVersion === (pack.loaderVersion ?? '')} onClick={() => save.mutate()}>
              {t('common.save')}
            </Button>
          ) : (
            <Button variant="accent" loading={check.isPending} disabled={!minecraft} onClick={() => check.mutate()}>
              {t('packs.retarget.check')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function SettingsDialog({ pack, onPack, open, onOpenChange }: Open & { pack: Pack; onPack: (pack: Pack) => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const file = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(pack.name)
  const [description, setDescription] = useState(pack.description)
  const loaders = useQuery({ queryKey: ['loader-versions', pack.loader, pack.minecraft], queryFn: () => api.loaderVersions(pack.id), enabled: open, staleTime: 3_600_000 })
  const save = useMutation({
    mutationFn: (input: Parameters<typeof api.updatePack>[1]) => api.updatePack(pack.id, input),
    onSuccess: onPack,
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const remove = useMutation({
    mutationFn: () => api.deletePack(pack.id),
    onSuccess: () => {
      client.removeQueries({ queryKey: keys.pack(pack.id) })
      void client.invalidateQueries({ queryKey: keys.packs, exact: true })
      navigate('/packs')
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('packs.settings.title')} className="w-[min(92vw,34rem)]">
        <div className="flex flex-col gap-4 px-6 pb-6 pt-2">
          <div className="flex items-center gap-3">
            <PackAvatar icon={pack.icon} size={56} />
            <Button size="sm" onClick={() => file.current?.click()}>
              <RiImageAddFill />
              {t('packs.settings.icon')}
            </Button>
            {pack.icon ? (
              <Button size="sm" variant="ghost" onClick={() => save.mutate({ icon: null })}>
                {t('packs.settings.removeIcon')}
              </Button>
            ) : null}
            <input
              ref={file}
              type="file"
              accept="image/*"
              hidden
              onChange={async (e) => {
                const picked = e.target.files?.[0]
                e.target.value = ''
                if (!picked) return
                try {
                  save.mutate({ icon: await resizeIcon(picked) })
                } catch {
                  toast.error(t('settings.iconInvalid'))
                }
              }}
            />
          </div>
          <Field label={t('packs.name')} htmlFor="pack-settings-name">
            <Input id="pack-settings-name" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('packs.settings.description')} htmlFor="pack-settings-description">
            <Textarea id="pack-settings-description" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label={t('packs.settings.loaderVersion')} hint={t('packs.settings.loaderVersionHint')}>
            <Select
              value={pack.loaderVersion ?? ''}
              onValueChange={(v) => save.mutate({ loaderVersion: v || null })}
              disabled={!loaders.data}
              options={[{ value: '', label: t('packs.settings.loaderAuto') }, ...(loaders.data ?? []).slice(0, 60).map((v) => ({ value: v, label: v }))]}
            />
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {pack.canDelete ? (
              <Button
                variant="danger"
                loading={remove.isPending}
                onClick={async () => {
                  if (await ask({ title: t('packs.settings.deleteTitle', { name: pack.name }), description: t('packs.settings.deleteHint'), confirm: t('common.delete'), danger: true })) remove.mutate()
                }}
              >
                <RiDeleteBinFill />
                {t('packs.settings.delete')}
              </Button>
            ) : (
              <span />
            )}
            <Button variant="accent" loading={save.isPending} disabled={!name.trim() || (name.trim() === pack.name && description === pack.description)} onClick={() => save.mutate({ name: name.trim(), description })}>
              {t('common.save')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function SyncDialog({ serverId, packId, packName, open, onOpenChange, onSynced }: Open & { serverId: string; packId: string; packName: string; onSynced?: (server: Server) => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [job, setJob] = useState<JobInfo | null>(null)
  const [importLocal, setImportLocal] = useState(false)
  const diff = useQuery({ queryKey: ['pack-diff', serverId, packId], queryFn: () => api.packDiff(serverId, packId), enabled: open, gcTime: 0 })
  const mutationKey = ['pack-sync', serverId]
  const syncing = useIsMutating({ mutationKey, exact: true }) > 0
  const sync = useMutation({
    mutationKey,
    mutationFn: () => runPackJob<{ server: Server; skipped: string[] }>(t('packs.sync.title', { name: packName }), () => api.syncPack(serverId, packId, importLocal), setJob),
    onSuccess: ({ server, skipped }) => {
      client.setQueryData(keys.server(serverId), server)
      void client.invalidateQueries({ queryKey: keys.servers, exact: true })
      void client.invalidateQueries({ queryKey: keys.addons(serverId) })
      void client.invalidateQueries({ queryKey: keys.packs })
      void client.invalidateQueries({ queryKey: ['files', serverId] })
      void client.invalidateQueries({ queryKey: ['pack-diff', serverId] })
      if (skipped.length) toast.error(t('packs.sync.skipped', { names: skipped.join(', ') }))
      else toast.success(t('packs.sync.done'))
      onSynced?.(server)
      onOpenChange(false)
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const d = diff.data
  const groups = d
    ? ([
        ['added', d.added, 'success'],
        ['updated', d.updated, 'info'],
        ['removed', d.removed, 'danger'],
      ] as const)
    : []
  const empty = d && !d.added.length && !d.updated.length && !d.removed.length && !d.overrides
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('packs.sync.title', { name: packName })} description={t('packs.sync.hint')} className="w-[min(92vw,34rem)]">
        <div className="flex flex-col gap-4 px-6 pb-6 pt-2">
          {diff.isPending ? (
            <Skeleton className="h-24" />
          ) : diff.error ? (
            <EmptyState title={errorMessage(diff.error, t)} />
          ) : (
            <>
              {d!.local?.length ? (
                <div className="flex flex-col gap-2 rounded-lg bg-foreground/[0.04] p-3">
                  <label className="flex items-center justify-between gap-2 text-sm font-medium">
                    {t('packs.importLocal', { count: d!.local.length })}
                    <Switch checked={importLocal} disabled={syncing} onCheckedChange={setImportLocal} />
                  </label>
                  <p className="text-xs text-muted-foreground">{t('packs.importLocalHint')}</p>
                  <p className="max-h-24 overflow-auto break-all font-mono text-xs">{d!.local.join(', ')}</p>
                </div>
              ) : null}
              {empty && !d!.local?.length ? <p className="text-sm text-muted-foreground">{t('packs.sync.upToDate')}</p> : null}
              {groups.map(([key, names, tone]) =>
                names.length ? (
                  <div key={key} className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      {t(`packs.sync.${key}`)}
                      <Badge size="sm" variant={tone}>
                        {names.length}
                      </Badge>
                    </div>
                    <p className="max-h-28 overflow-y-auto text-[0.8125rem] text-muted-foreground">{names.join(', ')}</p>
                  </div>
                ) : null,
              )}
              {d!.overrides ? <p className="text-[0.8125rem] text-muted-foreground">{t('packs.sync.overrides', { count: d!.overrides })}</p> : null}
              {d!.manual.length ? <Alert variant="warning" title={t('packs.sync.manual')}>{d!.manual.join(', ')}</Alert> : null}
              {sync.isPending ? <JobProgress job={job} /> : null}
              <Button variant="accent" loading={syncing} disabled={syncing} onClick={() => {
                if (!client.isMutating({ mutationKey, exact: true })) sync.mutate()
              }}>
                <RiRefreshLine />
                {t('packs.sync.apply')}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function PackAutoSync({ serverId, packId, enabled, disabled, compact }: { serverId: string; packId: string; enabled: boolean; disabled?: boolean; compact?: boolean }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const change = useMutation({
    mutationFn: (on: boolean) => api.setPackAutoSync(serverId, packId, on),
    onSuccess: (server) => {
      client.setQueryData(keys.server(serverId), server)
      void client.invalidateQueries({ queryKey: keys.servers, exact: true })
      void client.invalidateQueries({ queryKey: keys.packs })
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  return (
    <Tooltip content={t('packs.servers.autoHint')}>
      <label className="inline-flex items-center gap-2 text-[0.8125rem] font-medium text-foreground">
        <Switch checked={enabled} disabled={disabled || change.isPending} onCheckedChange={(on) => change.mutate(on)} aria-label={t('packs.servers.auto')} />
        {compact ? <span className="@[21rem]:hidden">{t('packs.servers.autoShort')}</span> : null}
        <span className={compact ? 'hidden @[21rem]:inline' : undefined}>{t('packs.servers.auto')}</span>
      </label>
    </Tooltip>
  )
}

export function ServersDialog({ pack, open, onOpenChange }: Open & { pack: Pack }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const games = useGames()
  const servers = useQuery({ queryKey: keys.servers, queryFn: api.servers, enabled: open })
  const [syncing, setSyncing] = useState<{ id: string } | null>(null)
  const unlink = useMutation({
    mutationFn: (id: string) => api.unlinkPack(id),
    onSuccess: (server) => {
      client.setQueryData(keys.server(server.id), server)
      void client.invalidateQueries({ queryKey: keys.packs })
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const modded = new Set(games.data?.filter((g) => g.addons.some((a) => a.source === 'modrinth')).map((g) => g.id))
  const editable = new Set(servers.data?.filter((s) => s.access.manage || s.access.permissions.includes('addons')).map((s) => s.id))
  const linked = new Set(pack.servers.map((s) => s.id))
  const candidates = (servers.data ?? []).filter((s) => modded.has(s.game) && !linked.has(s.id) && (s.access.manage || s.access.permissions.includes('addons')))
  const [pick, setPick] = useState('')
  const selected = candidates.find((s) => s.id === pick)
  return (
    <>
      <Dialog open={open && !syncing} onOpenChange={onOpenChange}>
        <DialogContent title={t('packs.servers.title')} description={t('packs.servers.hint')} className="w-[min(94vw,38rem)]">
          <div className="flex flex-col gap-5 px-6 pb-6 pt-2">
            {pack.servers.length ? (
              <div className="@container flex flex-col gap-2">
                {pack.servers.map((s) => {
                  const server = servers.data?.find((item) => item.id === s.id)
                  const disabled = !editable.has(s.id)
                  return (
                    <div key={s.id} className="flex flex-col gap-3 rounded-xl bg-foreground/[0.04] p-3 @[31rem]:flex-row @[31rem]:items-center">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <ServerAvatar game={games.data?.find((game) => game.id === server?.game)} values={server?.variables ?? {}} icon={server?.icon} size={40} ring="var(--color-popover)" />
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-sm font-semibold [overflow-wrap:anywhere]">{s.name}</span>
                          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <StatusDot tone={s.outdated ? 'warning' : 'success'} />
                            {t(s.outdated ? 'packs.servers.outdated' : 'packs.servers.synced')}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <div className="mr-auto flex items-center @[31rem]:mr-2">
                          <PackAutoSync serverId={s.id} packId={pack.id} enabled={s.autoSync} disabled={disabled} compact />
                        </div>
                        <Button size="sm" variant={s.outdated ? 'accent' : 'secondary'} disabled={disabled} onClick={() => setSyncing({ id: s.id })}>
                          <RiRefreshLine />
                          {t('packs.history.sync')}
                        </Button>
                        <Tooltip content={t('packs.servers.unlink')}>
                          <Button size="icon-sm" variant="ghost" aria-label={t('packs.servers.unlink')} disabled={disabled} loading={unlink.isPending && unlink.variables === s.id} onClick={async () => {
                            if (await ask({ title: t('packs.link.unlinkTitle'), description: t('packs.link.unlinkHint'), confirm: t('packs.servers.unlink') })) unlink.mutate(s.id)
                          }}>
                            <RiLinkUnlinkM />
                          </Button>
                        </Tooltip>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t('packs.servers.none')}</p>
            )}
            {games.isPending || servers.isPending ? <Skeleton className="h-10" /> : games.error || servers.error ? (
              <p className="text-sm text-danger">{errorMessage(games.error ?? servers.error, t)}</p>
            ) : candidates.length ? (
              <div className="@container flex flex-col gap-2">
                <div className="text-sm font-medium">{t('packs.servers.link')}</div>
                <div className="flex flex-col gap-2 @[21rem]:flex-row">
                  <Select value={selected?.id} onValueChange={setPick} placeholder={t('packs.servers.pick')} options={candidates.map((s) => ({ value: s.id, label: s.name, hint: s.pack ? t('packs.servers.replaces', { name: s.pack.name }) : undefined }))} className="min-w-0 @[21rem]:flex-1" />
                  <Button variant="accent" disabled={!selected} onClick={() => selected && setSyncing({ id: selected.id })}>
                    {t('packs.servers.apply')}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{t('packs.servers.applyHint')}</p>
              </div>
            ) : !pack.servers.length ? <p className="text-xs text-muted-foreground">{t('packs.servers.noCandidates')}</p> : null}
          </div>
        </DialogContent>
      </Dialog>
      {syncing ? (
        <SyncDialog
          serverId={syncing.id}
          packId={pack.id}
          packName={pack.name}
          open
          onOpenChange={(next) => {
            if (!next) setSyncing(null)
          }}
          onSynced={() => setPick('')}
        />
      ) : null}
    </>
  )
}

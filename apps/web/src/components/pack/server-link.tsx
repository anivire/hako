import { RiEditFill, RiLinkUnlinkM, RiRefreshLine, RiStackFill } from '@remixicon/react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Server } from '@hako/shared'
import { Alert, Badge, Button, Card, Tooltip, toast } from '@hako/ui'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { ask } from '../../lib/confirm'
import { api } from '../../lib/api'
import { errorMessage, keys } from '../../lib/queries'
import { TLink } from '../transition-link'
import { runJob } from '../../lib/jobs'
import { JobProgress, LoaderBadge, PackAvatar } from './bits'
import { PackAutoSync, SyncDialog } from './dialogs'

export function PackLink({ server }: { server: Server & { pack: NonNullable<Server['pack']> } }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const unlink = useMutation({
    mutationFn: () => api.unlinkPack(server.id),
    onSuccess: (next) => {
      client.setQueryData(keys.server(server.id), next)
      void client.invalidateQueries({ queryKey: keys.addons(server.id) })
      void client.invalidateQueries({ queryKey: keys.packs })
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const pack = server.pack
  const status = pack.outdated ? t(pack.autoSync ? 'packs.servers.nextStart' : 'packs.link.outdated') : t('packs.link.synced')
  return (
    <>
      <Card className="@container p-4">
        <div className="flex flex-col gap-4 @[55rem]:flex-row @[55rem]:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <TLink to={`/packs/${pack.id}`} aria-label={pack.name} className="shrink-0">
              <PackAvatar icon={pack.icon} size={52} />
            </TLink>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <TLink to={`/packs/${pack.id}`} className="min-w-0 text-base font-semibold [overflow-wrap:anywhere] hover:text-accent">
                  {pack.name}
                </TLink>
                <Tooltip content={status}>
                  <Badge size="sm" variant={pack.outdated ? 'warning' : 'success'}>
                    {t(pack.outdated ? 'packs.servers.outdated' : 'packs.servers.synced')}
                  </Badge>
                </Tooltip>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <LoaderBadge loader={pack.loader} minecraft={pack.minecraft} />
                <Tooltip content={t('packs.link.revisionHint')}>
                  <span tabIndex={0} className="cursor-help text-xs text-muted-foreground">{t('packs.link.revision', { revision: pack.revision })}</span>
                </Tooltip>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 @[55rem]:shrink-0">
            <div className="flex w-full items-center justify-between @[32rem]:contents">
              <div className="@[32rem]:order-1 @[32rem]:mr-2">
                <PackAutoSync serverId={server.id} packId={pack.id} enabled={pack.autoSync} />
              </div>
              <Tooltip content={t('packs.servers.unlink')}>
                <Button
                  className="@[32rem]:order-4"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('packs.servers.unlink')}
                  loading={unlink.isPending}
                  onClick={async () => {
                    if (await ask({ title: t('packs.link.unlinkTitle'), description: t('packs.link.unlinkHint'), confirm: t('packs.servers.unlink') })) unlink.mutate()
                  }}
                >
                  <RiLinkUnlinkM />
                </Button>
              </Tooltip>
            </div>
            <Button size="sm" className="flex-auto @[32rem]:order-2 @[32rem]:flex-none" asChild>
              <TLink to={`/packs/${pack.id}`}><RiEditFill />{t('addons.editPack')}</TLink>
            </Button>
            <Button size="sm" className="flex-auto @[32rem]:order-3 @[32rem]:flex-none" variant={pack.outdated ? 'accent' : 'secondary'} onClick={() => setOpen(true)}>
              <RiRefreshLine />
              {t('packs.sync.short')}
            </Button>
          </div>
        </div>
      </Card>
      {open ? <SyncDialog serverId={server.id} packId={pack.id} packName={pack.name} open onOpenChange={setOpen} /> : null}
    </>
  )
}

export function PackImport({ server }: { server: Server }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const navigate = useNavigate()
  const run = useMutation({
    mutationFn: () => {
      const id = toast.loading(<JobProgress job={null} />)
      return runJob<{ server: Server; packId: string }>(api.importPack(server.id), (job) => toast.loading(<JobProgress job={job} />, { id })).then(
        (result) => {
          toast.success(t('packs.import.done'), { id })
          return result
        },
        (e: unknown) => {
          toast.error(errorMessage(e, t), { id })
          throw e
        },
      )
    },
    onSuccess: ({ server: next, packId }) => {
      client.setQueryData(keys.server(server.id), next)
      void client.invalidateQueries({ queryKey: keys.packs })
      void client.invalidateQueries({ queryKey: keys.addons(server.id) })
      navigate(`/packs/${packId}`)
    },
  })
  return (
    <Alert
      icon={<RiStackFill />}
      title={t('packs.import.title')}
      action={
        <Button size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
          <RiEditFill />
          {t('packs.import.button')}
        </Button>
      }
    >
      {t('packs.import.hint')}
    </Alert>
  )
}

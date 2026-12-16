import { RiEditFill, RiLinkUnlinkM, RiRefreshLine, RiStackFill } from '@remixicon/react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Server } from '@hako/shared'
import { Alert, Button, toast } from '@hako/ui'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { ask } from '../../lib/confirm'
import { api } from '../../lib/api'
import { errorMessage, keys } from '../../lib/queries'
import { TLink } from '../transition-link'
import { runJob } from '../../lib/jobs'
import { JobProgress } from './bits'
import { SyncDialog } from './dialogs'

export function PackLink({ server }: { server: Server & { pack: NonNullable<Server['pack']> } }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const unlink = useMutation({
    mutationFn: () => api.unlinkPack(server.id),
    onSuccess: (next) => {
      client.setQueryData(keys.server(server.id), next)
      void client.invalidateQueries({ queryKey: keys.packs })
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const pack = server.pack
  return (
    <>
      <Alert
        variant={pack.outdated ? 'warning' : 'info'}
        icon={<RiStackFill />}
        title={
          <>
            {t('packs.link.title')}{' '}
            <TLink to={`/packs/${pack.id}`} className="underline-offset-4 hover:underline">
              {pack.name}
            </TLink>
          </>
        }
        action={
          <div className="flex items-center gap-1">
            <Button size="sm" onClick={() => setOpen(true)}>
              <RiRefreshLine />
              {t('packs.sync.short')}
            </Button>
            <Button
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
          </div>
        }
      >
        {pack.outdated ? t('packs.link.outdated') : t('packs.link.synced')}
      </Alert>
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

import { RiCloseLine, RiErrorWarningFill, RiFileTextLine, RiForbid2Line, RiPuzzle2Fill, RiShareBoxLine } from '@remixicon/react'
import type { Server } from '@hako/shared'
import { Button, Card, Skeleton, Tooltip, toast } from '@hako/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api } from '../../lib/api'
import { can } from '../../lib/access'
import { errorMessage, keys } from '../../lib/queries'

export function CrashCard({ server }: { server: Server }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const key = ['crash', server.id, server.crash?.at]
  const report = useQuery({ queryKey: key, queryFn: () => api.crash(server.id) })
  const disable = useMutation({
    mutationFn: (path: string) => api.toggleAddon(server.id, path, false),
    onSuccess: () => {
      toast.success(t('crash.disabled'))
      client.invalidateQueries({ queryKey: key })
      client.invalidateQueries({ queryKey: keys.addons(server.id) })
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const share = useMutation({
    mutationFn: () => api.shareCrash(server.id),
    onSuccess: ({ url }) => {
      window.open(url, '_blank', 'noopener')
      void navigator.clipboard.writeText(url).catch(() => {})
      toast.success(t('crash.shared'))
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const dismiss = useMutation({
    mutationFn: () => api.dismissCrash(server.id),
    onSuccess: () => client.setQueryData<Server>(keys.server(server.id), (s) => s && { ...s, crash: null }),
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const data = report.data
  const crash = server.crash
  const folder = data?.file?.split('/').slice(0, -1).join('/') ?? ''
  const meta = [crash?.code !== null && crash?.code !== undefined ? t('crash.code', { code: crash.code }) : null, crash ? new Date(crash.at).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) : null].filter(Boolean).join(' · ')
  const actions = (
    <>
      {data?.file && can(server, 'files') ? (
        <Button size="sm" asChild>
          <Link to={{ search: new URLSearchParams({ tab: 'files', path: folder, file: data.file }).toString() }}>
            <RiFileTextLine />
            {t('crash.openReport')}
          </Link>
        </Button>
      ) : null}
      <Tooltip content={t('crash.shareHint')}>
        <Button size="sm" loading={share.isPending} onClick={() => share.mutate()}>
          <RiShareBoxLine />
          {t('crash.share')}
        </Button>
      </Tooltip>
    </>
  )
  return (
    <Card className="mb-3 bg-danger-soft p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-danger text-white [&_svg]:size-[1.125rem]">
          <RiErrorWarningFill />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 text-[0.9375rem] font-semibold tracking-tight text-danger">
            {t('crash.title')}
            {meta ? <span className="text-sm font-normal text-subtle-foreground">{meta}</span> : null}
          </div>
          {report.isPending ? <Skeleton className="mt-1 h-5 w-56 max-w-full" /> : <div className="break-words text-sm text-muted-foreground">{data?.title ?? t('crash.noDetails')}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="hidden items-center gap-1.5 sm:flex">{actions}</div>
          <Tooltip content={t('crash.dismiss')}>
            <Button variant="ghost" size="icon-sm" aria-label={t('crash.dismiss')} loading={dismiss.isPending} onClick={() => dismiss.mutate()}>
              <RiCloseLine />
            </Button>
          </Tooltip>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5 sm:hidden">{actions}</div>
      {data?.cause ? <p className="mt-3 break-words rounded-lg bg-background/60 px-3 py-2.5 font-mono text-xs leading-relaxed text-muted-foreground">{data.cause}</p> : null}
      {data?.suspects.length ? (
        <div className="mt-4">
          <div className="mb-1 text-sm font-semibold text-danger">{t('crash.suspects')}</div>
          <ul className="-mx-2.5">
            {data.suspects.map((s) => (
              <li key={s.path} className="flex items-center gap-3 rounded-lg px-2.5 py-2 hover:bg-danger/10">
                <RiPuzzle2Fill className="size-4 shrink-0 text-subtle-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{s.id ?? s.name}</div>
                  <div className="truncate font-mono text-xs text-subtle-foreground">{s.path}</div>
                </div>
                {can(server, 'addons') ? (
                  <Button variant="ghost" size="sm" loading={disable.isPending && disable.variables === s.path} onClick={() => disable.mutate(s.path)}>
                    <RiForbid2Line />
                    {t('crash.disable')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  )
}

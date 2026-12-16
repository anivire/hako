import { RiArrowLeftLine, RiArrowUpCircleFill, RiDownloadFill, RiFolderSettingsFill, RiHistoryFill, RiServerFill, RiSettings3Fill } from '@remixicon/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PACK_TYPES, type Pack } from '@hako/shared'
import { Alert, Button, Dialog, DialogContent, EmptyState, Skeleton, StatusDot, Tooltip, cn, toast } from '@hako/ui'
import { type CSSProperties, startTransition, useCallback, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { Page } from '../components/app-shell'
import { ColumnResizer, useColumnWidths } from '../components/column-resizer'
import { LoaderBadge, PackAvatar } from '../components/pack/bits'
import { PackContents, type Selection } from '../components/pack/contents'
import { ProjectDetails } from '../components/pack/details'
import { RetargetDialog, ServersDialog, SettingsDialog, UpdatesDialog } from '../components/pack/dialogs'
import { PackHistory } from '../components/pack/history'
import { PackProblems, ProblemsLabel } from '../components/pack/problems'
import { PackSearch } from '../components/pack/search'
import { ServerFiles, UploadManager } from '../components/server/files'
import { TLink } from '../components/transition-link'
import { api, packScope } from '../lib/api'
import { formatBytes } from '../lib/format'
import { errorMessage, keys } from '../lib/queries'

const WIDE = '(min-width: 110rem)'

function useWide() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(WIDE)
      query.addEventListener('change', notify)
      return () => query.removeEventListener('change', notify)
    },
    () => window.matchMedia(WIDE).matches,
  )
}

type Dialogs = 'updates' | 'retarget' | 'servers' | 'settings' | 'problems' | 'history' | 'files' | null

const DRAWER = 'left-auto right-0 top-0 h-dvh max-h-dvh w-[min(100vw,40rem)] translate-x-0 translate-y-0 rounded-none animate-drawer'

function Header({ pack, onDialog }: { pack: Pack; onDialog: (dialog: Dialogs) => void }) {
  const { t } = useTranslation()
  return (
    <div className="mb-4 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <Tooltip content={t('packs.title')}>
            <Button variant="ghost" size="icon" asChild>
              <TLink to="/packs" aria-label={t('packs.title')}>
                <RiArrowLeftLine />
              </TLink>
            </Button>
          </Tooltip>
          <PackAvatar icon={pack.icon} size={72} />
          <div className="flex min-w-0 flex-col justify-between gap-1 self-stretch">
            <h1 className="break-words text-2xl font-semibold tracking-tight">{pack.name}</h1>
            <div className="flex flex-wrap items-center gap-2">
              <Tooltip content={t('packs.retarget.title')}>
                <button type="button" className="cursor-pointer rounded-full transition-opacity hover:opacity-80" onClick={() => onDialog('retarget')}>
                  <LoaderBadge loader={pack.loader} minecraft={pack.minecraft} />
                </button>
              </Tooltip>
              <span className="text-xs text-subtle-foreground">
                {[
                  ...PACK_TYPES.filter((type) => pack.counts[type]).map((type) => t(`packs.count.${type}`, { count: pack.counts[type] })),
                  formatBytes(pack.size),
                ].join(' · ')}
              </span>
            </div>
          </div>
        </div>
        <Actions pack={pack} onDialog={onDialog} />
      </div>
      {pack.description ? <p className="max-w-2xl text-sm text-muted-foreground">{pack.description}</p> : null}
    </div>
  )
}

function ExportButton({ pack }: { pack: Pack }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    const id = toast.loading(t('packs.exportBuilding'))
    try {
      const blob = await api.exportPack(pack.id, (done, total) => toast.loading(total ? t('packs.exportDownloading', { percent: Math.min(99, Math.round((done / total) * 100)) }) : t('packs.exportBuilding'), { id }))
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${pack.name}.mrpack`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      toast.success(t('packs.exportDone', { name: pack.name }), { id })
    } catch (e) {
      toast.error(errorMessage(e, t), { id })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button variant="accent" disabled={busy} onClick={() => void run()}>
      <RiDownloadFill />
      {t('packs.export')}
    </Button>
  )
}

function Actions({ pack, onDialog }: { pack: Pack; onDialog: (dialog: Dialogs) => void }) {
  const { t } = useTranslation()
  const outdated = pack.servers.some((s) => s.outdated)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button onClick={() => onDialog('problems')}>
        <ProblemsLabel problems={pack.problems} />
      </Button>
      <Button onClick={() => onDialog('files')}>
        <RiFolderSettingsFill />
        {t('packs.tabs.files')}
      </Button>
      <Button onClick={() => onDialog('updates')}>
        <RiArrowUpCircleFill />
        {t('packs.updates.button')}
      </Button>
      <Button onClick={() => onDialog('servers')}>
        <RiServerFill />
        {t('packs.servers.button', { count: pack.servers.length })}
        {outdated ? <StatusDot tone="warning" /> : null}
      </Button>
      <ExportButton pack={pack} />
      <Tooltip content={t('packs.history.title')}>
        <Button variant="ghost" size="icon" aria-label={t('packs.history.title')} onClick={() => onDialog('history')}>
          <RiHistoryFill />
        </Button>
      </Tooltip>
      <Button variant="ghost" size="icon" aria-label={t('packs.settings.title')} onClick={() => onDialog('settings')}>
        <RiSettings3Fill />
      </Button>
    </div>
  )
}

function Builder({ pack, onPack, selected, setSelected }: { pack: Pack; onPack: (pack: Pack) => void; selected: Selection | null; setSelected: (selection: Selection | null) => void }) {
  const { t } = useTranslation()
  const wide = useWide()
  const three = useColumnWidths('hako:pack-columns-3', [1, 1, 1.1])
  const two = useColumnWidths('hako:pack-columns-2', [1, 1])
  const columns = wide ? three : two
  const details = selected ? <ProjectDetails key={`${selected.platform}:${selected.id}`} pack={pack} selection={selected} onPack={onPack} onSelect={setSelected} onClose={wide ? () => setSelected(null) : undefined} /> : null
  return (
    <div className="flex flex-col lg:relative lg:min-h-[36rem] lg:flex-1">
      <div className="grid gap-4 lg:absolute lg:inset-0 lg:grid-rows-[minmax(0,1fr)] lg:gap-0 lg:[grid-template-columns:var(--cols)]" style={{ '--cols': columns.template } as CSSProperties}>
        <div className="min-h-0 scrollbar-none lg:overflow-y-auto">
          <PackContents pack={pack} onPack={onPack} onSelect={setSelected} selected={selected} />
        </div>
        <ColumnResizer columns={columns} index={0} label={t('packs.resize')} className="hidden lg:flex" />
        <div className="min-h-0 scrollbar-none lg:overflow-y-auto">
          <PackSearch pack={pack} onPack={onPack} onSelect={setSelected} selected={selected} />
        </div>
        {wide ? <ColumnResizer columns={columns} index={1} label={t('packs.resize')} className="hidden lg:flex" /> : null}
        {wide ? (
          details ? (
            <div className="max-h-full min-h-0 self-start overflow-y-auto rounded-xl bg-surface p-4 scrollbar-none">{details}</div>
          ) : (
            <EmptyState className="h-full" title={t('packs.details.placeholderTitle')} description={t('packs.details.placeholder')} />
          )
        ) : (
          <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
            {selected ? (
              <DialogContent title={<span className="sr-only">{t('packs.details.title')}</span>} className="w-[min(96vw,44rem)]">
                <div className="px-6 pb-6">{details}</div>
              </DialogContent>
            ) : null}
          </Dialog>
        )}
      </div>
    </div>
  )
}

function Overrides({ pack }: { pack: Pack }) {
  const { t } = useTranslation()
  const scope = { id: packScope(pack.id) }
  return (
    <div className="flex flex-col gap-4">
      <Alert variant="info" title={t('packs.overrides.title')}>
        <ul className="mt-1 list-disc pl-4">
          <li>
            <code className="font-mono">overrides/</code> — {t('packs.overrides.both')}
          </li>
          <li>
            <code className="font-mono">client-overrides/</code> — {t('packs.overrides.client')}
          </li>
          <li>
            <code className="font-mono">server-overrides/</code> — {t('packs.overrides.server')}
          </li>
        </ul>
      </Alert>
      <ServerFiles server={scope} sftp={false} />
      <UploadManager server={scope} />
    </div>
  )
}

export function PackPage() {
  const { t } = useTranslation()
  const { id = '' } = useParams()
  const client = useQueryClient()
  const [selected, setSelectedNow] = useState<Selection | null>(null)
  const setSelected = useCallback((next: Selection | null) => startTransition(() => setSelectedNow(next)), [])
  const [dialog, setDialog] = useState<Dialogs>(null)
  const pack = useQuery({ queryKey: keys.pack(id), queryFn: () => api.pack(id) })
  const onPack = useCallback(
    (next: Pack) => {
      client.setQueryData(keys.pack(id), next)
      void client.invalidateQueries({ queryKey: keys.packs, exact: true })
    },
    [client, id],
  )
  if (pack.isPending)
    return (
      <Page className="lg:pb-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Skeleton className="size-9 rounded-lg" />
            <Skeleton className="size-[72px] rounded-[22%]" />
            <div className="flex flex-col gap-2">
              <Skeleton className="h-7 w-48" />
              <Skeleton className="h-5 w-64" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-9 w-36" />
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-9 w-40" />
            <Skeleton className="size-9" />
            <Skeleton className="size-9" />
          </div>
        </div>
        <div className="grid gap-4 lg:min-h-[36rem] lg:flex-1 lg:grid-cols-2 min-[110rem]:grid-cols-[1fr_1fr_1.1fr]">
          {[0, 1, 2].map((i) => (
            <div key={i} className={cn('flex flex-col gap-3', i === 2 && 'hidden min-[110rem]:flex')}>
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-96 w-full lg:flex-1" />
            </div>
          ))}
        </div>
      </Page>
    )
  if (pack.error)
    return (
      <Page>
        <EmptyState title={errorMessage(pack.error, t)} />
      </Page>
    )
  const p = pack.data
  const close = (open: boolean) => !open && setDialog(null)
  return (
    <Page className="lg:pb-4">
      <Header pack={p} onDialog={setDialog} />
      <Builder pack={p} onPack={onPack} selected={selected} setSelected={setSelected} />
      <Dialog open={dialog === 'problems'} onOpenChange={close}>
        <DialogContent title={t('packs.tabs.problems')} className={DRAWER}>
          <div className="px-6 pb-6">
            <PackProblems
              pack={p}
              onPack={onPack}
              selected={selected}
              onOpen={(selection) => {
                setSelected(selection)
                setDialog(null)
              }}
            />
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === 'files'} onOpenChange={close}>
        <DialogContent title={t('packs.tabs.files')} className={cn(DRAWER, 'w-[min(100vw,60rem)]')}>
          <div className="px-6 pb-6 pt-2">
            <Overrides pack={p} />
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === 'history'} onOpenChange={close}>
        <DialogContent title={t('packs.history.title')} className={DRAWER}>
          <div className="px-6 pb-6 pt-2">
            <PackHistory pack={p} />
          </div>
        </DialogContent>
      </Dialog>
      <UpdatesDialog pack={p} onPack={onPack} open={dialog === 'updates'} onOpenChange={close} />
      {dialog === 'retarget' ? <RetargetDialog pack={p} onPack={onPack} open onOpenChange={close} /> : null}
      {dialog === 'settings' ? <SettingsDialog pack={p} onPack={onPack} open onOpenChange={close} /> : null}
      <ServersDialog pack={p} open={dialog === 'servers'} onOpenChange={close} />
    </Page>
  )
}

import { RiDownload2Fill, RiScales3Fill, RiTimeFill, RiAddFill, RiArrowDownSLine, RiArrowRightSLine, RiBookOpenFill, RiBugFill, RiCheckFill, RiCloseFill, RiCodeSSlashFill, RiDiscordFill, RiExternalLinkLine, RiGlobalFill, RiHeartFill, RiHistoryFill, RiImageFill, RiInformationFill, RiNodeTree, RiErrorWarningFill } from '@remixicon/react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { type Pack, type PackAuthor, type PackDependency, type PackProjectDetails, type PackVersion, dependencyFor, requiredBy, satisfies } from '@hako/shared'
import { Badge, Button, EmptyState, Segmented, Skeleton, Spinner, Switch, Tooltip, cn, toast } from '@hako/ui'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GalleryViewer } from '../gallery-viewer'
import { api } from '../../lib/api'
import { formatBytes } from '../../lib/format'
import { errorMessage } from '../../lib/queries'
import { PlatformMark } from '../provider-icon'
import { ProjectIcon, RichText, SideBadge } from './bits'
import { ManualUpload, type Selection } from './contents'
import { type Catalog, useAddEntry } from './search'

type Tab = 'about' | 'versions' | 'dependencies' | 'gallery'

const linkHost = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www./, '')
  } catch {
    return url
  }
}

const LINK_ICONS = { source: RiCodeSSlashFill, issues: RiBugFill, wiki: RiBookOpenFill, discord: RiDiscordFill, website: RiGlobalFill, donate: RiHeartFill }

function Changelog({ pack, selection, version }: { pack: Catalog; selection: Selection; version: PackVersion }) {
  const { t } = useTranslation()
  const remote = useQuery({ queryKey: ['pack-changelog', selection.platform, selection.id, version.id], queryFn: () => api.packChangelog(pack.id, selection.platform, selection.id, version.id), enabled: !version.changelog, staleTime: Infinity })
  const text = version.changelog ?? remote.data?.changelog
  if (!version.changelog && remote.isPending) return <Spinner className="m-2" />
  return text ? <RichText source={text} format={version.format} className="rounded-lg bg-inset p-3 text-[0.8125rem] dark:bg-foreground/[0.04]" /> : <p className="px-1 text-xs text-muted-foreground">{t('packs.details.noChangelog')}</p>
}

function Versions({ pack, selection, versions, current, onUse, busy }: { pack: Catalog; selection: Selection; versions: PackVersion[]; current: string | null; onUse: (versionId: string) => void; busy: string | null }) {
  const { t, i18n } = useTranslation()
  const local = 'serverId' in pack
  const locked = local && (!pack.platforms.includes(selection.platform) || pack.entries.some((e) => e.platform === selection.platform && e.projectId === selection.id && e.fromPack))
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<string | null>(current)
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' })
  const list = all ? versions : versions.filter((v) => v.compatible || v.id === current)
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 self-end text-[0.8125rem] text-muted-foreground">
        <Switch checked={all} onCheckedChange={setAll} />
        {t('packs.details.allVersions')}
      </label>
      {!list.length ? <EmptyState title={t('packs.details.noVersions')} /> : null}
      {list.map((v) => (
        <div key={v.id} className={cn('flex flex-col rounded-lg', v.id === current && 'bg-accent-soft/50')}>
          <div className="flex items-center gap-2 px-2 py-1.5">
            <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-start gap-1.5 text-left" onClick={() => setOpen(open === v.id ? null : v.id)}>
              {open === v.id ? <RiArrowDownSLine className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <RiArrowRightSLine className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="break-all font-mono text-[0.8125rem]">{v.version}</span>
                  {v.channel !== 'release' ? (
                    <Badge size="sm" variant={v.channel === 'beta' ? 'info' : 'warning'}>
                      {v.channel}
                    </Badge>
                  ) : null}
                  {!v.compatible ? (
                    <Badge size="sm" variant="danger">
                      {t('packs.details.incompatible')}
                    </Badge>
                  ) : null}
                  {v.manual ? (
                    <Badge size="sm" variant="warning">
                      {t('packs.manual.badge')}
                    </Badge>
                  ) : null}
                </span>
                <span className="block truncate text-xs text-subtle-foreground">{[date.format(new Date(v.publishedAt)), formatBytes(v.size), v.loaders.join(', '), v.gameVersions.slice(-4).join(', ')].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
            {v.id === current ? (
              <Badge variant="accent" className="shrink-0">
                <RiCheckFill />
                {t('packs.details.current')}
              </Badge>
            ) : (
              <Button size="sm" variant="secondary" className="shrink-0" loading={busy === v.id} disabled={Boolean(busy) || locked || (local && (!v.compatible || v.manual))} onClick={() => onUse(v.id)}>
                {current ? t('packs.details.use') : t('serverId' in pack ? 'addons.install' : 'packs.add')}
              </Button>
            )}
          </div>
          {open === v.id ? (
            <div className="px-2 pb-2">
              <Changelog pack={pack} selection={selection} version={v} />
            </div>
          ) : null}
        </div>
      ))}
    </div>
  )
}

function DependencyList({ pack, title, deps, onSelect, onAdd, busy }: { pack: Catalog; title: string; deps: PackDependency[]; onSelect: (selection: Selection) => void; onAdd?: (dep: PackDependency) => void; busy: string | null }) {
  const { t } = useTranslation()
  if (!deps.length) return null
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1.5 px-2 pb-1 text-xs font-medium uppercase tracking-wide text-subtle-foreground">
        {title}
        <span className="font-mono normal-case">{deps.length}</span>
      </div>
      {deps.map((d) => {
        const have = pack.entries.find((e) => satisfies(e, d))
        const missing = !have && d.kind === 'required'
        const status = d.kind === 'incompatible' ? (have ? t('packs.details.conflict') : t('serverId' in pack ? 'addons.notInstalled' : 'packs.details.notInPack')) : have ? have.version : missing ? t('serverId' in pack ? 'addons.missingRequired' : 'packs.details.missingDep') : t('serverId' in pack ? 'addons.notInstalled' : 'packs.details.notInPack')
        return (
          <div key={`${d.platform}:${d.projectId}`} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-muted">
            <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left" onClick={() => onSelect({ platform: d.platform, id: d.projectId })}>
              <ProjectIcon src={have?.icon ?? null} type={have?.type ?? 'mod'} className={cn('size-8', !have && 'opacity-60')} />
              <span className="min-w-0 flex-1">
                <span className={cn('flex items-center gap-1.5 text-sm', !have && !missing && 'text-muted-foreground')}>
                  <PlatformMark id={d.platform} />
                  <span className="truncate font-medium">{d.name}</span>
                </span>
                <span className={cn('flex items-center gap-1 truncate text-xs', missing || (have && d.kind === 'incompatible') ? 'text-danger' : 'text-subtle-foreground')}>
                  {missing ? <RiErrorWarningFill className="size-3.5 shrink-0" /> : null}
                  <span className="truncate">{status}</span>
                </span>
              </span>
            </button>
            {have && d.kind !== 'incompatible' ? (
              <Tooltip content={t('serverId' in pack ? 'addons.installed' : 'packs.inPack')}>
                <span role="img" aria-label={t('serverId' in pack ? 'addons.installed' : 'packs.inPack')} className="grid size-8 shrink-0 place-items-center rounded-md bg-success-soft text-success [&_svg]:size-3.5">
                  <RiCheckFill />
                </span>
              </Tooltip>
            ) : !have && onAdd && d.kind !== 'incompatible' && (!('serverId' in pack) || pack.platforms.includes(d.platform)) ? (
              <Tooltip content={t('serverId' in pack ? 'addons.install' : 'packs.add')}>
                <Button size="icon-sm" variant={missing ? 'accent' : undefined} className="shrink-0" aria-label={t('serverId' in pack ? 'addons.install' : 'packs.add')} loading={busy === d.projectId} onClick={() => onAdd(d)}>
                  <RiAddFill />
                </Button>
              </Tooltip>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

function Header({ project, pack, selection, action, onClose, onAuthor }: { onAuthor?: (author: PackAuthor) => void; project: PackProjectDetails; pack: Catalog; selection: Selection; action: ReactNode; onClose?: () => void }) {
  const { t, i18n } = useTranslation()
  const compact = new Intl.NumberFormat(i18n.language, { notation: 'compact' })
  const full = new Intl.NumberFormat(i18n.language)
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' })
  const entry = pack.entries.find((e) => e.platform === selection.platform && e.projectId === selection.id)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <ProjectIcon src={project.icon} type={project.type} className="size-[4.5rem] rounded-[22%]" />
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 self-stretch">
          <div className="flex items-start gap-2">
            <h2 className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-lg font-semibold leading-6 tracking-tight">
              <PlatformMark id={project.platform} className="size-4 shrink-0" />
              <span className="break-words">{project.name}</span>
              <span className="flex items-center gap-1.5">
                <a href={project.url} target="_blank" rel="noreferrer" aria-label={t('packs.openPage')} className="text-subtle-foreground hover:text-foreground">
                  <RiExternalLinkLine className="size-4" />
                </a>
              </span>
            </h2>
            <div className="-my-1 flex shrink-0 items-center gap-1">
              {action}
              {onClose ? (
                <Button variant="ghost" size="icon-sm" aria-label={t('common.close')} onClick={onClose}>
                  <RiCloseFill />
                </Button>
              ) : null}
            </div>
          </div>
          <div className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
            <span className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground" title={t('packs.downloads', { count: full.format(project.downloads) })}>
              <RiDownload2Fill className="size-4 text-accent" />
              {compact.format(project.downloads)}
            </span>
            {project.authors.slice(0, 3).map((author) => (
              onAuthor ? (
                <button key={author.id} type="button" className="min-w-0 cursor-pointer truncate underline underline-offset-2 hover:text-accent" onClick={() => onAuthor(author)}>
                  {author.name}
                </button>
              ) : <span key={author.id} className="truncate">{author.name}</span>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {entry ? (
              <Badge size="sm" variant="success">
                <RiCheckFill />
                {t('serverId' in pack ? 'addons.installed' : 'packs.inPack')}
              </Badge>
            ) : null}
            {entry?.side ? <SideBadge side={entry.side} /> : project.side ? <SideBadge side={project.side} /> : null}
            {project.categories.slice(0, 6).map((c) => (
              <Badge key={c} size="sm" variant="neutral" className="capitalize">
                {c.replace(/-/g, ' ')}
              </Badge>
            ))}
          </div>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{project.summary}</p>
      {project.links.length ? (
        <div className="flex flex-wrap gap-1.5">
          {project.links.map((l) => {
            const Icon = LINK_ICONS[l.kind]
            return (
              <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="inline-flex h-7 items-center gap-1.5 rounded-md bg-field px-2.5 text-xs text-muted-foreground transition-colors hover:bg-field-hover hover:text-foreground">
                <Icon className="size-3.5 shrink-0" />
                {l.kind === 'donate' ? linkHost(l.url) : t(`packs.details.links.${l.kind}`)}
              </a>
            )
          })}
        </div>
      ) : null}
      <dl className="grid grid-cols-3 gap-2">
        {[
          { icon: RiDownload2Fill, label: t('packs.details.stats.downloads'), value: full.format(project.downloads) },
          { icon: RiTimeFill, label: t('packs.details.stats.updated'), value: project.updatedAt ? date.format(new Date(project.updatedAt)) : '—' },
          { icon: RiScales3Fill, label: t('packs.details.stats.license'), value: project.license ?? '—' },
        ].map(({ icon: Icon, label, value }) => (
          <div key={label} className="min-w-0 rounded-lg bg-inset px-3 py-2 dark:bg-foreground/[0.04]">
            <dt className="flex items-center gap-1.5 text-xs text-subtle-foreground">
              <Icon className="size-3.5 shrink-0" />
              {label}
            </dt>
            <dd className="mt-0.5 truncate text-sm font-medium" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {entry && 'downloadUrl' in entry && entry.downloadUrl === null && !entry.uploaded ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2 text-[0.8125rem]">
          <span>{t('packs.manual.hint')}</span>
        </div>
      ) : null}
    </div>
  )
}

export function ProjectDetails({ pack, selection, onPack, onSelect, onClose, onAuthor }: { onAuthor?: (author: PackAuthor) => void; pack: Catalog; selection: Selection; onPack?: (pack: Pack) => void; onSelect: (selection: Selection) => void; onClose?: () => void }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<Tab>(selection.tab ?? 'about')
  const [viewing, setViewing] = useState<number | null>(null)
  const project = useQuery({ queryKey: ['pack-project', selection.platform, selection.id], queryFn: () => api.packProject(pack.id, selection.platform, selection.id), staleTime: 600_000 })
  const versions = useQuery({ queryKey: ['pack-versions', pack.id, pack.minecraft, pack.loader, selection.platform, selection.id], queryFn: () => api.packVersions(pack, selection.platform, selection.id), staleTime: 600_000 })
  const entry = pack.entries.find((e) => e.platform === selection.platform && e.projectId === selection.id)
  const add = useAddEntry(pack, onPack)
  const change = useMutation({
    mutationFn: (versionId: string) => {
      if (!entry || !('id' in entry)) throw new Error('PACK_ENTRY_NOT_FOUND')
      return api.updatePackEntry(pack.id, entry.id, { versionId })
    },
    onSuccess: onPack,
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  if (project.isPending)
    return (
      <div className="flex flex-col gap-3">
        <div className="flex gap-3">
          <Skeleton className="size-14" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-3 w-3/4" />
          </div>
        </div>
        <Skeleton className="h-40" />
      </div>
    )
  if (project.error) return <EmptyState title={errorMessage(project.error, t)} />
  const p = project.data
  const used = versions.data?.find((v) => v.id === entry?.versionId) ?? versions.data?.find((v) => v.compatible && v.channel === 'release') ?? versions.data?.find((v) => v.compatible)
  const deps = ((entry && 'dependencies' in entry ? entry.dependencies : undefined) ?? used?.dependencies ?? []).map((d) => dependencyFor(d, pack.loader))
  const dependents = entry && 'dependencies' in entry && !('serverId' in pack) ? requiredBy(pack.entries, entry) : []
  const busyVersion = change.isPending ? (change.variables ?? null) : add.isPending && add.variables?.projectId === selection.id ? (add.variables.versionId ?? null) : null
  const busyDep = add.isPending ? (add.variables?.projectId ?? null) : null
  const tabs = [
    { value: 'about' as const, label: t('packs.details.about'), icon: <RiInformationFill /> },
    { value: 'versions' as const, label: t('packs.details.versions'), icon: <RiHistoryFill />, count: versions.data?.filter((v) => v.compatible).length },
    { value: 'dependencies' as const, label: t('packs.details.dependencies'), icon: <RiNodeTree />, count: deps.length + dependents.length || undefined },
    ...(p.gallery.length ? [{ value: 'gallery' as const, label: t('packs.details.gallery'), icon: <RiImageFill />, count: p.gallery.length }] : []),
  ]
  return (
    <div className="flex flex-col gap-3">
      <Header
        project={p}
        pack={pack}
        selection={selection}
        onClose={onClose}
        onAuthor={onAuthor}
        action={
          entry ? null : (
            <Button size="sm" variant="accent" loading={add.isPending && add.variables?.projectId === selection.id} disabled={(versions.isSuccess && !used) || ('serverId' in pack && (!pack.platforms.includes(selection.platform) || !used || used.manual))} onClick={() => add.mutate({ platform: selection.platform, projectId: selection.id })}>
              <RiAddFill />
              {versions.isSuccess && !used ? t('packs.details.noCompatible') : t('serverId' in pack ? 'addons.install' : 'packs.add')}
            </Button>
          )
        }
      />
      {entry && 'downloadUrl' in entry && entry.downloadUrl === null && !entry.uploaded && !('serverId' in pack) && onPack ? <ManualUpload pack={pack} entry={entry} onPack={onPack} /> : null}
      <Segmented size="sm" value={tab} onChange={setTab} options={tabs} className="flex w-full [&>button]:flex-1" />
      {tab === 'about' ? <RichText source={p.body || p.summary} format={p.format} /> : null}
      {tab === 'versions' ? (
        versions.isPending ? (
          <Skeleton className="h-40" />
        ) : versions.error ? (
          <EmptyState title={errorMessage(versions.error, t)} />
        ) : (
          <Versions pack={pack} selection={selection} versions={versions.data} current={entry?.versionId ?? null} busy={busyVersion} onUse={(versionId) => (entry && !('serverId' in pack) ? change.mutate(versionId) : add.mutate({ platform: selection.platform, projectId: selection.id, versionId }))} />
        )
      ) : null}
      {tab === 'dependencies' ? (
        <div className="flex flex-col gap-4">
          {!deps.length && !dependents.length ? <p className="text-sm text-muted-foreground">{t('packs.details.noDependencies')}</p> : null}
          <DependencyList pack={pack} title={t('packs.details.required')} deps={deps.filter((d) => d.kind === 'required')} onSelect={onSelect} onAdd={(d) => add.mutate({ platform: d.platform, projectId: d.projectId })} busy={busyDep} />
          <DependencyList pack={pack} title={t('packs.details.optional')} deps={deps.filter((d) => d.kind === 'optional')} onSelect={onSelect} onAdd={(d) => add.mutate({ platform: d.platform, projectId: d.projectId })} busy={busyDep} />
          <DependencyList pack={pack} title={t('packs.details.conflicts')} deps={deps.filter((d) => d.kind === 'incompatible')} onSelect={onSelect} busy={busyDep} />
          {dependents.length ? (
            <div className="flex flex-col gap-1">
              <div className="px-2 text-xs font-medium uppercase tracking-wide text-subtle-foreground">{t('packs.details.dependents')}</div>
              {dependents.map((e) => (
                <button key={e.id} type="button" className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted" onClick={() => e.platform !== 'local' && onSelect({ platform: e.platform, id: e.projectId })}>
                  <ProjectIcon src={e.icon} type={e.type} className="size-6" />
                  <span className="truncate">{e.name}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {tab === 'gallery' ? (
        <div className="grid grid-cols-2 gap-2">
          {p.gallery.map((g, i) => (
            <button key={g.url} type="button" onClick={() => setViewing(i)} className="group relative cursor-zoom-in overflow-hidden rounded-lg bg-field text-left">
              <img src={g.thumb} alt={g.title ?? ''} loading="lazy" referrerPolicy="no-referrer" className="aspect-video w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
              {g.title ? <span className="absolute inset-x-0 bottom-0 truncate bg-linear-to-t from-black/70 to-transparent px-2.5 pb-1.5 pt-5 text-xs font-medium text-white">{g.title}</span> : null}
            </button>
          ))}
          <GalleryViewer items={p.gallery} index={viewing} onIndex={setViewing} name={p.name} />
        </div>
      ) : null}
    </div>
  )
}

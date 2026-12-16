import { RiCheckFill, RiArrowDownSLine, RiArrowRightSLine, RiDeleteBinFill, RiErrorWarningFill, RiExternalLinkLine, RiFileUploadFill, RiMore2Fill, RiPushpinFill, RiSearchFill, RiSortDesc, RiStarFill, RiStackFill, RiArrowLeftRightFill, RiComputerFill, RiServerFill } from '@remixicon/react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { PACK_TYPES, type Pack, type PackEntry, type PackEntryType, type PackProblem, type PackSide, packOrphans, requiredBy, satisfies } from '@hako/shared'
import { Badge, Button, Card, Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, Input, Segmented, Switch, Tooltip, cn, toast } from '@hako/ui'
import type { TFunction } from 'i18next'
import { type ReactNode, memo, useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { formatBytes } from '../../lib/format'
import { errorMessage, keys } from '../../lib/queries'
import { PlatformMark } from '../provider-icon'
import { ProjectIcon, SideBadge, TYPE_ICONS } from './bits'

export interface Selection {
  platform: PackEntry['platform']
  id: string
  tab?: 'versions'
}

type Filter = 'all' | PackSide
type Sort = 'name' | 'recent' | 'disabled'
const SORT_LABELS = { name: 'packs.sortName', recent: 'packs.sortRecent', disabled: 'packs.sortDisabled' } as const

interface Props {
  pack: Pack
  onPack: (pack: Pack) => void
  onSelect: (selection: Selection) => void
  selected: Selection | null
}

function useEntryAction(packId: string, onPack: (pack: Pack) => void) {
  const { t } = useTranslation()
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: Parameters<typeof api.updatePackEntry>[2] }) => api.updatePackEntry(packId, id, patch),
    onMutate: ({ id, patch }) => {
      const before = client.getQueryData<Pack>(keys.pack(packId))
      if (before && !patch.versionId) client.setQueryData<Pack>(keys.pack(packId), { ...before, entries: before.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) })
      return before
    },
    onSuccess: onPack,
    onError: (e, _vars, before) => {
      if (before) client.setQueryData(keys.pack(packId), before)
      toast.error(errorMessage(e, t))
    },
  })
}

export function manualUrl(entry: Pick<PackEntry, 'url' | 'versionId'>) {
  return entry.url ? `${entry.url}/files/${entry.versionId}` : null
}

export function ManualUpload({ pack, entry, onPack, compact }: { pack: Pack; entry: PackEntry; onPack: (pack: Pack) => void; compact?: boolean }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const upload = useMutation({
    mutationFn: (file: File) => api.uploadPackJar(pack.id, entry.id, file),
    onSuccess: (next) => {
      onPack(next)
      toast.success(t('packs.manual.uploaded', { name: entry.name }))
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const link = manualUrl(entry)
  return (
    <span className="inline-flex items-center gap-1">
      {link ? (
        <Button asChild size="sm" variant="ghost">
          <a href={link} target="_blank" rel="noreferrer">
            <RiExternalLinkLine />
            {compact ? null : t('packs.manual.download')}
          </a>
        </Button>
      ) : null}
      <Button size="sm" variant="secondary" loading={upload.isPending} onClick={() => input.current?.click()}>
        <RiFileUploadFill />
        {compact ? null : t('packs.manual.upload')}
      </Button>
      <input
        ref={input}
        type="file"
        accept=".jar,.zip"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) upload.mutate(file)
        }}
      />
    </span>
  )
}

export function problemText(problem: PackProblem, byId: Map<number, PackEntry>, t: TFunction) {
  const name = byId.get(problem.entryId)?.name ?? '?'
  if (problem.kind === 'missing') return t('packs.problems.missing', { name, dependency: problem.dependency.name })
  if (problem.kind === 'incompatible') return t('packs.problems.incompatible', { name, other: byId.get(problem.otherId)?.name })
  if (problem.kind === 'duplicate') return t('packs.problems.duplicate', { name, other: byId.get(problem.otherId)?.name })
  if (problem.kind === 'version') return t('packs.problems.version', { name })
  return t('packs.problems.manual', { name })
}

interface RowProps {
  packId: string
  entry: PackEntry
  onPack: (pack: Pack) => void
  onSelect: (selection: Selection) => void
  onRemove: (entry: PackEntry) => void
  selected: boolean
  problems?: string[]
  depth?: number
  sharedWith?: number
  collapsed?: boolean
  onToggle?: (key: string) => void
  childCount?: number
  picked: boolean
  onPick: (id: number) => void
  flat?: boolean
}

const EntryRow = memo(function EntryRow({ packId, entry, onPack, onSelect, onRemove, selected, problems, depth = 0, sharedWith = 0, collapsed, onToggle, childCount = 0, picked, onPick, flat }: RowProps) {
  const { t } = useTranslation()
  const action = useEntryAction(packId, onPack)
  return (
    <div className={cn('group flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-muted', (selected || picked) && 'bg-muted', !entry.enabled && 'opacity-55')}>
      {onToggle ? (
        <button type="button" aria-label={collapsed ? t('packs.expand') : t('packs.collapse')} onClick={() => onToggle(`tree-${entry.id}`)} className="-mr-1 grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:text-foreground">
          {collapsed ? <RiArrowRightSLine className="size-4" /> : <RiArrowDownSLine className="size-4" />}
        </button>
      ) : depth || flat ? null : (
        <span className="w-4 shrink-0" />
      )}
      <button
        type="button"
        role="checkbox"
        aria-checked={picked}
        aria-label={t('packs.batch.pick', { name: entry.name })}
        onClick={() => onPick(entry.id)}
        className="group/pick relative size-9 shrink-0 cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ProjectIcon src={entry.icon} type={entry.type} className="size-9" />
        <span className={cn('absolute inset-0 grid place-items-center rounded-lg transition-opacity duration-150', picked ? 'bg-accent/85 opacity-100' : 'bg-black/45 opacity-0 group-hover:opacity-100 group-focus-visible/pick:opacity-100 group-data-[picking=true]/list:opacity-100')}>
          <span className={cn('grid size-5 place-items-center rounded-full', picked ? 'bg-white text-accent' : 'shadow-[inset_0_0_0_2px_white]')}>{picked ? <RiCheckFill className="size-3.5" /> : null}</span>
        </span>
      </button>
      <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-center text-left" onClick={() => onSelect({ platform: entry.platform, id: entry.projectId })}>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{entry.name}</span>
            <PlatformMark id={entry.platform} />
            {entry.pinned ? (
              <Tooltip content={t('packs.pinHint')}>
                <span className="inline-flex shrink-0"><RiPushpinFill className="size-3.5 shrink-0 text-accent" aria-label={t('packs.pinned')} /></span>
              </Tooltip>
            ) : null}
            {problems?.length ? (
              <Tooltip content={problems.join('\n')}>
                <RiErrorWarningFill className="size-3.5 shrink-0 text-warning" aria-label={t('packs.problems.title', { count: problems.length })} />
              </Tooltip>
            ) : null}
          </span>
          <span className="flex items-center gap-1.5 text-xs text-subtle-foreground">
            <span className="min-w-0 max-w-[60%] shrink-0 truncate font-mono">{entry.version}</span>
            {childCount && collapsed ? <span className="shrink-0">· {t('packs.dependencies', { count: childCount })}</span> : null}
            {sharedWith ? <span className="min-w-0 truncate">· {t('packs.sharedWith', { count: sharedWith })}</span> : null}
          </span>
        </span>
      </button>
      {entry.type === 'mod' ? <SideBadge side={entry.side} /> : null}
      <Switch checked={entry.enabled} onCheckedChange={(enabled) => action.mutate({ id: entry.id, patch: { enabled } })} aria-label={t('packs.enabled')} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t('packs.actions')}>
            <RiMore2Fill />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {entry.url ? (
            <DropdownMenuItem asChild>
              <a href={entry.url} target="_blank" rel="noreferrer">
                <RiExternalLinkLine />
                {t('packs.openPage')}
              </a>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => action.mutate({ id: entry.id, patch: { pinned: !entry.pinned } })}>
            <RiPushpinFill />
            <span className="flex flex-col">
              {entry.pinned ? t('packs.unpin') : t('packs.pin')}
              <span className="text-xs font-normal text-muted-foreground">{entry.pinned ? t('packs.unpinHint') : t('packs.pinHint')}</span>
            </span>
          </DropdownMenuItem>
          {!entry.explicit ? (
            <DropdownMenuItem onSelect={() => action.mutate({ id: entry.id, patch: { explicit: true } })}>
              <RiStarFill />
              {t('packs.makeExplicit')}
            </DropdownMenuItem>
          ) : null}
          {entry.type === 'mod' ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t('packs.sideLabel')}</DropdownMenuLabel>
              {(['both', 'client', 'server'] as const).map((side) => (
                <DropdownMenuItem key={side} disabled={entry.side === side} onSelect={() => action.mutate({ id: entry.id, patch: { side } })}>
                  {t(`packs.side.${side}`)}
                </DropdownMenuItem>
              ))}
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-danger [&_svg]:text-danger" onSelect={() => onRemove(entry)}>
            <RiDeleteBinFill />
            {t('common.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
})

interface Node {
  entry: PackEntry
  children: PackEntry[]
}

export function buildTree(entries: PackEntry[]): Node[] {
  const placed = new Set<number>()
  const tops = entries.filter((e) => e.explicit || !requiredBy(entries, e).length)
  for (const e of tops) placed.add(e.id)
  const nodes = tops.map((entry) => {
    const children: PackEntry[] = []
    const queue = [entry]
    while (queue.length) {
      const next = queue.shift()!
      for (const d of next.dependencies) {
        if (d.kind !== 'required') continue
        for (const x of entries) {
          if (placed.has(x.id) || !satisfies(x, d)) continue
          placed.add(x.id)
          children.push(x)
          queue.push(x)
        }
      }
    }
    return { entry, children }
  })
  return [...nodes, ...entries.filter((e) => !placed.has(e.id)).map((entry) => ({ entry, children: [] }))]
}

export function RemoveDialog({ pack, targets, onClose, onPack }: { pack: Pack; targets: PackEntry[]; onClose: () => void; onPack: (pack: Pack) => void }) {
  const { t } = useTranslation()
  const orphans = targets.length ? packOrphans(pack.entries, targets.map((e) => e.id)) : []
  const [keep, setKeep] = useState<Set<number>>(new Set())
  const remove = useMutation({
    mutationFn: (ids: number[]) => api.removePackEntries(pack.id, ids),
    onSuccess: (next) => {
      onPack(next)
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  return (
    <Dialog open={targets.length > 0} onOpenChange={(open) => !open && onClose()}>
      {targets.length ? (
        <DialogContent title={targets.length === 1 ? t('packs.remove.title', { name: targets[0]!.name }) : t('packs.remove.many', { count: targets.length })} description={orphans.length ? t('packs.remove.orphans') : undefined}>
          <div className="flex flex-col gap-4 px-6 pb-6 pt-2">
            {orphans.length ? (
              <div className="flex flex-col gap-1">
                {orphans.map((o) => (
                  <label key={o.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted">
                    <Switch
                      checked={!keep.has(o.id)}
                      onCheckedChange={(on) =>
                        setKeep((s) => {
                          const next = new Set(s)
                          if (on) next.delete(o.id)
                          else next.add(o.id)
                          return next
                        })
                      }
                    />
                    <ProjectIcon src={o.icon} type={o.type} className="size-7" />
                    <span className="min-w-0 flex-1 truncate text-sm">{o.name}</span>
                  </label>
                ))}
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate([...targets.map((e) => e.id), ...orphans.filter((o) => !keep.has(o.id)).map((o) => o.id)])}>
                {t('common.delete')}
              </Button>
            </div>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  )
}

function BatchBar({ pack, chosen, shown, onPick, onPack, onRemove }: { pack: Pack; chosen: PackEntry[]; shown: PackEntry[]; onPick: (ids: number[]) => void; onPack: (pack: Pack) => void; onRemove: (entries: PackEntry[]) => void }) {
  const { t } = useTranslation()
  const all = shown.length > 0 && shown.every((e) => chosen.includes(e))
  const run = useMutation({
    mutationFn: (patch: { enabled?: boolean; side?: PackSide }) => api.bulkPackEntries(pack.id, chosen.map((e) => e.id), patch),
    onSuccess: (next) => {
      onPack(next)
      toast.success(t('packs.batch.done', { count: chosen.length }))
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const mods = chosen.filter((e) => e.type === 'mod')
  return (
    <>
      <div aria-hidden className="h-14 shrink-0" />
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-(--overlay-bottom,1rem) z-40 flex justify-center px-4">
        <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1 rounded-3xl bg-popover py-1.5 pl-4 pr-1.5 text-foreground shadow-[0_2px_6px_-2px_rgb(0_0_0/0.12),0_18px_48px_-12px_rgb(0_0_0/0.3)] ring-1 ring-foreground/[0.06] animate-rise [--field:var(--raised-field)] [--field-hover:var(--raised-field-hover)] [--muted:var(--raised-muted)]">
          <span className="size-2 shrink-0 rounded-full bg-accent" aria-hidden />
          <span className="pl-2 pr-1 text-sm tabular-nums">{t('packs.batch.selected', { count: chosen.length })}</span>
          <Button variant="ghost" size="sm" className="rounded-full" onClick={() => onPick(all ? [] : shown.map((e) => e.id))}>
            {all ? t('packs.batch.none') : t('packs.batch.all')}
          </Button>
          <Button size="sm" variant="secondary" className="rounded-full" disabled={run.isPending} onClick={() => run.mutate({ enabled: true })}>
            {t('packs.batch.enable')}
          </Button>
          <Button size="sm" variant="secondary" className="rounded-full" disabled={run.isPending} onClick={() => run.mutate({ enabled: false })}>
            {t('packs.batch.disable')}
          </Button>
          {mods.length ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="secondary" className="rounded-full" disabled={run.isPending}>
                  {t('packs.sideLabel')}
                  <RiArrowDownSLine />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" side="top">
                {(['both', 'client', 'server'] as const).map((side) => (
                  <DropdownMenuItem key={side} onSelect={() => run.mutate({ side })}>
                    {t(`packs.side.${side}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <Button size="sm" variant="danger" className="rounded-full" disabled={run.isPending} onClick={() => onRemove(chosen)}>
            <RiDeleteBinFill />
            {t('common.delete')}
          </Button>
          <Button variant="ghost" size="sm" className="rounded-full" onClick={() => onPick([])}>
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </>
  )
}

function Section({ type, entries, collapsed, onCollapse, children }: { type: PackEntryType; entries: PackEntry[]; collapsed: boolean; onCollapse: () => void; children: ReactNode }) {
  const { t } = useTranslation()
  const Icon = TYPE_ICONS[type]
  const size = entries.reduce((sum, e) => sum + (e.enabled ? e.size : 0), 0)
  return (
    <Card className="flex flex-col p-1.5">
      <button type="button" onClick={onCollapse} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-muted">
        <Icon className="size-4 text-muted-foreground" />
        <span className="text-sm font-semibold">{t(`packs.types.${type}`)}</span>
        <Badge size="sm" variant="neutral">
          {entries.length}
        </Badge>
        <span className="ml-auto text-xs text-subtle-foreground">{formatBytes(size)}</span>
        {collapsed ? <RiArrowRightSLine className="size-4 text-muted-foreground" /> : <RiArrowDownSLine className="size-4 text-muted-foreground" />}
      </button>
      {collapsed ? null : <div className="flex flex-col">{children}</div>}
    </Card>
  )
}

const SIDE_ICONS = { all: RiStackFill, both: RiArrowLeftRightFill, client: RiComputerFill, server: RiServerFill }

export const PackContents = memo(function PackContents({ pack, onPack, onSelect, selected }: Props) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('name')
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [removing, setRemoving] = useState<PackEntry[]>([])
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const remove = useCallback((entry: PackEntry) => setRemoving([entry]), [])
  const pick = useCallback(
    (id: number) =>
      setPicked((s) => {
        const next = new Set(s)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    [],
  )
  const toggle = useCallback(
    (key: string) =>
      setHidden((s) => {
        const next = new Set(s)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      }),
    [],
  )
  const q = query.trim().toLowerCase()
  const byEntry = useMemo(() => {
    const byId = new Map(pack.entries.map((e) => [e.id, e]))
    const out = new Map<number, string[]>()
    for (const p of pack.problems) out.set(p.entryId, [...(out.get(p.entryId) ?? []), problemText(p, byId, t)])
    return out
  }, [pack, t])
  const dependents = useMemo(() => new Map(pack.entries.map((e) => [e.id, requiredBy(pack.entries, e).length])), [pack.entries])
  const groups = useMemo(() => {
    const order = (list: PackEntry[]) => [...list].sort((a, b) => (sort === 'recent' ? b.createdAt.localeCompare(a.createdAt) : (sort === 'disabled' ? Number(a.enabled) - Number(b.enabled) : 0) || a.name.localeCompare(b.name)))
    const matches = (e: PackEntry) => (!q || e.name.toLowerCase().includes(q) || e.slug.includes(q)) && (filter === 'all' || e.side === filter)
    return PACK_TYPES.flatMap((type) => {
      const all = pack.entries.filter((e) => e.type === type)
      if (!all.length) return []
      const visible = order(all.filter(matches))
      const flat = Boolean(q) || filter !== 'all' || type !== 'mod'
      return [{ type, all, nodes: flat ? visible.map((entry) => ({ entry, children: [] as PackEntry[] })) : buildTree(visible).map((n) => ({ ...n, children: order(n.children) })), flat }]
    })
  }, [pack.entries, q, filter, sort])
  const isSelected = (e: PackEntry) => selected?.platform === e.platform && selected.id === e.projectId
  const chosen = pack.entries.filter((e) => picked.has(e.id))
  const shown = groups.flatMap((g) => (hidden.has(g.type) ? [] : g.nodes.flatMap((n) => [n.entry, ...n.children])))
  const rowProps = { packId: pack.id, onPack, onSelect, onRemove: remove, onPick: pick }
  if (!pack.entries.length)
    return (
      <div className="flex flex-col gap-3">
        <EmptyState title={t('packs.emptyContents')} description={t('packs.emptyContentsHint')} />
      </div>
    )
  return (
    <div className="group/list flex flex-col gap-3" data-picking={chosen.length > 0}>
      <div className="@container flex flex-wrap items-center gap-2 lg:sticky lg:top-0 lg:z-10 lg:bg-background lg:pb-1 lg:after:pointer-events-none lg:after:absolute lg:after:inset-x-0 lg:after:top-full lg:after:h-4 lg:after:bg-linear-to-b lg:after:from-background lg:after:to-transparent">
        <div className="relative min-w-40 flex-1">
          <RiSearchFill className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('packs.filter')} className="h-8 pl-9" />
        </div>
        <Segmented size="sm" value={filter} onChange={setFilter} options={(['all', 'both', 'client', 'server'] as const).map((f) => {
            const Icon = SIDE_ICONS[f]
            const label = f === 'all' ? t('packs.all') : t(`packs.side.${f}`)
            return { value: f, label: <span className="sr-only whitespace-nowrap @xl:not-sr-only">{label}</span>, title: label, icon: <Icon /> }
          })} />
        <DropdownMenu>
          <Tooltip content={`${t('packs.search.sort')}: ${t(SORT_LABELS[sort])}`}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="shrink-0" aria-label={`${t('packs.search.sort')}: ${t(SORT_LABELS[sort])}`}>
                <RiSortDesc />
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent>
            <DropdownMenuLabel>{t('packs.search.sort')}</DropdownMenuLabel>
            {(Object.keys(SORT_LABELS) as Sort[]).map((value) => (
              <DropdownMenuItem key={value} onSelect={() => setSort(value)}>
                {t(SORT_LABELS[value])}
                {sort === value ? <RiCheckFill className="ml-auto text-accent!" /> : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {groups.map(({ type, all, nodes, flat }) => (
        <Section key={type} type={type} entries={all} collapsed={hidden.has(type)} onCollapse={() => toggle(type)}>
          {!nodes.length ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">{t('packs.nothingMatches')}</p>
          ) : flat ? (
            nodes.map(({ entry }) => <EntryRow key={entry.id} {...rowProps} flat entry={entry} problems={byEntry.get(entry.id)} selected={isSelected(entry)} picked={picked.has(entry.id)} />)
          ) : (
            nodes.map(({ entry, children }) => {
              const closed = hidden.has(`tree-${entry.id}`)
              return (
                <div key={entry.id} className={cn('flex flex-col', children.length && 'my-0.5 rounded-lg bg-foreground/[0.035]')}>
                  <EntryRow {...rowProps} entry={entry} problems={byEntry.get(entry.id)} selected={isSelected(entry)} picked={picked.has(entry.id)} childCount={children.length} collapsed={closed} onToggle={children.length ? toggle : undefined} />
                  {closed || !children.length ? null : (
                    <div className="mb-1 flex flex-col pl-[4.5rem]">
                      {children.map((child) => <EntryRow key={child.id} {...rowProps} entry={child} problems={byEntry.get(child.id)} depth={1} selected={isSelected(child)} picked={picked.has(child.id)} sharedWith={Math.max(0, (dependents.get(child.id) ?? 1) - 1)} />)}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </Section>
      ))}
      {chosen.length ? <BatchBar pack={pack} chosen={chosen} shown={shown} onPick={(ids) => setPicked(new Set(ids))} onPack={onPack} onRemove={setRemoving} /> : null}
      <RemoveDialog
        key={removing.map((e) => e.id).join() || 'none'}
        pack={pack}
        targets={removing}
        onClose={() => setRemoving([])}
        onPack={(next) => {
          onPack(next)
          setPicked(new Set())
        }}
      />
    </div>
  )
})

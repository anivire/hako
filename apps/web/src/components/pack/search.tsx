import { RiAddFill, RiCheckFill, RiCloseFill, RiDownload2Fill, RiSearchFill, RiSortDesc, RiPriceTag3Fill, RiShieldCheckFill } from '@remixicon/react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PACK_PLATFORMS, PACK_SORTS, PACK_TYPES, type Pack, type PackEntry, type PackEntryType, type PackPlatform, type PackProject, type PackAuthor, type PackSort } from '@hako/shared'
import { Badge, Button, Card, EmptyState, Input, Segmented, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, Skeleton, Tooltip, cn, toast } from '@hako/ui'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { errorMessage, keys } from '../../lib/queries'
import { useDebounced } from '../../lib/use-debounced'
import { PlatformMark } from '../provider-icon'
import { ProjectIcon, TYPE_ICONS } from './bits'
import type { Selection } from './contents'

export type ServerCatalog = {
  id: 'catalog'
  serverId: string
  minecraft: string
  loader: Pack['loader']
  platforms: PackPlatform[]
  entries: (Pick<PackEntry, 'platform' | 'projectId' | 'slug' | 'icon' | 'type'> & {
    version: string | null
    versionId: string | null
    side?: PackEntry['side']
    fromPack?: boolean
  })[]
}

export type Catalog = Pack | ServerCatalog

export function inPack(pack: Catalog, project: Pick<PackProject, 'platform' | 'id' | 'slug' | 'also'>) {
  return pack.entries.find((e) => (e.platform === project.platform && e.projectId === project.id) || e.slug === project.slug || project.also.some((a) => a.platform === e.platform && a.id === e.projectId))
}

export function useAddEntry(pack: Catalog, onPack?: (pack: Pack) => void) {
  const { t } = useTranslation()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: { platform: PackPlatform; projectId: string; versionId?: string }) => {
      if ('serverId' in pack) return api.installAddon(pack.serverId, input.platform, input.projectId, input.versionId)
      return api.addPackEntry(pack.id, input.platform, input.projectId, input.versionId)
    },
    onSuccess: (result) => {
      if ('installed' in result && 'serverId' in pack) {
        void client.invalidateQueries({ queryKey: keys.addons(pack.serverId) })
        void client.invalidateQueries({ queryKey: ['addon-updates', pack.serverId] })
        toast.success(t('addons.installedToast', { names: result.installed.join(', ') }))
        return
      }
      if (!('pack' in result)) return
      const { pack: next, added } = result
      onPack?.(next)
      toast.success(added.length > 1 ? t('packs.addedWithDeps', { name: added[0], count: added.length - 1 }) : t('packs.added', { names: added.join(', ') }))
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
}

function ResultsSkeleton() {
  return (
    <Card className="flex flex-col p-1.5">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-start gap-3 px-2.5 py-2.5">
          <Skeleton className="size-10" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-3/4" />
          </div>
        </div>
      ))}
    </Card>
  )
}

const SearchRow = memo(function SearchRow({ p, installed, local, type, have, active, busy, onSelect, onAdd, onAuthor }: { p: PackProject; onAuthor: (author: PackAuthor) => void; installed?: Selection; local: boolean; type: PackEntryType; have: boolean; active: boolean; busy: boolean; onSelect: (selection: Selection) => void; onAdd: (dep: { platform: PackPlatform; projectId: string }) => void }) {
  const { t, i18n } = useTranslation()
  const compact = new Intl.NumberFormat(i18n.language, { notation: 'compact' })
  const open = () => onSelect(installed ?? { platform: p.platform, id: p.id })
  return (
    <div className={cn('flex items-start gap-3 rounded-lg px-2.5 py-2.5 hover:bg-muted', active && 'bg-muted')}>
      <div className="flex min-w-0 flex-1 cursor-pointer items-start gap-3" onClick={open}>
        <ProjectIcon src={p.icon} type={type} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <button
            type="button"
            className="flex min-w-0 cursor-pointer items-start gap-1.5 self-start text-left [&>svg]:mt-[0.1875rem]"
            onClick={(e) => {
              e.stopPropagation()
              open()
            }}
          >
            <PlatformMark id={p.platform} />
            {p.also.map((a) => (
              <PlatformMark key={a.platform} id={a.platform} />
            ))}
            <span className="break-words text-sm font-medium">{p.name}</span>
          </button>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-subtle-foreground">
            <span className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground" title={t('packs.downloads', { count: p.downloads.toLocaleString(i18n.language) })}>
              <RiDownload2Fill className="size-3.5 text-accent" />
              {compact.format(p.downloads)}
            </span>
            {p.authorId ? (
              <button
                type="button"
                className="min-w-0 cursor-pointer truncate underline underline-offset-2 hover:text-accent"
                onClick={(e) => {
                  e.stopPropagation()
                  onAuthor({ platform: p.platform, id: p.authorId!, name: p.author })
                }}
              >
                {p.author}
              </button>
            ) : p.author ? <span className="truncate">{p.author}</span> : null}
          </span>
          <span className="line-clamp-2 text-[0.8125rem] text-muted-foreground">{p.description}</span>
        </span>
      </div>
      {have ? (
        <Tooltip content={t(local ? 'addons.installed' : 'packs.inPack')}>
          <span role="img" aria-label={t(local ? 'addons.installed' : 'packs.inPack')} className="grid size-8 shrink-0 place-items-center rounded-md bg-success-soft text-success [&_svg]:size-3.5">
            <RiCheckFill />
          </span>
        </Tooltip>
      ) : (
        <Tooltip content={t(local ? 'addons.install' : 'packs.add')}>
          <Button size="icon-sm" className="shrink-0" aria-label={t(local ? 'addons.install' : 'packs.add')} loading={busy} onClick={() => onAdd({ platform: p.platform, projectId: p.id })}>
            <RiAddFill />
          </Button>
        </Tooltip>
      )}
    </div>
  )
})

export const PackSearch = memo(function PackSearch({ pack, onPack, onSelect, selected, onlyMods, onAuthor }: { onAuthor: (author: PackAuthor) => void; onlyMods?: boolean; pack: Catalog; onPack?: (pack: Pack) => void; onSelect: (selection: Selection) => void; selected: Selection | null }) {
  const { t } = useTranslation()
  const local = 'serverId' in pack
  const allowed = local ? pack.platforms : PACK_PLATFORMS
  const [query, setQuery] = useState('')
  const q = useDebounced(query.trim())
  const [type, setType] = useState<PackEntryType>('mod')
  const [sort, setSort] = useState<PackSort>('relevance')
  const [category, setCategory] = useState('')
  const [compatible, setCompatible] = useState(true)
  const [platforms, setPlatforms] = useState<PackPlatform[]>([...PACK_PLATFORMS])
  const cats = useQuery({ queryKey: ['pack-categories', type], queryFn: () => api.packCategories(type), staleTime: 3_600_000 })
  const params = { q, author: '', type, sort, category, compatible, platforms: platforms.filter((p) => allowed.includes(p)) }
  const search = useInfiniteQuery({
    queryKey: ['pack-search', pack.id, pack.minecraft, pack.loader, params],
    queryFn: ({ pageParam }) => api.searchPack(pack, { ...params, page: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.more ? pages.length : undefined),
    staleTime: 300_000,
  })
  const add = useAddEntry(pack, onPack)
  const items = search.data?.pages.flatMap((p) => p.items) ?? []
  const togglePlatform = (p: PackPlatform) => setPlatforms((list) => (list.includes(p) ? (list.filter((x) => allowed.includes(x)).length > 1 ? list.filter((x) => x !== p) : list) : [...list, p]))
  const categories = [{ value: '', label: t('packs.search.anyCategory') }, ...(cats.data ?? []).map((c) => ({ value: c.id, label: c.label.charAt(0).toUpperCase() + c.label.slice(1) }))]
  const sortLabel = `${t('packs.search.sort')}: ${t(`packs.search.sorts.${sort}`)}`
  const categoryLabel = `${t('packs.search.category')}: ${categories.find((c) => c.value === category)?.label ?? category}`
  return (
    <div className="flex flex-col gap-3">
      <div className="@container flex flex-col gap-3 lg:sticky lg:top-0 lg:z-10 lg:bg-background lg:pb-1 lg:after:pointer-events-none lg:after:absolute lg:after:inset-x-0 lg:after:top-full lg:after:h-4 lg:after:bg-linear-to-b lg:after:from-background lg:after:to-transparent">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 basis-full @[24rem]:flex-1">
            <RiSearchFill className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('packs.search.placeholder')} className="pl-9" />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {PACK_PLATFORMS.map((p) => (
              <Tooltip key={p} content={t(`packs.platforms.${p}`)}>
                <button type="button" disabled={!allowed.includes(p)} aria-pressed={params.platforms.includes(p)} aria-label={t(`packs.platforms.${p}`)} onClick={() => togglePlatform(p)} className={cn('grid size-8 shrink-0 cursor-pointer place-items-center rounded-md transition-colors', params.platforms.includes(p) ? 'bg-field' : 'hover:bg-muted')}>
                  <PlatformMark id={p} className={cn('size-4', !params.platforms.includes(p) && 'grayscale opacity-40')} />
                </button>
              </Tooltip>
            ))}
            <Tooltip content={t('packs.search.compatible')}>
              <button type="button" aria-pressed={compatible} aria-label={t('packs.search.compatible')} onClick={() => setCompatible(!compatible)} className={cn('grid size-8 shrink-0 cursor-pointer place-items-center rounded-md transition-colors [&_svg]:size-4', compatible ? 'bg-field text-accent' : 'text-subtle-foreground hover:bg-muted')}>
                <RiShieldCheckFill />
              </button>
            </Tooltip>
            <DropdownMenu>
              <Tooltip content={sortLabel}>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={sortLabel} className={cn(sort !== 'relevance' && 'text-accent')}>
                    <RiSortDesc />
                  </Button>
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>{t('packs.search.sort')}</DropdownMenuLabel>
                {PACK_SORTS.map((value) => (
                  <DropdownMenuItem key={value} onSelect={() => setSort(value)}>
                    {t(`packs.search.sorts.${value}`)}
                    {sort === value ? <RiCheckFill className="ml-auto text-accent!" /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <Tooltip content={categoryLabel}>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={categoryLabel} className={cn(category && 'bg-accent-soft text-accent')}>
                    <RiPriceTag3Fill />
                  </Button>
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent align="end" className="max-h-[min(60dvh,24rem)] overflow-y-auto">
                <DropdownMenuLabel>{t('packs.search.category')}</DropdownMenuLabel>
                {categories.map(({ value, label }) => (
                  <DropdownMenuItem key={value} onSelect={() => setCategory(value)}>
                    {label}
                    {category === value ? <RiCheckFill className="ml-auto text-accent!" /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {!onlyMods ? <Segmented
          size="sm"
          value={type}
          onChange={(next) => {
            setType(next)
            setCategory('')
          }}
          options={PACK_TYPES.map((x) => {
            const Icon = TYPE_ICONS[x]
            return { value: x, label: <span className="sr-only whitespace-nowrap @md:not-sr-only">{t(`packs.types.${x}`)}</span>, title: t(`packs.types.${x}`), icon: <Icon className="size-3.5" /> }
          })}
          className="flex w-full [&>*]:flex-auto [&>span>button]:w-full"
        />
        <div className="flex items-center gap-2">
          {PACK_PLATFORMS.map((p) => (
            <Tooltip key={p} content={t(`packs.platforms.${p}`)}>
              <button type="button" aria-pressed={platforms.includes(p)} aria-label={t(`packs.platforms.${p}`)} onClick={() => togglePlatform(p)} className={cn('grid size-8 shrink-0 cursor-pointer place-items-center rounded-md transition-colors', platforms.includes(p) ? 'bg-field' : 'hover:bg-muted')}>
                <PlatformMark id={p} className={cn('size-4', !platforms.includes(p) && 'grayscale opacity-40')} />
              </button>
            </Tooltip>
          ))}
          <Select size="sm" value={sort} onValueChange={(v) => setSort(v as PackSort)} prefix={t('packs.search.sort')} options={PACK_SORTS.map((s) => ({ value: s, label: t(`packs.search.sorts.${s}`) }))} className="min-w-0 flex-1" />
          <Select size="sm" value={category} onValueChange={setCategory} placeholder={t('packs.search.category')} options={[{ value: '', label: t('packs.search.anyCategory') }, ...(cats.data ?? []).map((c) => ({ value: c.id, label: c.label.charAt(0).toUpperCase() + c.label.slice(1) }))]} className="min-w-0 flex-1" />
        </div>
      </div>
      {search.isPending ? (
        <ResultsSkeleton />
      ) : search.error ? (
        <EmptyState title={errorMessage(search.error, t)} />
      ) : !items.length ? (
        <EmptyState title={t('packs.search.nothing')} />
      ) : (
        <>
          <Card className="flex flex-col p-1.5">
            {items.map((p) => {
              const entry = inPack(pack, p)
              const installed = local && entry && entry.platform !== 'local' ? { platform: entry.platform, id: entry.projectId } : undefined
              return (
                <SearchRow installed={installed} local={local} key={`${p.platform}:${p.id}`} p={p} type={type} have={Boolean(entry)} active={selected?.platform === p.platform && selected.id === p.id} busy={add.isPending && add.variables?.projectId === p.id} onSelect={onSelect} onAdd={add.mutate} onAuthor={onAuthor} />
              )
            })}
          </Card>
          {search.hasNextPage ? (
            <Button variant="ghost" loading={search.isFetchingNextPage} onClick={() => void search.fetchNextPage()}>
              {t('packs.search.more')}
            </Button>
          ) : null}
        </>
      )}
    </div>
  )
})

export function AuthorPanel({ pack, onPack, author, onClose, onSelect, selected }: { pack: Catalog; onPack?: (pack: Pack) => void; author: PackAuthor; onClose: () => void; onSelect: (selection: Selection) => void; selected: Selection | null }) {
  const { t } = useTranslation()
  const local = 'serverId' in pack
  const type: PackEntryType = 'mod'
  const params = { q: '', author: author.id, type, sort: 'downloads' as PackSort, category: '', compatible: true, platforms: [author.platform] }
  const search = useInfiniteQuery({
    queryKey: ['pack-search', pack.id, pack.minecraft, pack.loader, params],
    queryFn: ({ pageParam }) => api.searchPack(pack, { ...params, page: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.more ? pages.length : undefined),
    staleTime: 300_000,
  })
  const add = useAddEntry(pack, onPack)
  const items = search.data?.pages.flatMap((p) => p.items) ?? []
  return (
    <Card className="flex min-h-0 flex-col overflow-hidden p-1.5">
      <div className="flex shrink-0 items-center gap-2.5 px-2.5 py-2">
        <PlatformMark id={author.platform} className="size-4 shrink-0" />
        <span className="min-w-0 truncate text-sm font-semibold">
          <span className="font-normal text-muted-foreground">{t('packs.search.byAuthor')}</span> {author.name}
        </span>
        {items.length ? (
          <Badge size="sm" variant="neutral">
            {items.length}
            {search.hasNextPage ? '+' : ''}
          </Badge>
        ) : null}
        <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label={t('common.close')} onClick={onClose}>
          <RiCloseFill />
        </Button>
      </div>
      <div className="flex min-h-0 flex-col overflow-y-auto overscroll-contain scrollbar-none">
        {search.isPending ? (
          Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex items-start gap-3 px-2.5 py-2.5">
              <Skeleton className="size-10" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5 w-1/3" />
                <Skeleton className="h-3 w-3/4" />
              </div>
            </div>
          ))
        ) : search.error ? (
          <p className="px-2.5 py-2 text-sm text-muted-foreground">{errorMessage(search.error, t)}</p>
        ) : !items.length ? (
          <p className="px-2.5 py-2 text-sm text-muted-foreground">{t('packs.search.nothing')}</p>
        ) : (
          items.map((p) => {
            const entry = inPack(pack, p)
            const installed = local && entry && entry.platform !== 'local' ? { platform: entry.platform, id: entry.projectId } : undefined
            return (
              <SearchRow
                key={`${p.platform}:${p.id}`}
                installed={installed}
                local={local}
                p={p}
                type={type}
                have={Boolean(entry)}
                active={selected?.platform === p.platform && selected.id === p.id}
                busy={add.isPending && add.variables?.projectId === p.id}
                onSelect={onSelect}
                onAdd={add.mutate}
                onAuthor={() => {}}
              />
            )
          })
        )}
        {search.hasNextPage ? (
          <Button variant="ghost" loading={search.isFetchingNextPage} onClick={() => void search.fetchNextPage()}>
            {t('packs.search.more')}
          </Button>
        ) : null}
      </div>
    </Card>
  )
}

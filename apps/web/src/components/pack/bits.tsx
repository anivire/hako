import { RiDatabase2Fill, RiImage2Fill, RiPuzzle2Fill, RiStackFill, RiSunFill } from '@remixicon/react'
import { type JobInfo, PACK_LOADERS, type PackEntryType, type PackLoader, type PackSide } from '@hako/shared'
import { useQuery } from '@tanstack/react-query'
import { Badge, Progress, Segmented, Select, Switch, cn, toast } from '@hako/ui'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { type ComponentType, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { useText } from '../../lib/i18n'
import { runJob } from '../../lib/jobs'
import { useGames } from '../../lib/queries'
import { GameIcon } from '../game-icon'

export const TYPE_ICONS: Record<PackEntryType, ComponentType<{ className?: string }>> = { mod: RiPuzzle2Fill, resourcepack: RiImage2Fill, shader: RiSunFill, datapack: RiDatabase2Fill }

const PROXIED = /^https:\/\/(cdn\.modrinth\.com|media\.forgecdn\.net)\//

export function ProjectIcon({ src, type = 'mod', className }: { src: string | null; type?: PackEntryType; className?: string }) {
  const Icon = TYPE_ICONS[type]
  if (src) return <img src={PROXIED.test(src) ? api.packIcon(src) : src} alt="" loading="lazy" referrerPolicy="no-referrer" className={cn('size-10 shrink-0 rounded-lg bg-field object-cover', className)} />
  return (
    <span className={cn('grid size-10 shrink-0 place-items-center rounded-lg bg-field text-subtle-foreground', className)}>
      <Icon className="size-1/2" />
    </span>
  )
}

export function PackAvatar({ icon, size = 40, className }: { icon: string | null; size?: number; className?: string }) {
  return (
    <span className={cn('grid shrink-0 place-items-center overflow-hidden rounded-[22%] bg-field text-subtle-foreground', className)} style={{ width: size, height: size }}>
      {icon ? <img src={icon} alt="" className="size-full object-cover" /> : <RiStackFill style={{ width: size * 0.5, height: size * 0.5 }} />}
    </span>
  )
}

export function LoaderBadge({ loader, minecraft }: { loader: PackLoader; minecraft?: string }) {
  const games = useGames()
  const text = useText()
  const option = games.data?.flatMap((g) => g.variables).flatMap((v) => v.options ?? []).find((o) => o.icon && o.value.toLowerCase() === loader)
  return (
    <span className="inline-flex items-center gap-1.5">
      <Badge variant="neutral">
        {option?.icon ? <GameIcon src={option.icon} className="size-3.5 rounded-[3px]" /> : null}
        {option ? text(option.label) || loader : loader}
      </Badge>
      {minecraft ? (
        <Badge variant="neutral" className="font-mono">
          {minecraft}
        </Badge>
      ) : null}
    </span>
  )
}

export function SideBadge({ side }: { side: PackSide }) {
  const { t } = useTranslation()
  return (
    <Badge size="sm" variant={side === 'both' ? 'neutral' : side === 'client' ? 'info' : 'warning'} className={side === 'both' ? 'bg-foreground/[0.07]' : undefined}>
      {t(`packs.side.${side}`)}
    </Badge>
  )
}

DOMPurify.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName === 'source' && node.parentNode?.nodeName === 'PICTURE') node.parentNode.removeChild(node)
})

const PROXY = 'https://wsrv.nl/?url='

function proxyBrokenImage(e: Event) {
  const img = e.target
  if (!(img instanceof HTMLImageElement) || img.src.startsWith(PROXY) || !/^https?:/.test(img.src)) return
  img.src = PROXY + encodeURIComponent(img.src)
}

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noreferrer noopener')
  }
  if (node.tagName === 'IMG') {
    node.setAttribute('loading', 'lazy')
    node.setAttribute('decoding', 'async')
    node.setAttribute('referrerpolicy', 'no-referrer')
  }
})

const PROSE =
  'min-w-0 break-words text-sm leading-relaxed text-foreground [&>:first-child]:mt-0 [&>:last-child]:mb-0 [&_a]:text-accent [&_a:hover]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-field [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.8125rem] [&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mb-1.5 [&_h3]:mt-3 [&_h3]:font-semibold [&_hr]:my-4 [&_hr]:border-border [&_img]:inline-block [&_img]:h-auto [&_img]:max-w-full [&_img]:rounded-md [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-field [&_pre]:p-3 [&_table]:my-3 [&_table]:block [&_table]:w-fit [&_table]:max-w-full [&_table]:border-collapse [&_table]:overflow-x-auto [&_[align=center]_table]:mx-auto [&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-1.5 [&_th]:border [&_th]:border-border [&_th]:bg-field [&_th]:px-3 [&_th]:py-1.5 [&_th]:font-semibold [&_kbd]:inline-block [&_kbd]:rounded-md [&_kbd]:bg-field [&_kbd]:px-1.5 [&_kbd]:py-0.5 [&_kbd]:font-mono [&_kbd]:text-xs [&_kbd]:shadow-[inset_0_-1px_0_var(--color-border)] [&_sub]:text-xs [&_ul]:list-disc [&_ul]:pl-5 [&_iframe]:hidden'

export function RichText({ source, format, className }: { source: string; format: 'markdown' | 'html'; className?: string }) {
  const html = useMemo(() => DOMPurify.sanitize(format === 'markdown' ? (marked.parse(source, { async: false, gfm: true, breaks: false }) as string) : source), [source, format])
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.addEventListener('error', proxyBrokenImage, true)
    return () => el.removeEventListener('error', proxyBrokenImage, true)
  }, [])
  return <div ref={ref} className={cn(PROSE, className)} dangerouslySetInnerHTML={{ __html: html }} />
}

export function MinecraftVersionSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation()
  const [snapshots, setSnapshots] = useState(false)
  const versions = useQuery({ queryKey: ['minecraft-versions', snapshots], queryFn: () => api.minecraftVersions(snapshots), staleTime: 3_600_000 })
  return (
    <div className="flex flex-col gap-2">
      <Select value={value} onValueChange={onChange} placeholder={versions.isPending ? t('packs.loading') : t('packs.pickVersion')} options={(versions.data ?? []).map((v) => ({ value: v, label: v }))} disabled={!versions.data} />
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <Switch checked={snapshots} onCheckedChange={setSnapshots} />
        {t('packs.snapshots')}
      </label>
    </div>
  )
}

export function LoaderPicker({ value, onChange }: { value: PackLoader; onChange: (value: PackLoader) => void }) {
  const { t } = useTranslation()
  return <Segmented value={value} onChange={onChange} options={PACK_LOADERS.map((l) => ({ value: l, label: t(`packs.loaders.${l}`) }))} />
}

export function JobProgress({ job }: { job: JobInfo | null }) {
  const { t } = useTranslation()
  const share = job?.total ? job.done / job.total : 0
  return (
    <div className="flex flex-col gap-1.5" role="status">
      <div className="flex items-center justify-between gap-2 text-[0.8125rem] text-muted-foreground">
        <span>{t(`packs.jobs.${job?.step ?? 'start'}`)}</span>
        {job?.total ? (
          <span className="tabular-nums">
            {job.done} / {job.total}
          </span>
        ) : null}
      </div>
      <Progress value={share} />
    </div>
  )
}

export async function runPackJob<T>(title: string, start: () => Promise<{ jobId: string }>, onProgress: (job: JobInfo | null) => void) {
  onProgress(null)
  const id = toast.loading(title, { description: <JobProgress job={null} />, dismissible: false })
  try {
    return await runJob<T>(start(), (job) => {
      onProgress(job)
      toast.loading(title, { id, description: <JobProgress job={job} />, dismissible: false })
    })
  } finally {
    toast.dismiss(id)
  }
}

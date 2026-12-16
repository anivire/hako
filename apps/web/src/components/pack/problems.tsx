import { RiAddFill, RiCheckboxCircleFill, RiCloseCircleFill, RiErrorWarningFill, RiInformationFill } from '@remixicon/react'
import { useMutation } from '@tanstack/react-query'
import type { Pack, PackEntry, PackProblem } from '@hako/shared'
import { Badge, Button, Card, EmptyState, cn, toast } from '@hako/ui'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { errorMessage } from '../../lib/queries'
import { ProjectIcon } from './bits'
import { ManualUpload, RemoveDialog, type Selection, problemText } from './contents'

const KINDS: PackProblem['kind'][] = ['missing', 'incompatible', 'version', 'duplicate', 'manual']
const DANGER = new Set<PackProblem['kind']>(['missing', 'incompatible'])
const INFO = new Set<PackProblem['kind']>(['manual'])

export function problemTone(problems: PackProblem[]): 'danger' | 'warning' | 'info' | 'success' {
  if (problems.some((p) => DANGER.has(p.kind))) return 'danger'
  if (problems.some((p) => !INFO.has(p.kind))) return 'warning'
  return problems.length ? 'info' : 'success'
}

export function ProblemsIcon({ problems, className }: { problems: PackProblem[]; className?: string }) {
  const tone = problemTone(problems)
  const Icon = tone === 'danger' ? RiCloseCircleFill : tone === 'warning' ? RiErrorWarningFill : tone === 'info' ? RiInformationFill : RiCheckboxCircleFill
  return <Icon className={cn('size-3.5', tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : tone === 'info' ? 'text-info' : 'text-success', className)} />
}

export function ProblemsLabel({ problems }: { problems: PackProblem[] }) {
  const { t } = useTranslation()
  const critical = problems.filter((p) => DANGER.has(p.kind)).length
  const notes = problems.filter((p) => INFO.has(p.kind)).length
  const warnings = problems.length - critical - notes
  return (
    <span className="inline-flex items-center gap-1.5">
      {t('packs.tabs.problems')}
      {critical ? (
        <span className="inline-flex h-5 items-center rounded-md bg-danger-soft px-1.5 text-xs font-semibold tabular-nums text-danger" title={t('packs.problems.critical', { count: critical })}>
          {critical}
        </span>
      ) : null}
      {warnings ? (
        <span className="inline-flex h-5 items-center rounded-md bg-warning-soft px-1.5 text-xs font-semibold tabular-nums text-warning" title={t('packs.problems.warnings', { count: warnings })}>
          {warnings}
        </span>
      ) : null}
      {notes ? (
        <span className="inline-flex h-5 items-center rounded-md bg-info-soft px-1.5 text-xs font-semibold tabular-nums text-info" title={t('packs.problems.notes', { count: notes })}>
          {notes}
        </span>
      ) : null}
      {!problems.length ? <RiCheckboxCircleFill className="size-3.5 text-success" /> : null}
    </span>
  )
}

export function PackProblems({ pack, onPack, onOpen, selected }: { pack: Pack; onPack: (pack: Pack) => void; onOpen: (selection: Selection) => void; selected: Selection | null }) {
  const { t } = useTranslation()
  const [removing, setRemoving] = useState<PackEntry | null>(null)
  const byId = new Map(pack.entries.map((e) => [e.id, e]))
  const add = useMutation({
    mutationFn: (dep: { platform: Selection['platform']; projectId: string }) => api.addPackEntry(pack.id, dep.platform, dep.projectId),
    onSuccess: ({ pack: next, added }) => {
      onPack(next)
      toast.success(t('packs.added', { names: added.join(', ') }))
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const addAll = useMutation({
    mutationFn: async (deps: { platform: Selection['platform']; projectId: string }[]) => {
      const names: string[] = []
      for (const dep of deps) {
        const res = await api.addPackEntry(pack.id, dep.platform, dep.projectId)
        names.push(...res.added)
        onPack(res.pack)
      }
      return { names }
    },
    onSuccess: ({ names }) => toast.success(t('packs.added', { names: names.join(', ') })),
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const missing = [...new Map(pack.problems.flatMap((p) => (p.kind === 'missing' ? [[`${p.dependency.platform}:${p.dependency.projectId}`, p.dependency] as const] : []))).values()]
  if (!pack.problems.length) return <EmptyState title={t('packs.problems.none')} description={t('packs.problems.noneHint')} />
  return (
    <div className="flex flex-col gap-4">
      {KINDS.map((kind) => {
        const list = pack.problems.filter((p) => p.kind === kind)
        if (!list.length) return null
        const danger = DANGER.has(kind)
        return (
          <Card key={kind} className="flex flex-col p-1.5">
            <div className="flex items-center gap-2.5 px-2.5 py-2">
              <ProblemsIcon problems={list} className="size-4" />
              <span className="text-sm font-semibold">{t(`packs.problems.kinds.${kind}`)}</span>
              <Badge size="sm" variant={danger ? 'danger' : INFO.has(kind) ? 'info' : 'warning'}>
                {list.length}
              </Badge>
              {kind === 'missing' && missing.length > 1 ? (
                <Button size="sm" variant="secondary" className="ml-auto" loading={addAll.isPending} onClick={() => addAll.mutate(missing)}>
                  <RiAddFill />
                  {t('packs.problems.addAll', { count: missing.length })}
                </Button>
              ) : null}
            </div>
            {list.map((p, i) => {
              const entry = byId.get(p.entryId)!
              return (
                <div key={`${p.entryId}-${i}`} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg px-2.5 py-2 hover:bg-muted', selected?.platform === entry.platform && selected.id === entry.projectId && 'bg-muted')}>
                  <ProjectIcon src={entry.icon} type={entry.type} className="size-9" />
                  <button type="button" className="min-w-[14rem] flex-1 cursor-pointer text-left" onClick={() => entry.platform !== 'local' && onOpen({ platform: entry.platform, id: entry.projectId })}>
                    <span className="block truncate text-sm font-medium">{entry.name}</span>
                    <span className="block text-[0.8125rem] text-muted-foreground">{problemText(p, byId, t)}</span>
                  </button>
                  <span className="ml-auto flex shrink-0 items-center gap-1">
                    {p.kind === 'missing' ? (
                      <Button size="sm" variant="secondary" loading={add.isPending && add.variables?.projectId === p.dependency.projectId} onClick={() => add.mutate(p.dependency)}>
                        <RiAddFill />
                        {p.dependency.name}
                      </Button>
                    ) : null}
                    {p.kind === 'version' || p.kind === 'incompatible' ? (
                      <Button size="sm" variant="secondary" onClick={() => entry.platform !== 'local' && onOpen({ platform: entry.platform, id: entry.projectId, tab: 'versions' })}>
                        {t('packs.problems.pickVersion')}
                      </Button>
                    ) : null}
                    {p.kind === 'duplicate' ? (
                      <Button size="sm" variant="secondary" onClick={() => setRemoving(entry)}>
                        {t('common.delete')}
                      </Button>
                    ) : null}
                    {p.kind === 'manual' ? <ManualUpload pack={pack} entry={entry} onPack={onPack} /> : null}
                  </span>
                </div>
              )
            })}
          </Card>
        )
      })}
      <RemoveDialog key={removing?.id ?? 'none'} pack={pack} targets={removing ? [removing] : []} onClose={() => setRemoving(null)} onPack={onPack} />
    </div>
  )
}

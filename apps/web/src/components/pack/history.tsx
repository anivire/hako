import { RiAddFill, RiArrowLeftRightFill, RiArrowUpFill, RiEyeFill, RiEyeOffFill, RiFileEditFill, RiFlagFill, RiGamepadFill, RiSubtractFill } from '@remixicon/react'
import { useQuery } from '@tanstack/react-query'
import type { Pack, PackChange, PackRevision } from '@hako/shared'
import { Button, EmptyState, Skeleton, cn } from '@hako/ui'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/api'
import { errorMessage, keys } from '../../lib/queries'
import { ProjectIcon } from './bits'

const SHOWN = 8

const KIND_ICONS = { added: RiAddFill, removed: RiSubtractFill, enabled: RiEyeFill, disabled: RiEyeOffFill, version: RiArrowUpFill, side: RiArrowLeftRightFill, target: RiGamepadFill }
const KIND_TONES = { added: 'text-success', removed: 'text-danger', enabled: 'text-success', disabled: 'text-subtle-foreground', version: 'text-accent', side: 'text-info', target: 'text-warning' }

function ChangeRow({ change }: { change: PackChange }) {
  const { t } = useTranslation()
  const Icon = KIND_ICONS[change.kind]
  const side = (s: string) => t(`packs.side.${s as 'both'}`)
  return (
    <li className="flex items-center gap-2.5 text-[0.8125rem]">
      <Icon className={cn('size-4 shrink-0', KIND_TONES[change.kind])} />
      {change.kind === 'target' ? (
        <span className="min-w-0">
          {t('packs.history.kinds.target')} <span className="font-mono text-muted-foreground">{change.from}</span> → <span className="font-mono">{change.to}</span>
        </span>
      ) : (
        <>
          <ProjectIcon src={change.icon} type="mod" className="size-5 rounded" />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium">{change.name}</span> <span className="text-muted-foreground">{t(`packs.history.kinds.${change.kind}`)}</span>
            {change.kind === 'version' ? (
              <span className="font-mono text-xs text-subtle-foreground">
                {' '}
                {change.from} → {change.to}
              </span>
            ) : null}
            {change.kind === 'side' ? (
              <span className="text-subtle-foreground">
                {' '}
                {side(change.from)} → {side(change.to)}
              </span>
            ) : null}
          </span>
        </>
      )}
    </li>
  )
}

function RevisionCard({ item }: { item: PackRevision }) {
  const { t, i18n } = useTranslation()
  const [all, setAll] = useState(false)
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const shown = all ? item.changes : item.changes.slice(0, SHOWN)
  return (
    <li className="relative flex flex-col gap-2 pb-5 pl-6 before:absolute before:bottom-0 before:left-[0.3125rem] before:top-4 before:w-px before:bg-border last:before:hidden">
      <span className={cn('absolute left-0 top-1.5 size-2.5 rounded-full', item.baseline ? 'bg-subtle-foreground' : 'bg-accent')} />
      <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-medium">{item.user ?? t('packs.history.system')}</span>
        <span className="text-xs text-subtle-foreground">{date.format(new Date(item.at))}</span>
        <span className="ml-auto font-mono text-xs text-subtle-foreground">#{item.revision}</span>
      </div>
      {item.baseline ? (
        <p className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
          <RiFlagFill className="size-4 shrink-0" />
          {t('packs.history.baseline')}
        </p>
      ) : !item.changes.length ? (
        <p className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
          <RiFileEditFill className="size-4 shrink-0" />
          {t('packs.history.other')}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {shown.map((c, i) => (
            <ChangeRow key={i} change={c} />
          ))}
        </ul>
      )}
      {item.changes.length > SHOWN ? (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setAll(!all)}>
          {all ? t('packs.history.less') : t('packs.history.more', { count: item.changes.length - SHOWN })}
        </Button>
      ) : null}
    </li>
  )
}

export function PackHistory({ pack }: { pack: Pack }) {
  const { t } = useTranslation()
  const history = useQuery({ queryKey: [...keys.packHistory(pack.id), pack.revision], queryFn: () => api.packHistory(pack.id) })
  if (history.isPending)
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
    )
  if (history.error) return <EmptyState title={errorMessage(history.error, t)} />
  if (!history.data.length) return <EmptyState title={t('packs.history.empty')} description={t('packs.history.emptyHint')} />
  return (
    <ol className="flex flex-col">
      {history.data.map((item) => (
        <RevisionCard key={`${item.revision}-${item.at}`} item={item} />
      ))}
    </ol>
  )
}

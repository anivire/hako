import { RiErrorWarningFill } from '@remixicon/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

const GB = 1024

export function sizeLabel(mb: number) {
  return mb % 256 === 0 && mb >= GB ? `${mb / GB} GB` : `${mb} MB`
}

export function MemoryPicker({ value, min, max, recommended, note, onChange, id }: { value: number; min: number; max?: number | null; recommended?: number; note?: string; onChange: (mb: number) => void; id?: string }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<string | null>(null)
  const top = max && max >= min ? Math.min(max, GB * GB) : GB * GB
  const sliderMax = max && max >= min ? top : Math.min(top, Math.max(32 * GB, min, Math.ceil(value / GB) * GB))
  const steps = [min]
  for (let mb = (Math.floor(min / GB) + 1) * GB; mb < sliderMax; mb += GB) steps.push(mb)
  if (sliderMax > min) steps.push(sliderMax)
  const position = steps.reduce((best, mb, i) => Math.abs(mb - value) < Math.abs(steps[best]! - value) ? i : best, 0)
  const commit = (raw: string) => {
    const mb = Math.round(Number(raw))
    setDraft(null)
    if (Number.isFinite(mb) && mb > 0) onChange(Math.min(top, Math.max(min, mb)))
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {sliderMax > min ? (
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <input
              type="range"
              min={0}
              max={steps.length - 1}
              step={1}
              value={position}
              onChange={(e) => onChange(steps[e.target.valueAsNumber]!)}
              aria-label={t('servers.memoryPick')}
              aria-valuetext={sizeLabel(value)}
              className="h-6 w-full cursor-pointer accent-accent"
            />
            <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
              <span>{sizeLabel(min)}</span>
              <span className="font-medium text-foreground">{sizeLabel(value)}</span>
              <span>{sizeLabel(sliderMax)}</span>
            </div>
          </div>
        ) : null}
        <label className="flex h-9 w-36 shrink-0 items-center gap-2 rounded-lg bg-field px-3 focus-within:bg-field-hover">
          <input
            id={id}
            type="number"
            inputMode="numeric"
            min={min}
            max={top}
            step={1}
            value={draft ?? String(value)}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => commit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                const current = e.currentTarget.valueAsNumber
                const delta = e.key === 'ArrowUp' ? GB : -GB
                commit(String(Math.max(min, (Number.isFinite(current) ? current : value) + delta)))
              }
              if (e.key === 'Enter') {
                e.preventDefault()
                commit(e.currentTarget.value)
              }
            }}
            aria-label={t('servers.memory')}
            className="min-w-0 flex-1 bg-transparent font-mono text-sm tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <span className="text-xs text-muted-foreground">{t('servers.mb')}</span>
        </label>
      </div>
      {recommended && value < recommended ? (
        <div role="status" className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs">
          <RiErrorWarningFill className="mt-px size-3.5 shrink-0 text-warning" />
          <span>{note || t('servers.memoryLow', { size: sizeLabel(recommended) })}</span>
        </div>
      ) : null}
    </div>
  )
}

import { RiErrorWarningFill } from '@remixicon/react'
import { StepSlider } from '@hako/ui'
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
  const nearest = steps.reduce((best, mb) => (Math.abs(mb - value) < Math.abs(best - value) ? mb : best), steps[0]!)
  let every = GB
  while (sliderMax / every > 8) every *= 2
  const labelled = (mb: number) => mb === min || mb === sliderMax || (mb % every === 0 && mb - min >= every / 2 && sliderMax - mb >= every / 2)
  const commit = (raw: string) => {
    const mb = Math.round(Number(raw))
    setDraft(null)
    if (Number.isFinite(mb) && mb > 0) onChange(Math.min(top, Math.max(min, mb)))
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {sliderMax > min ? (
          <StepSlider value={String(nearest)} onChange={(next) => onChange(Number(next))} label={t('servers.memoryPick')} options={steps.map((mb) => ({ value: String(mb), label: labelled(mb) ? sizeLabel(mb) : null }))} className="min-w-64 flex-1" />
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

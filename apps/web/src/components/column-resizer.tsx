import { cn } from '@hako/ui'
import { type KeyboardEvent, type PointerEvent, useState } from 'react'
import { shift } from '../lib/columns'
import { readStorage, writeStorage } from '../lib/storage'

const HANDLE = 16
const STEP = 0.05

function readWidths(key: string, defaults: number[]): number[] {
  try {
    const value = JSON.parse(readStorage(key) ?? 'null') as unknown
    if (Array.isArray(value) && value.length === defaults.length && value.every((v) => typeof v === 'number' && v > 0)) return value
  } catch {}
  return defaults
}

export function useColumnWidths(key: string, defaults: number[], minimums: string[] = []) {
  const [widths, setWidths] = useState(() => readWidths(key, defaults))
  return {
    widths,
    template: widths.map((w, i) => `minmax(${minimums[i] ?? '0'},${w}fr)${i < widths.length - 1 ? ` ${HANDLE}px` : ''}`).join(' '),
    set: setWidths,
    save: (next: number[]) => {
      setWidths(next)
      writeStorage(key, JSON.stringify(next))
    },
    reset: () => {
      setWidths(defaults)
      writeStorage(key, JSON.stringify(defaults))
    },
  }
}

export function ColumnResizer({ columns, index, label, className }: { columns: ReturnType<typeof useColumnWidths>; index: number; label: string; className?: string }) {
  const start = (e: PointerEvent<HTMLDivElement>) => {
    const grid = e.currentTarget.parentElement
    if (!grid) return
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const from = columns.widths
    const total = from.reduce((a, b) => a + b, 0)
    const perFr = (grid.getBoundingClientRect().width - HANDLE * (from.length - 1)) / total
    const startX = e.clientX
    let next = from
    const move = (ev: globalThis.PointerEvent) => {
      next = shift(from, index, (ev.clientX - startX) / perFr)
      columns.set(next)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      columns.save(next)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
  }
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const total = columns.widths.reduce((a, b) => a + b, 0)
    columns.save(shift(columns.widths, index, (e.key === 'ArrowLeft' ? -STEP : STEP) * total))
  }
  const total = columns.widths.reduce((a, b) => a + b, 0)
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round((columns.widths[index]! / total) * 100)}
      tabIndex={0}
      onPointerDown={start}
      onKeyDown={key}
      onDoubleClick={columns.reset}
      className={cn('group relative z-10 flex cursor-col-resize touch-none justify-center outline-none', className)}
    >
      <span className="my-auto h-10 w-1 rounded-full bg-foreground/10 transition-colors group-hover:bg-foreground/30 group-focus-visible:bg-accent group-active:bg-accent" />
    </div>
  )
}

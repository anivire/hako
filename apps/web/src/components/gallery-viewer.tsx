import { RiArrowLeftSLine, RiArrowRightSLine, RiCloseFill } from '@remixicon/react'
import { cn } from '@hako/ui'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

export interface GalleryItem {
  url: string
  thumb: string
  title: string | null
  description: string | null
}

export function GalleryViewer({ items, index, onIndex, name }: { items: GalleryItem[]; index: number | null; onIndex: (index: number | null) => void; name: string }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const open = index !== null
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])
  useEffect(() => {
    if (index === null) return
    strip.current?.children[index]?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [index])
  const item = index === null ? null : items[index]
  const many = items.length > 1
  const go = (step: number) => index !== null && onIndex((index + step + items.length) % items.length)
  return (
    <dialog
      ref={ref}
      aria-label={item?.title ?? name}
      onClose={() => onIndex(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') go(-1)
        if (e.key === 'ArrowRight') go(1)
      }}
      className="fixed inset-0 m-0 size-full max-h-none max-w-none bg-transparent p-0 text-white outline-none backdrop:bg-black/90 backdrop:backdrop-blur-sm open:flex open:flex-col open:animate-fade"
    >
      {item ? (
        <>
          <div className="flex shrink-0 items-center gap-3 px-4 py-3">
            <span className="font-mono text-sm text-white/60">
              {index! + 1} / {items.length}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.title ?? name}</span>
            <button type="button" aria-label={t('common.close')} onClick={() => onIndex(null)} className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-white/10 transition-colors hover:bg-white/20">
              <RiCloseFill className="size-5" />
            </button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 sm:px-16" onClick={(e) => e.target === e.currentTarget && onIndex(null)}>
            <img key={item.url} src={item.url} alt={item.title ?? name} referrerPolicy="no-referrer" className="max-h-full max-w-full animate-zoom rounded-lg object-contain shadow-2xl" />
            {many ? (
              <>
                <NavButton side="left" label={t('packs.details.galleryPrev')} onClick={() => go(-1)} />
                <NavButton side="right" label={t('packs.details.galleryNext')} onClick={() => go(1)} />
              </>
            ) : null}
          </div>
          {item.description ? <p className="mx-auto max-w-3xl shrink-0 px-4 pt-3 text-center text-sm text-white/70">{item.description}</p> : null}
          {many ? (
            <div ref={strip} className="flex shrink-0 gap-2 overflow-x-auto px-4 py-3 scrollbar-none sm:justify-center">
              {items.map((g, i) => (
                <button key={g.url} type="button" aria-label={g.title ?? `${i + 1}`} aria-current={i === index} onClick={() => onIndex(i)} className={cn('h-14 shrink-0 cursor-pointer overflow-hidden rounded-md opacity-50 ring-2 ring-transparent transition hover:opacity-90', i === index && 'opacity-100 ring-white')}>
                  <img src={g.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" className="aspect-video h-full object-cover" />
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </dialog>
  )
}

function NavButton({ side, label, onClick }: { side: 'left' | 'right'; label: string; onClick: () => void }) {
  const Icon = side === 'left' ? RiArrowLeftSLine : RiArrowRightSLine
  return (
    <button type="button" aria-label={label} onClick={onClick} className={cn('absolute top-1/2 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-black/50 transition-colors hover:bg-black/70', side === 'left' ? 'left-2 sm:left-4' : 'right-2 sm:right-4')}>
      <Icon className="size-6" />
    </button>
  )
}

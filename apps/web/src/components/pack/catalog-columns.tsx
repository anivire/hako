import { Dialog, DialogContent, EmptyState, cn } from '@hako/ui'
import type { Pack, PackAuthor } from '@hako/shared'
import { type CSSProperties, type ReactNode, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ColumnResizer, useColumnWidths } from '../column-resizer'
import type { Selection } from './contents'
import { ProjectDetails } from './details'
import { AuthorPanel, type Catalog, PackSearch } from './search'

function useWide(server: boolean) {
  const media = server ? '(min-width: 64rem)' : '(min-width: 110rem)'
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(media)
      query.addEventListener('change', notify)
      return () => query.removeEventListener('change', notify)
    },
    () => window.matchMedia(media).matches,
  )
}

export function CatalogColumns({ pack, onPack, selected, setSelected, contents }: { pack: Catalog; onPack?: (pack: Pack) => void; selected: Selection | null; setSelected: (selection: Selection | null) => void; contents?: ReactNode }) {
  const { t } = useTranslation()
  const [author, setAuthor] = useState<PackAuthor | null>(null)
  const server = contents === undefined
  const wide = useWide(server)
  const three = useColumnWidths('hako:pack-columns-3', [1, 1, 1.1], ['26rem', '26rem'])
  const two = useColumnWidths(server ? 'hako:server-catalog-columns' : 'hako:pack-columns-2', [1, 1], server ? ['26rem'] : ['26rem', '26rem'])
  const columns = wide && !server ? three : two
  const details = selected ? <ProjectDetails key={`${selected.platform}:${selected.id}`} pack={pack} selection={selected} onPack={onPack} onSelect={setSelected} onAuthor={setAuthor} onClose={wide ? () => setSelected(null) : undefined} /> : null
  return (
    <div className={cn('flex flex-col lg:relative lg:min-h-[36rem] lg:flex-1', server && 'lg:h-[72dvh] lg:flex-none')}>
      <div className="grid gap-4 lg:absolute lg:inset-0 lg:grid-rows-[minmax(0,1fr)] lg:gap-0 lg:[grid-template-columns:var(--cols)]" style={{ '--cols': columns.template } as CSSProperties}>
        {!server ? (
          <>
            <div className="min-h-0 min-w-0 scrollbar-none lg:overflow-y-auto">{contents}</div>
            <ColumnResizer columns={columns} index={0} label={t('packs.resize')} className="hidden lg:flex" />
          </>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-col gap-4 lg:gap-3">
          <div className="min-h-0 min-w-0 scrollbar-none lg:flex-1 lg:basis-0 lg:overflow-y-auto">
            <PackSearch onAuthor={setAuthor} onlyMods={server} pack={pack} onPack={onPack} onSelect={setSelected} selected={selected} />
          </div>
          {author ? (
            <div className="order-first flex min-h-0 min-w-0 shrink-0 flex-col lg:order-none lg:max-h-[40%]">
              <AuthorPanel key={`${author.platform}:${author.id}`} pack={pack} onPack={onPack} author={author} onClose={() => setAuthor(null)} onSelect={setSelected} selected={selected} />
            </div>
          ) : null}
        </div>
        {wide ? <ColumnResizer columns={columns} index={server ? 0 : 1} label={t('packs.resize')} className="hidden lg:flex" /> : null}
        {wide ? (
          details ? (
            <div className="max-h-full min-h-0 min-w-0 self-start overflow-y-auto rounded-xl bg-surface p-4 scrollbar-none">{details}</div>
          ) : (
            <EmptyState className="h-full bg-surface dark:bg-surface" title={t('packs.details.placeholderTitle')} description={t('packs.details.placeholder')} />
          )
        ) : (
          <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
            {selected ? (
              <DialogContent title={<span className="sr-only">{t('packs.details.title')}</span>} className="w-[min(96vw,44rem)]">
                <div className="px-6 pb-6">{details}</div>
              </DialogContent>
            ) : null}
          </Dialog>
        )}
      </div>
    </div>
  )
}

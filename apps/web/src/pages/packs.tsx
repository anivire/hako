import { RiAddFill, RiServerFill } from '@remixicon/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PACK_TYPES, type PackLoader, type PackSummary } from '@hako/shared'
import { Button, Card, Dialog, DialogContent, EmptyState, Field, Input, Skeleton, toast } from '@hako/ui'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { Page, PageHeader } from '../components/app-shell'
import { LoaderBadge, LoaderPicker, MinecraftVersionSelect, PackAvatar, TYPE_ICONS } from '../components/pack/bits'
import { TLink } from '../components/transition-link'
import { api } from '../lib/api'
import { formatBytes } from '../lib/format'
import { errorMessage, keys } from '../lib/queries'

function CreatePack({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const [name, setName] = useState('')
  const [minecraft, setMinecraft] = useState('')
  const [loader, setLoader] = useState<PackLoader>('fabric')
  const create = useMutation({
    mutationFn: (_openFiles: boolean) => api.createPack({ name: name.trim(), minecraft, loader }),
    onSuccess: (pack, openFiles) => {
      client.setQueryData(keys.pack(pack.id), pack)
      void client.invalidateQueries({ queryKey: keys.packs, exact: true })
      navigate(`/packs/${pack.id}${openFiles ? '?path=overrides' : ''}`, { state: { openFiles } })
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim() && minecraft && !create.isPending) create.mutate(false)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('packs.create')} description={t('packs.createHint')}>
        <form onSubmit={submit} className="flex flex-col gap-4 px-6 pb-6 pt-2">
          <Field label={t('packs.name')} htmlFor="pack-name">
            <Input id="pack-name" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <Field label={t('packs.minecraft')}>
            <MinecraftVersionSelect value={minecraft} onChange={setMinecraft} />
          </Field>
          <Field label={t('packs.loader')}>
            <LoaderPicker value={loader} onChange={setLoader} />
          </Field>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" disabled={!name.trim() || !minecraft || create.isPending} loading={create.isPending && create.variables} onClick={() => create.mutate(true)}>
              {t('packs.createAndOpenFiles')}
            </Button>
            <Button type="submit" variant="accent" loading={create.isPending && !create.variables} disabled={!name.trim() || !minecraft || create.isPending}>
              {t('packs.create')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function PackCard({ pack }: { pack: PackSummary }) {
  const { t, i18n } = useTranslation()
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' })
  return (
    <TLink to={`/packs/${pack.id}`} className="group">
      <Card className="flex h-full min-h-40 flex-col gap-4 p-5 transition-colors group-hover:bg-muted">
        <div className="flex items-start gap-3">
          <PackAvatar icon={pack.icon} size={48} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{pack.name}</div>
            <div className="mt-1">
              <LoaderBadge loader={pack.loader} minecraft={pack.minecraft} />
            </div>
          </div>
        </div>
        {pack.description ? <p className="line-clamp-2 text-[0.8125rem] text-muted-foreground">{pack.description}</p> : null}
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {PACK_TYPES.filter((type) => pack.counts[type]).map((type) => {
            const Icon = TYPE_ICONS[type]
            return (
              <span key={type} className="inline-flex items-center gap-1">
                <Icon className="size-3.5" />
                {t(`packs.count.${type}`, { count: pack.counts[type] })}
              </span>
            )
          })}
          <span>{formatBytes(pack.size)}</span>
          {pack.servers.length ? (
            <span className="inline-flex items-center gap-1">
              <RiServerFill className="size-3.5" />
              {pack.servers.length}
            </span>
          ) : null}
        </div>
        <div className="text-xs text-subtle-foreground">{[pack.author, date.format(new Date(pack.updatedAt))].filter(Boolean).join(' · ')}</div>
      </Card>
    </TLink>
  )
}

export function PacksPage() {
  const { t } = useTranslation()
  const [creating, setCreating] = useState(false)
  const packs = useQuery({ queryKey: keys.packs, queryFn: api.packs })
  const create = (
    <Button variant="accent" onClick={() => setCreating(true)}>
      <RiAddFill />
      {t('packs.create')}
    </Button>
  )
  return (
    <Page>
      <PageHeader title={t('packs.title')} description={t('packs.description')} actions={packs.data?.length ? create : null} />
      {packs.isPending ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : packs.error ? (
        <EmptyState title={errorMessage(packs.error, t)} />
      ) : !packs.data.length ? (
        <EmptyState title={t('packs.empty')} description={t('packs.emptyHint')} action={create} />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {packs.data.map((p) => (
            <PackCard key={p.id} pack={p} />
          ))}
        </div>
      )}
      <CreatePack open={creating} onOpenChange={setCreating} />
    </Page>
  )
}

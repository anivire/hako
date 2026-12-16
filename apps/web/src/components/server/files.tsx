import {
  RiArrowLeftFill,
  RiCheckFill,
  RiCloseFill,
  RiDeleteBinFill,
  RiDownloadFill,
  RiErrorWarningFill,
  RiFileTextFill,
  RiFolder3Fill,
  RiFolderAddFill,
  RiFolderZipFill,
  RiSearchLine,
  RiSave3Fill,
  RiServerFill,
  RiUploadCloud2Fill,
  RiUploadFill,
} from '@remixicon/react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { FileEntry, FileMatch } from '@hako/shared'
import { Badge, Button, Card, Dialog, DialogContent, EmptyState, Field, Input, Popover, PopoverContent, PopoverTrigger, Progress, Skeleton, Tooltip, cn, toast } from '@hako/ui'
import { type DragEvent, type FormEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { ask } from '../../lib/confirm'
import { api } from '../../lib/api'
import { formatBytes, joinPath, parentPath } from '../../lib/format'
import { errorMessage, keys, useUser } from '../../lib/queries'
import { useDebounced } from '../../lib/use-debounced'
import { droppedFiles, uploads, useUploads } from '../../lib/uploads'
import { CodeEditor, languageOf } from '../code-editor'

type Scope = { id: string }

const DRAG_TYPE = 'application/x-hako-path'
const SEARCH_LIMIT = 200
const ARCHIVE = /\.(zip|tar|tar\.gz|tgz)$/i

function FileEditor({ server, path, onClose, upload }: { server: Scope; path: string; onClose: () => void; upload?: React.ReactNode }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const file = useQuery({ queryKey: keys.file(server.id, path), queryFn: () => api.readFile(server.id, path), gcTime: 0 })
  const [draft, setDraft] = useState<string | null>(null)
  const dirty = draft !== null && draft !== file.data?.content
  const save = useMutation({
    mutationFn: (content: string) => api.writeFile(server.id, path, content),
    onSuccess: (_, content) => {
      client.setQueryData(keys.file(server.id, path), { content })
      client.invalidateQueries({ queryKey: keys.files(server.id, parentPath(path)) })
      toast.success(t('files.saved'))
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const submit = () => {
    if (draft !== null && dirty && !save.isPending) save.mutate(draft)
  }
  const close = () => {
    if (!dirty) return onClose()
    void ask({ title: t('files.discard'), confirm: t('common.discardChanges'), danger: true }).then((ok) => ok && onClose())
  }
  return (
    <Card className="flex h-[calc(100dvh-15rem)] min-h-96 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 p-2.5">
        <Tooltip content={t('files.back')}>
          <Button variant="ghost" size="icon-sm" onClick={close} aria-label={t('files.back')}>
            <RiArrowLeftFill />
          </Button>
        </Tooltip>
        <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem]">
          <span className="text-muted-foreground">{parentPath(path) ? `${parentPath(path)}/` : ''}</span>
          {path.split('/').pop()}
          {dirty ? <span className="ml-2 inline-block size-2 rounded-full bg-warning align-middle" aria-label={t('files.unsaved')} /> : null}
        </span>
        <Badge>{languageOf(path).name}</Badge>
        {upload}
        <Tooltip content={t('files.download')}>
          <Button asChild variant="ghost" size="icon-sm">
            <a href={api.downloadUrl(server.id, path)} download aria-label={t('files.download')}>
              <RiDownloadFill />
            </a>
          </Button>
        </Tooltip>
        <Button size="sm" variant="accent" loading={save.isPending} disabled={!dirty} onClick={submit}>
          <RiSave3Fill />
          {t('common.save')}
        </Button>
      </div>
      <div className="min-h-0 flex-1 px-2 pb-2">
        {file.error ? (
          <EmptyState title={errorMessage(file.error, t)} />
        ) : file.isPending ? (
          <div className="flex flex-col gap-2.5 p-4">
            {[40, 72, 56, 64, 30, 80, 48].map((w, i) => (
              <Skeleton key={i} className="h-3.5" style={{ width: `${w}%` }} />
            ))}
          </div>
        ) : (
          <CodeEditor path={path} value={file.data.content} onChange={setDraft} onSave={submit} />
        )}
      </div>
    </Card>
  )
}

export function UploadManager({ server }: { server: Scope }) {
  const { t } = useTranslation()
  const list = useUploads(server.id)
  const [collapsed, setCollapsed] = useState(false)
  if (!list.length) return null
  const active = list.filter((u) => u.status === 'queued' || u.status === 'uploading')
  const total = list.reduce((sum, u) => sum + u.file.size, 0)
  const loaded = list.reduce((sum, u) => sum + (u.status === 'done' ? u.file.size : u.loaded), 0)
  return (
    <Card className="fixed bottom-4 right-4 z-40 w-[min(calc(100vw-2rem),24rem)] overflow-hidden shadow-xl">
      <div className="flex items-center gap-2 px-3.5 py-2.5">
        <RiUploadCloud2Fill className="size-5 shrink-0 text-accent" />
        <button type="button" className="min-w-0 flex-1 cursor-pointer text-left text-sm font-medium" onClick={() => setCollapsed(!collapsed)}>
          {active.length ? t('files.uploading', { count: active.length }) : t('files.uploadsDone')}
          <span className="ml-2 font-normal text-muted-foreground tabular-nums">
            {formatBytes(loaded)} / {formatBytes(total)}
          </span>
        </button>
        {active.length ? (
          <Button size="sm" variant="ghost" onClick={() => uploads.cancelAll(server.id)}>
            {t('files.cancelAll')}
          </Button>
        ) : (
          <Tooltip content={t('common.close')}>
            <Button size="icon-sm" variant="ghost" aria-label={t('common.close')} onClick={() => uploads.clear(server.id)}>
              <RiCloseFill />
            </Button>
          </Tooltip>
        )}
      </div>
      <Progress value={total ? loaded / total : 0} className="rounded-none" />
      {collapsed ? null : (
        <ul className="max-h-64 overflow-y-auto p-1.5">
          {list.map((u) => (
            <li key={u.id} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
              <div className="min-w-0 flex-1">
                <Tooltip content={u.path}>
                  <div className="truncate font-mono text-xs">{u.path}</div>
                </Tooltip>
                {u.status === 'uploading' || u.status === 'queued' ? (
                  <Progress value={u.file.size ? u.loaded / u.file.size : 0} className="mt-1 h-1" />
                ) : (
                  <div className={cn('text-xs', u.status === 'error' ? 'text-danger' : 'text-muted-foreground')}>
                    {u.status === 'error' ? errorMessage(new Error(u.error), t) : u.status === 'canceled' ? t('files.canceled') : formatBytes(u.file.size)}
                  </div>
                )}
              </div>
              {u.status === 'done' ? (
                <RiCheckFill className="size-4 text-success" />
              ) : u.status === 'error' ? (
                <RiErrorWarningFill className="size-4 text-danger" />
              ) : u.status === 'canceled' ? null : (
                <Button size="icon-sm" variant="ghost" aria-label={t('common.cancel')} onClick={() => uploads.cancel(u.id)}>
                  <RiCloseFill />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

export function ServerFiles({ server, sftp = true, uploadWhileEditing = false }: { server: Scope; sftp?: boolean; uploadWhileEditing?: boolean }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [params, setParams] = useSearchParams()
  const dir = params.get('path') ?? ''
  const editing = params.get('file')
  const [folder, setFolder] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const depth = useRef(0)
  const upload = useRef<HTMLInputElement>(null)
  const files = useQuery({ queryKey: keys.files(server.id, dir), queryFn: () => api.files(server.id, dir), placeholderData: keepPreviousData })
  const refresh = () => client.invalidateQueries({ queryKey: ['files', server.id] })
  const navigate = (change: (next: URLSearchParams) => void) =>
    setParams((p) => {
      const next = new URLSearchParams(p)
      change(next)
      return next
    })
  const open = (path: string) => {
    setQuery('')
    navigate((next) => {
      next.delete('file')
      if (path) next.set('path', path)
      else next.delete('path')
    })
  }
  const edit = (path: string | null) => navigate((next) => (path ? next.set('file', path) : next.delete('file')))
  const remove = useMutation({
    mutationFn: (entry: FileEntry) => api.removePath(server.id, joinPath(dir, entry.name)),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const move = useMutation({
    mutationFn: ({ from, to }: { from: string; to: string }) => api.movePath(server.id, from, to),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const [query, setQuery] = useState('')
  const q = useDebounced(query.trim())
  const search = useQuery({ queryKey: ['files', server.id, 'search', q], queryFn: () => api.searchFiles(server.id, q), enabled: q.length >= 2, placeholderData: keepPreviousData })
  const extract = useMutation({
    mutationFn: (path: string) => api.extract(server.id, path),
    onSuccess: (result) => {
      toast.success(t('files.extracted', { count: result.files }))
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const makeDir = useMutation({
    mutationFn: (name: string) => api.makeDir(server.id, joinPath(dir, name)),
    onSuccess: () => {
      setFolder(null)
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  })
  const send = (target: string, list: { file: File; path: string }[]) => {
    if (list.length) uploads.add(server.id, list.map((x) => ({ file: x.file, path: joinPath(target, x.path) })), refresh)
  }
  const submitFolder = (e: FormEvent) => {
    e.preventDefault()
    if (folder?.trim()) makeDir.mutate(folder.trim())
  }
  const internal = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE)
  const accepts = (e: DragEvent) => internal(e) || e.dataTransfer.types.includes('Files')
  const dropInto = async (e: DragEvent, target: string) => {
    e.preventDefault()
    e.stopPropagation()
    depth.current = 0
    setDropTarget(null)
    const from = e.dataTransfer.getData(DRAG_TYPE)
    if (from) {
      const to = joinPath(target, from.split('/').pop()!)
      if (to !== from && target !== from && !target.startsWith(`${from}/`)) move.mutate({ from, to })
      return
    }
    send(target, await droppedFiles(e.dataTransfer))
  }
  const targetProps = (target: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!accepts(e) || (internal(e) && target === dir)) return setDropTarget(null)
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = internal(e) ? 'move' : 'copy'
      setDropTarget(target)
    },
    onDrop: (e: DragEvent) => void dropInto(e, target),
  })

  const uploadFiles = (
    <>
      <Button size="sm" onClick={() => upload.current?.click()}>
        <RiUploadFill />
        {t('files.upload')}
      </Button>
      <input
        ref={upload}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const list = [...(e.target.files ?? [])]
          e.target.value = ''
          const target = editing ? parentPath(editing) : dir
          const allowed = list.filter((file) => joinPath(target, file.name) !== editing)
          if (allowed.length !== list.length) toast.error(t('files.uploadOpenFile'))
          send(target, allowed.map((file) => ({ file, path: file.name })))
        }}
      />
    </>
  )
  if (editing) return <FileEditor key={editing} server={server} path={editing} onClose={() => edit(null)} upload={uploadWhileEditing ? uploadFiles : undefined} />

  const crumbs = dir ? dir.split('/') : []
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' })
  const dropHere = dropTarget === dir
  return (
    <div
      className="flex flex-col gap-3"
      onDragEnter={(e) => {
        if (accepts(e)) depth.current += 1
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1)
        if (!depth.current) setDropTarget(null)
      }}
      {...targetProps(dir)}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="icon-sm" disabled={!dir} onClick={() => open(parentPath(dir))} aria-label={t('files.up')} {...(dir ? targetProps(parentPath(dir)) : {})}>
          <RiArrowLeftFill />
        </Button>
        <nav className="flex min-w-0 flex-1 flex-wrap items-center gap-1 font-mono text-[0.8125rem]">
          {['', ...crumbs.map((_, i) => crumbs.slice(0, i + 1).join('/'))].map((path, i) => (
            <span key={path} className="flex items-center gap-1">
              {i > 1 ? <span className="text-subtle-foreground">/</span> : null}
              <button
                type="button"
                className={cn(
                  'cursor-pointer break-all rounded px-1 text-muted-foreground hover:text-foreground',
                  dropTarget === path && path !== dir && 'bg-accent-soft text-accent',
                )}
                onClick={() => open(path)}
                {...targetProps(path)}
              >
                {i ? crumbs[i - 1] : '/'}
              </button>
            </span>
          ))}
        </nav>
        <div className="relative w-full sm:w-56">
          <RiSearchLine className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} placeholder={t('files.search')} aria-label={t('files.search')} className="h-8 pl-9" />
        </div>
        {sftp ? <SftpInfo server={server} /> : null}
        <Button size="sm" onClick={() => setFolder('')}>
          <RiFolderAddFill />
          {t('files.newFolder')}
        </Button>
        {uploadFiles}
      </div>
      <Dialog open={folder !== null} onOpenChange={(open) => !open && setFolder(null)}>
        <DialogContent title={t('files.createFolder')} className="w-[min(92vw,26rem)]">
          <form onSubmit={submitFolder} className="flex flex-col gap-4 px-6 pb-5 pt-3">
            <Field label={t('files.folderName')}>
              <Input value={folder ?? ''} onChange={(e) => setFolder(e.target.value)} autoFocus />
            </Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setFolder(null)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="accent" disabled={!folder?.trim()} loading={makeDir.isPending}>
                {t('common.create')}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <div className="relative">
        {query.trim().length >= 2 ? (
          <SearchResults server={server} results={search.data} pending={search.isPending || q !== query.trim()} onOpen={(m) => (m.dir ? open(m.path) : edit(m.path))} />
        ) : files.isPending ? (
          <Card className="flex flex-col gap-1 p-1.5">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-2.5 py-2">
                <Skeleton className="size-4 rounded" />
                <Skeleton className="h-3.5" style={{ width: `${[38, 22, 30, 45, 26, 34, 20, 28][i]}%` }} />
                <Skeleton className="ml-auto hidden h-3 w-14 sm:block" />
                <Skeleton className="hidden h-3 w-24 md:block" />
              </div>
            ))}
          </Card>
        ) : files.error ? (
          <EmptyState title={errorMessage(files.error, t)} />
        ) : !files.data.length ? (
          <EmptyState icon={<RiUploadCloud2Fill className="size-10 text-subtle-foreground" />} title={t('files.empty')} description={dir ? t('files.dropHint') : t('files.emptyRoot')} />
        ) : (
          <Card className="overflow-hidden p-1.5">
            {files.data.map((entry) => {
              const path = joinPath(dir, entry.name)
              return (
                <div
                  key={entry.name}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_TYPE, path)
                    e.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragEnd={() => setDropTarget(null)}
                  {...(entry.dir ? targetProps(path) : {})}
                  className={cn(
                    'group flex items-center gap-3 rounded-lg px-2.5 py-1.5 hover:bg-muted',
                    dropTarget === path && 'bg-accent-soft shadow-[inset_0_0_0_1px_var(--color-accent)]',
                  )}
                >
                  <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left text-sm" onClick={() => (entry.dir ? open(path) : edit(path))}>
                    {entry.dir ? <RiFolder3Fill className="size-4 shrink-0 text-accent" /> : <RiFileTextFill className="size-4 shrink-0 text-muted-foreground" />}
                    <span className="break-all">{entry.name}</span>
                  </button>
                  <span className="hidden w-20 text-right font-mono text-xs text-subtle-foreground sm:block">{entry.dir ? '' : formatBytes(entry.size)}</span>
                  <span className="hidden w-32 text-right text-xs text-subtle-foreground md:block">{date.format(new Date(entry.modifiedAt))}</span>
                  <div className="flex gap-0.5">
                    {!entry.dir && ARCHIVE.test(entry.name) ? (
                      <Tooltip content={t('files.extract')}>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('files.extract')}
                          loading={extract.isPending && extract.variables === path}
                          onClick={() => {
                            void ask({ title: t('files.extractConfirm', { name: entry.name }), description: t('files.extractHint'), confirm: t('files.extract') }).then((ok) => ok && extract.mutate(path))
                          }}
                        >
                          <RiFolderZipFill />
                        </Button>
                      </Tooltip>
                    ) : null}
                    {entry.dir ? null : (
                      <Tooltip content={t('files.download')}>
                        <Button asChild variant="ghost" size="icon-sm">
                          <a href={api.downloadUrl(server.id, path)} download aria-label={t('files.download')}>
                            <RiDownloadFill />
                          </a>
                        </Button>
                      </Tooltip>
                    )}
                    <Tooltip content={t('common.delete')}>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('common.delete')}
                        onClick={() => {
                          void ask({ title: t('files.confirmDelete', { name: entry.name }), confirm: t('common.delete'), danger: true }).then((ok) => ok && remove.mutate(entry))
                        }}
                      >
                        <RiDeleteBinFill />
                      </Button>
                    </Tooltip>
                  </div>
                </div>
              )
            })}
          </Card>
        )}
        {dropHere ? (
          <div className="pointer-events-none absolute inset-0 grid place-items-center rounded-xl bg-accent-soft/80 shadow-[inset_0_0_0_2px_var(--color-accent)] backdrop-blur-[1px]">
            <span className="flex items-center gap-2 text-sm font-medium text-accent">
              <RiUploadCloud2Fill className="size-5" />
              {t('files.dropHere', { path: `/${dir}` })}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function SearchResults({ server, results, pending, onOpen }: { server: Scope; results?: FileMatch[]; pending: boolean; onOpen: (match: FileMatch) => void }) {
  const { t } = useTranslation()
  if (!results) return <Card className="flex flex-col gap-1 p-1.5">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="mx-2.5 my-2 h-3.5" style={{ width: `${[40, 28, 34, 22][i]}%` }} />)}</Card>
  if (!results.length) return <EmptyState icon={<RiSearchLine className="size-10 text-subtle-foreground" />} title={t('files.searchEmpty')} />
  return (
    <Card className={cn('overflow-hidden p-1.5 transition-opacity', pending && 'opacity-60')}>
      {results.map((m) => {
        const parent = parentPath(m.path)
        return (
          <div key={m.path} className="flex items-center gap-3 rounded-lg px-2.5 py-1.5 hover:bg-muted">
            <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left text-sm" onClick={() => onOpen(m)}>
              {m.dir ? <RiFolder3Fill className="size-4 shrink-0 text-accent" /> : <RiFileTextFill className="size-4 shrink-0 text-muted-foreground" />}
              <span className="min-w-0 break-all">
                {m.name}
                {parent ? <span className="ml-2 font-mono text-xs text-subtle-foreground">/{parent}</span> : null}
              </span>
            </button>
            <span className="hidden w-20 text-right font-mono text-xs text-subtle-foreground sm:block">{m.dir ? '' : formatBytes(m.size)}</span>
            {m.dir ? null : (
              <Tooltip content={t('files.download')}>
                <Button asChild variant="ghost" size="icon-sm">
                  <a href={api.downloadUrl(server.id, m.path)} download aria-label={t('files.download')}>
                    <RiDownloadFill />
                  </a>
                </Button>
              </Tooltip>
            )}
          </div>
        )
      })}
      {results.length >= SEARCH_LIMIT ? <div className="px-2.5 py-2 text-xs text-muted-foreground">{t('files.searchLimit', { count: SEARCH_LIMIT })}</div> : null}
    </Card>
  )
}

function SftpInfo({ server }: { server: Scope }) {
  const { t } = useTranslation()
  const user = useUser()
  const system = useQuery({ queryKey: ['system'], queryFn: api.system, staleTime: 60_000 })
  const port = system.data?.sftpPort
  if (!port) return null
  const rows: [string, string][] = [
    [t('files.sftpHost'), `sftp://${location.hostname}`],
    [t('files.sftpPort'), String(port)],
    [t('files.sftpUser'), `${user.username}.${server.id}`],
  ]
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost">
          <RiServerFill />
          SFTP
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-4">
        <div className="mb-2 text-sm font-medium">{t('files.sftpTitle')}</div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>
                <button type="button" className="cursor-pointer break-all text-left font-mono hover:text-accent" onClick={() => navigator.clipboard.writeText(value).then(() => toast.success(t('files.sftpCopied')))}>
                  {value}
                </button>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">{t('files.sftpHint')}</p>
      </PopoverContent>
    </Popover>
  )
}

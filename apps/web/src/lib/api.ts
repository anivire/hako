import type {
  CrashReport,
  AdminUser,
  SessionInfo,
  InviteInfo,
  Member,
  Permission,
  ProviderId,
  ProviderInfo,
  AddonSearchResult,
  AddonUpdate,
  AddonVersion,
  AddonsOverview,
  BackupsOverview,
  ScheduleInput,
  SchedulesOverview,
  WorldsOverview,
  FileEntry,
  FileMatch,
  PlayerEntry,
  PlayerList,
  QuickStats,
  ModpackStatus,
  PlayerRecord,
  GameTemplate,
  Invite,
  Locale,
  PowerAction,
  Server,
  ServerCreateInput,
  ServerUpdateInput,
  PortCheck,
  User,
  VariableOption,
  JobInfo,
  Pack,
  PackCategory,
  PackDiff,
  PackEntryType,
  PackLoader,
  PackPlatform,
  PackProjectDetails,
  PackRetargetChange,
  PackSearchResult,
  PackSort,
  PackRevision,
  PackSummary,
  PackUpdate,
  PackVersion,
} from '@hako/shared'
import { MAX_UPLOAD_BYTES } from '@hako/shared'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

async function failure(res: Response): Promise<ApiError> {
  let message = res.statusText
  try {
    message = ((await res.json()) as { error?: string }).error ?? message
  } catch {}
  return new ApiError(res.status, message)
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const raw = body instanceof Blob
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  })
  if (!res.ok) throw await failure(res)
  return (await res.json()) as T
}

const get = <T>(path: string) => request<T>('GET', path)
const PACK_SCOPE = 'pack-'
export const packScope = (id: string) => `${PACK_SCOPE}${id}`
const at = (id: string) => (id.startsWith(PACK_SCOPE) ? `/packs/${encodeURIComponent(id.slice(PACK_SCOPE.length))}` : `/servers/${encodeURIComponent(id)}`)
const pk = (id: string) => `/packs/${encodeURIComponent(id)}`
type CatalogTarget = { id: string; loader: string; minecraft: string; serverId?: string }
const catalogQuery = (target: CatalogTarget): Record<string, string> => target.serverId ? { loader: target.loader, minecraft: target.minecraft } : {}
const proj = (id: string, platform: PackPlatform, project: string) => `${pk(id)}/project/${platform}/${encodeURIComponent(project)}`
const p = (path: string) => `path=${encodeURIComponent(path)}`

export const api = {
  me: () => get<User>('/auth/me'),
  login: (username: string, password: string) => request<User>('POST', '/auth/login', { username, password }),
  logout: () => request<{ ok: true }>('POST', '/auth/logout'),
  invite: (code: string) => get<InviteInfo>(`/auth/invite/${encodeURIComponent(code)}`),
  register: (code: string, username: string, password: string) => request<User>('POST', '/auth/register', { code, username, password }),
  setLocale: (locale: Locale) => request<User>('PATCH', '/auth/locale', { locale }),
  sessions: () => get<SessionInfo[]>('/auth/sessions'),
  revokeSession: (id: string) => request<{ signedOut: boolean }>('DELETE', `/auth/sessions/${encodeURIComponent(id)}`),
  revokeOtherSessions: () => request<{ ok: true }>('DELETE', '/auth/sessions'),
  changePassword: (currentPassword: string, newPassword: string) => request<{ ok: true }>('POST', '/auth/password', { currentPassword, newPassword }),

  users: () => get<AdminUser[]>('/admin/users'),
  setUserRole: (id: number, role: 'admin' | 'user') => request<AdminUser[]>('PATCH', `/admin/users/${id}`, { role }),
  deleteUser: (id: number) => request<AdminUser[]>('DELETE', `/admin/users/${id}`),
  invites: () => get<Invite[]>('/admin/invites'),
  createInvite: (input: { role: 'admin' | 'user'; note: string | null; days: number | null; multiUse: boolean }) => request<{ code: string; invites: Invite[] }>('POST', '/admin/invites', input),
  deleteInvite: (id: number) => request<Invite[]>('DELETE', `/admin/invites/${id}`),
  providers: () => get<ProviderInfo[]>('/admin/providers'),
  providerStatus: (id: ProviderId) => get<{ reachable: boolean }>(`/admin/providers/${id}/status`),
  setCurseforgeKey: (key: string | null) => request<ProviderInfo[]>('PUT', '/admin/providers/curseforge', { key }),
  findUsers: (q: string) => get<{ id: number; username: string }[]>(`/users?q=${encodeURIComponent(q)}`),
  acceptInvite: (code: string) => request<{ serverId: string }>('POST', `/auth/invite/${encodeURIComponent(code)}/accept`),
  members: (id: string) => get<Member[]>(`${at(id)}/members`),
  setMember: (id: string, userId: number, permissions: Permission[]) => request<Member[]>('PUT', `${at(id)}/members/${userId}`, { permissions }),
  removeMember: (id: string, userId: number) => request<Member[]>('DELETE', `${at(id)}/members/${userId}`),
  serverInvites: (id: string) => get<Invite[]>(`${at(id)}/invites`),
  createServerInvite: (id: string, input: { permissions: Permission[]; note: string | null; days: number | null; multiUse: boolean }) => request<{ code: string; invites: Invite[] }>('POST', `${at(id)}/invites`, input),
  deleteServerInvite: (id: string, inviteId: number) => request<Invite[]>('DELETE', `${at(id)}/invites/${inviteId}`),

  serverStats: () => get<Record<string, QuickStats>>('/servers/stats'),
  system: () => get<{ docker: boolean; cpus: number | null; memory: number | null; sftpPort: number | null; disk: { total: number; free: number } | null }>('/system'),
  games: () => get<GameTemplate[]>('/games'),
  portCheck: (game: string, ports: Record<string, string>) => get<PortCheck[]>(`/games/${encodeURIComponent(game)}/ports?${new URLSearchParams(ports)}`),
  variableOptions: (game: string, key: string, q: string, vars: Record<string, string>) =>
    get<VariableOption[]>(`/games/${encodeURIComponent(game)}/options/${encodeURIComponent(key)}?q=${encodeURIComponent(q)}&vars=${encodeURIComponent(JSON.stringify(vars))}`),
  servers: () => get<Server[]>('/servers'),
  server: (id: string) => get<Server>(at(id)),
  createServer: (input: ServerCreateInput) => request<Server>('POST', '/servers', input),
  updateServer: (id: string, input: ServerUpdateInput) => request<Server>('PATCH', at(id), input),
  deleteServer: (id: string) => request<{ ok: true }>('DELETE', at(id)),
  updateImage: (id: string) => request<{ ok: true }>('POST', `${at(id)}/updates/image`),
  power: (id: string, action: PowerAction) => request<{ ok: true }>('POST', `${at(id)}/power`, { action }),

  process: (id: string) => get<{ command: string | null }>(`${at(id)}/process`),
  crash: (id: string) => get<CrashReport>(`${at(id)}/crash`),
  dismissCrash: (id: string) => request<{ ok: true }>('DELETE', `${at(id)}/crash`),
  shareCrash: (id: string) => request<{ url: string }>('POST', `${at(id)}/crash/share`),
  usage: (id: string) => get<{ bytes: number }>(`${at(id)}/usage`),
  files: (id: string, path: string) => get<FileEntry[]>(`${at(id)}/files?${p(path)}`),
  searchFiles: (id: string, query: string) => get<FileMatch[]>(`${at(id)}/files/search?q=${encodeURIComponent(query)}`),
  extract: (id: string, path: string) => request<{ files: number }>('POST', `${at(id)}/files/extract?${p(path)}`),
  readFile: (id: string, path: string) => get<{ content: string }>(`${at(id)}/files/content?${p(path)}`),
  writeFile: (id: string, path: string, content: string) => request<{ ok: true }>('PUT', `${at(id)}/files/content?${p(path)}`, { content }),
  makeDir: (id: string, path: string) => request<{ ok: true }>('POST', `${at(id)}/files/folder?${p(path)}`),
  upload: (id: string, path: string, file: Blob) => (file.size > MAX_UPLOAD_BYTES ? Promise.reject(new ApiError(413, 'FILE_TOO_LARGE')) : request<{ ok: true }>('POST', `${at(id)}/files/upload?${p(path)}`, file)),
  uploadUrl: (id: string, path: string) => `/api${at(id)}/files/upload?${p(path)}`,
  movePath: (id: string, from: string, to: string) => request<{ ok: true }>('POST', `${at(id)}/files/move?${p(from)}`, { to }),
  removePath: (id: string, path: string) => request<{ ok: true }>('DELETE', `${at(id)}/files?${p(path)}`),
  downloadUrl: (id: string, path: string) => `/api${at(id)}/files/download?${p(path)}`,

  backups: (id: string) => get<BackupsOverview>(`${at(id)}/backups`),
  createBackup: (id: string) => request<{ ok: true }>('POST', `${at(id)}/backups`),
  setBackupLimit: (id: string, limit: number) => request<BackupsOverview>('PATCH', `${at(id)}/backups`, { limit }),
  restoreBackup: (id: string, name: string) => request<{ ok: true }>('POST', `${at(id)}/backups/${encodeURIComponent(name)}/restore`),
  deleteBackup: (id: string, name: string) => request<BackupsOverview>('DELETE', `${at(id)}/backups/${encodeURIComponent(name)}`),
  backupDownloadUrl: (id: string, name: string) => `/api${at(id)}/backups/${encodeURIComponent(name)}/download`,

  worlds: (id: string) => get<WorldsOverview>(`${at(id)}/worlds`),
  selectWorld: (id: string, name: string) => request<WorldsOverview>('PUT', `${at(id)}/worlds/current`, { name }),
  uploadWorld: (id: string, file: File) => request<WorldsOverview>('POST', `${at(id)}/worlds/upload?name=${encodeURIComponent(file.name)}`, file),
  deleteWorld: (id: string, name: string) => request<WorldsOverview>('DELETE', `${at(id)}/worlds/${encodeURIComponent(name)}`),
  worldDownloadUrl: (id: string, name: string) => `/api${at(id)}/worlds/${encodeURIComponent(name)}/download`,

  schedules: (id: string) => get<SchedulesOverview>(`${at(id)}/schedules`),
  createSchedule: (id: string, input: ScheduleInput) => request<SchedulesOverview>('POST', `${at(id)}/schedules`, input),
  updateSchedule: (id: string, sid: number, input: ScheduleInput) => request<SchedulesOverview>('PUT', `${at(id)}/schedules/${sid}`, input),
  deleteSchedule: (id: string, sid: number) => request<SchedulesOverview>('DELETE', `${at(id)}/schedules/${sid}`),
  runSchedule: (id: string, sid: number) => request<SchedulesOverview>('POST', `${at(id)}/schedules/${sid}/run`),

  addons: (id: string) => get<AddonsOverview>(`${at(id)}/addons`),
  roster: (id: string) => get<PlayerRecord[]>(`${at(id)}/players`),
  setMap: (id: string, provider: string | null) => request<Server>('PUT', `${at(id)}/map`, { provider }),
  setMapShare: (id: string, on: boolean) => request<Server>('POST', `${at(id)}/map/share`, { on }),
  mapUrl: (id: string) => `/api${at(id)}/map/`,
  kickPlayer: (id: string, name: string) => request<{ ok: true }>('POST', `${at(id)}/players/kick`, { name }),
  players: (id: string, list: PlayerList) => get<PlayerEntry[]>(`${at(id)}/players/${list}`),
  addPlayer: (id: string, list: PlayerList, name: string) => request<{ via: 'console' | 'file' }>('POST', `${at(id)}/players/${list}`, { name }),
  removePlayer: (id: string, list: PlayerList, name: string) => request<{ via: 'console' | 'file' }>('DELETE', `${at(id)}/players/${list}?name=${encodeURIComponent(name)}`),
  addonIcon: (id: string, url: string) => `/api${at(id)}/addons/icon?url=${encodeURIComponent(url)}`,
  unlinkModpack: (id: string) => request<Server>('POST', `${at(id)}/addons/unlink`),
  setPackShare: (id: string, on: boolean) => request<Server>('POST', `${at(id)}/addons/pack`, { on }),
  modpackStatus: (id: string) => get<ModpackStatus | null>(`${at(id)}/addons/modpack`),
  addonUpdates: (id: string) => get<AddonUpdate[]>(`${at(id)}/addons/updates`),
  updateAddons: (id: string, paths: string[]) => request<{ updated: number }>('POST', `${at(id)}/addons/update`, { paths }),
  searchAddons: (id: string, source: string, q: string, offset: number) => get<AddonSearchResult>(`${at(id)}/addons/${source}/search?q=${encodeURIComponent(q)}&offset=${offset}`),
  addonVersions: (id: string, source: string, project: string) => get<AddonVersion[]>(`${at(id)}/addons/${source}/${encodeURIComponent(project)}/versions`),
  installAddon: (id: string, source: string, projectId: string, versionId?: string) => request<{ installed: string[] }>('POST', `${at(id)}/addons`, { source, projectId, versionId }),
  toggleAddon: (id: string, path: string, enabled: boolean) => request<{ ok: true }>('PATCH', `${at(id)}/addons`, { path, enabled }),
  removeAddon: (id: string, path: string) => request<{ ok: true }>('DELETE', `${at(id)}/addons?${p(path)}`),

  packs: () => get<PackSummary[]>('/packs'),
  pack: (id: string) => get<Pack>(pk(id)),
  createPack: (input: { name: string; minecraft: string; loader: PackLoader }) => request<Pack>('POST', '/packs', input),
  updatePack: (id: string, input: { name?: string; description?: string; icon?: string | null; loaderVersion?: string | null }) => request<Pack>('PATCH', pk(id), input),
  deletePack: (id: string) => request<{ ok: true }>('DELETE', pk(id)),
  minecraftVersions: (snapshots: boolean) => get<string[]>(`/packs/minecraft-versions?snapshots=${snapshots}`),
  packCategories: (type: PackEntryType) => get<PackCategory[]>(`/packs/categories/${type}`),
  packIcon: (url: string) => `/api/packs/icon?url=${encodeURIComponent(url)}`,
  loaderVersions: (id: string, target?: { minecraft: string; loader: PackLoader }) => get<string[]>(`${pk(id)}/loader-versions${target ? `?${new URLSearchParams(target)}` : ''}`),
  searchPack: (target: CatalogTarget, params: { q: string; author: string; type: PackEntryType; sort: PackSort; category: string; compatible: boolean; page: number; platforms: PackPlatform[] }) =>
    get<PackSearchResult>(`${pk(target.id)}/search?${new URLSearchParams({ ...catalogQuery(target), ...params, compatible: String(params.compatible), page: String(params.page), platforms: params.platforms.join(',') })}`),
  packProject: (id: string, platform: PackPlatform, project: string) => get<PackProjectDetails>(proj(id, platform, project)),
  packVersions: (target: CatalogTarget, platform: PackPlatform, project: string) => get<PackVersion[]>(`${proj(target.id, platform, project)}/versions?${new URLSearchParams(catalogQuery(target))}`),
  packChangelog: (id: string, platform: PackPlatform, project: string, version: string) => get<{ changelog: string | null }>(`${proj(id, platform, project)}/versions/${encodeURIComponent(version)}/changelog`),
  addPackEntry: (id: string, platform: PackPlatform, projectId: string, versionId?: string) => request<{ pack: Pack; added: string[] }>('POST', `${pk(id)}/entries`, { platform, projectId, versionId }),
  updatePackEntry: (id: string, entry: number, patch: { enabled?: boolean; pinned?: boolean; explicit?: boolean; side?: 'client' | 'server' | 'both'; versionId?: string }) => request<Pack>('PATCH', `${pk(id)}/entries/${entry}`, patch),
  removePackEntries: (id: string, ids: number[]) => request<Pack>('POST', `${pk(id)}/entries/remove`, { ids }),
  addLocalJar: (id: string, file: File) => file.size > 256 * 1024 * 1024 ? Promise.reject(new ApiError(413, 'FILE_TOO_LARGE')) : request<Pack>('PUT', `${pk(id)}/local?name=${encodeURIComponent(file.name)}`, file),
  uploadPackJar: (id: string, entry: number, file: File) => request<Pack>('PUT', `${pk(id)}/entries/${entry}/file`, file),
  packUpdates: (id: string) => get<PackUpdate[]>(`${pk(id)}/updates`),
  restorePack: (id: string, revision: number, current: number) => request<Pack>('POST', `${pk(id)}/history/restore`, { revision, current }),
  packHistory: (id: string) => get<PackRevision[]>(`${pk(id)}/history`),
  applyPackUpdates: (id: string, ids: number[]) => request<{ jobId: string }>('POST', `${pk(id)}/updates`, { ids }),
  retargetPreview: (id: string, input: { minecraft: string; loader: PackLoader }) => request<{ changes: PackRetargetChange[] }>('POST', `${pk(id)}/retarget`, { ...input, apply: false }),
  retargetPack: (id: string, input: { minecraft: string; loader: PackLoader; loaderVersion: string | null }) => request<{ jobId: string }>('POST', `${pk(id)}/retarget`, { ...input, apply: true }),
  bulkPackEntries: (id: string, ids: number[], patch: { enabled?: boolean; side?: 'client' | 'server' | 'both' }) => request<Pack>('POST', `${pk(id)}/entries/bulk`, { ids, patch }),
  job: (id: string) => get<JobInfo>(`/jobs/${encodeURIComponent(id)}`),
  exportPack: async (id: string, onProgress: (done: number, total: number) => void): Promise<Blob> => {
    const res = await fetch(`/api${pk(id)}/export`, { credentials: 'same-origin' })
    if (!res.ok) throw await failure(res)
    const total = Number(res.headers.get('Content-Length')) || 0
    const reader = res.body!.getReader()
    const chunks: Uint8Array[] = []
    let done = 0
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      chunks.push(next.value)
      done += next.value.length
      onProgress(done, total)
    }
    return new Blob(chunks as BlobPart[], { type: res.headers.get('Content-Type') ?? 'application/zip' })
  },
  packDiff: (id: string, packId: string) => get<PackDiff>(`${at(id)}/pack/diff?pack=${encodeURIComponent(packId)}`),
  syncPack: (id: string, packId: string, importLocal: boolean) => request<{ jobId: string }>('POST', `${at(id)}/pack/sync`, { packId, importLocal }),
  importPack: (id: string) => request<{ jobId: string }>('POST', `${at(id)}/pack/import`),
  setPackAutoSync: (id: string, packId: string, enabled: boolean) => request<Server>('PUT', `${at(id)}/pack/auto-sync`, { packId, enabled }),
  unlinkPack: (id: string) => request<Server>('DELETE', `${at(id)}/pack`),

  consoleUrl: (id: string) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api${at(id)}/ws`,
}

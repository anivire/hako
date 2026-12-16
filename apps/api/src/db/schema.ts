import type { PackDependency, PackEntryType, PackLoader, PackPlatform, PackSide, ScheduleAction } from '@hako/shared'
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['admin', 'user'] }).notNull().default('user'),
  locale: text('locale', { enum: ['ru', 'en'] }).notNull().default('ru'),
  inviteId: integer('invite_id'),
  createdAt: text('created_at').notNull(),
}, (t) => [uniqueIndex('users_username_idx').on(t.username)])

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull(),
  userAgent: text('user_agent'),
  ip: text('ip'),
}, (t) => [index('sessions_user_idx').on(t.userId)])

export const invites = sqliteTable('invites', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull(),
  role: text('role', { enum: ['admin', 'user'] }).notNull().default('user'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  usedBy: integer('used_by').references(() => users.id, { onDelete: 'set null' }),
  usedAt: text('used_at'),
  note: text('note'),
  expiresAt: text('expires_at'),
  multiUse: integer('multi_use', { mode: 'boolean' }).notNull().default(false),
  uses: integer('uses').notNull().default(0),
  serverId: text('server_id').references(() => servers.id, { onDelete: 'cascade' }),
  permissions: text('permissions', { mode: 'json' }).$type<string[]>(),
  createdAt: text('created_at').notNull(),
}, (t) => [uniqueIndex('invites_code_idx').on(t.code), index('invites_server_idx').on(t.serverId)])

export const servers = sqliteTable('servers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  game: text('game').notNull(),
  memory: integer('memory').notNull(),
  cpu: real('cpu'),
  backupLimit: integer('backup_limit').notNull().default(5),
  icon: text('icon'),
  variables: text('variables', { mode: 'json' }).$type<Record<string, string>>().notNull().default({}),
  ports: text('ports', { mode: 'json' }).$type<Record<string, number>>().notNull().default({}),
  ownerId: integer('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  packId: text('pack_id').references(() => packs.id, { onDelete: 'set null' }),
  packRevision: integer('pack_revision'),
  packAutoSync: integer('pack_auto_sync', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
}, (t) => [index('servers_owner_idx').on(t.ownerId)])

export const serverMembers = sqliteTable('server_members', {
  serverId: text('server_id').notNull().references(() => servers.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  permissions: text('permissions', { mode: 'json' }).$type<string[]>().notNull().default([]),
  createdAt: text('created_at').notNull(),
}, (t) => [primaryKey({ columns: [t.serverId, t.userId] }), index('server_members_user_idx').on(t.userId)])

export const schedules = sqliteTable('schedules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  serverId: text('server_id').notNull().references(() => servers.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  cron: text('cron').notNull(),
  actions: text('actions', { mode: 'json' }).$type<ScheduleAction[]>().notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  lastRunAt: text('last_run_at'),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
}, (t) => [index('schedules_server_idx').on(t.serverId)])

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
})

export const packs = sqliteTable('packs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  icon: text('icon'),
  minecraft: text('minecraft').notNull(),
  loader: text('loader').$type<PackLoader>().notNull(),
  loaderVersion: text('loader_version'),
  revision: integer('revision').notNull().default(1),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const packRevisions = sqliteTable('pack_revisions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  packId: text('pack_id').notNull().references(() => packs.id, { onDelete: 'cascade' }),
  revision: integer('revision').notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  snapshot: text('snapshot', { mode: 'json' }).$type<PackSnapshot>().notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [index('pack_revisions_pack_idx').on(t.packId, t.revision)])

export interface PackSnapshot {
  target: string
  entries: { key: string; name: string; icon: string | null; version: string; enabled: boolean; side: PackSide }[]
}

export const packEntries = sqliteTable('pack_entries', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  packId: text('pack_id').notNull().references(() => packs.id, { onDelete: 'cascade' }),
  platform: text('platform').$type<PackPlatform | 'local'>().notNull(),
  projectId: text('project_id').notNull(),
  slug: text('slug').notNull(),
  versionId: text('version_id').notNull(),
  type: text('type').$type<PackEntryType>().notNull(),
  side: text('side').$type<PackSide>().notNull(),
  name: text('name').notNull(),
  version: text('version').notNull(),
  icon: text('icon'),
  url: text('url'),
  fileName: text('file_name').notNull(),
  size: integer('size').notNull(),
  sha1: text('sha1').notNull(),
  sha512: text('sha512'),
  downloadUrl: text('download_url'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
  explicit: integer('explicit', { mode: 'boolean' }).notNull(),
  gameVersions: text('game_versions', { mode: 'json' }).$type<string[]>().notNull(),
  loaders: text('loaders', { mode: 'json' }).$type<string[]>().notNull(),
  dependencies: text('dependencies', { mode: 'json' }).$type<PackDependency[]>().notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [uniqueIndex('pack_entries_project_idx').on(t.packId, t.platform, t.projectId)])

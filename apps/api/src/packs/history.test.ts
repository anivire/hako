import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hako-history-'))

const { diffSnapshots } = await import('./history')

const mod = (key: string, extra: Partial<{ version: string; enabled: boolean; side: 'client' | 'server' | 'both' }> = {}) => ({ key, name: key, icon: null, version: '1', enabled: true, side: 'both' as const, ...extra })

test('diffSnapshots lists added, removed and changed entries', () => {
  const before = { target: 'fabric 1.21.1', entries: [mod('a'), mod('b'), mod('c'), mod('d')] }
  const after = { target: 'fabric 1.21.4', entries: [mod('a', { version: '2' }), mod('b', { enabled: false }), mod('c', { side: 'client' }), mod('e')] }
  assert.deepEqual(diffSnapshots(before, after), [
    { kind: 'target', from: 'fabric 1.21.1', to: 'fabric 1.21.4' },
    { kind: 'version', name: 'a', icon: null, from: '1', to: '2' },
    { kind: 'disabled', name: 'b', icon: null },
    { kind: 'side', name: 'c', icon: null, from: 'both', to: 'client' },
    { kind: 'added', name: 'e', icon: null },
    { kind: 'removed', name: 'd', icon: null },
  ])
  assert.deepEqual(diffSnapshots(after, after), [])
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { mrpackInfo } from './mrpack'

test('reads the modpack name and icon from a .mrpack without unpacking it', async () => {
  const index = strToU8(JSON.stringify({ name: '  FOND XMAS ', versionId: '2.0.0', files: [] }))
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
  const deflated = zipSync({ 'overrides/config/a.toml': strToU8('a'.repeat(5000)), 'modrinth.index.json': index, 'overrides/icon.png': png })
  const stored = zipSync({ 'modrinth.index.json': [index, { level: 0 }] })
  const full = await mrpackInfo(new Blob([deflated]))
  assert.equal(full.name, 'FOND XMAS')
  assert.deepEqual(new Uint8Array(await full.icon!.arrayBuffer()), png)
  assert.deepEqual(await mrpackInfo(new Blob([stored])), { name: 'FOND XMAS', icon: null })
  assert.deepEqual(await mrpackInfo(new Blob([zipSync({ 'a.txt': strToU8('x') })])), { name: null, icon: null })
  assert.deepEqual(await mrpackInfo(new Blob([strToU8('not a zip')])), { name: null, icon: null })
})

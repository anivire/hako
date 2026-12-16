import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import * as tar from 'tar'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hako-files-'))
process.env.DATA_DIR = root

test('archives unpack next to themselves and stay inside the server folder', async () => {
  const { serverDir } = await import('../runtime/instances')
  const { extractArchive, searchFiles } = await import('./files')
  const dir = serverDir('f1')
  fs.mkdirSync(path.join(dir, 'up'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'up', 'pack.zip'), zipSync({ 'config/a.json5': strToU8('{a:1}'), 'config/deep/b.txt': strToU8('b'), '../evil.txt': strToU8('x') }))
  assert.deepEqual(await extractArchive('f1', 'up/pack.zip'), { files: 2 })
  assert.equal(fs.readFileSync(path.join(dir, 'up', 'config', 'a.json5'), 'utf8'), '{a:1}')
  assert.equal(fs.existsSync(path.join(dir, 'evil.txt')), false)
  assert.equal(fs.existsSync(path.join(root, 'servers', 'evil.txt')), false)

  fs.mkdirSync(path.join(root, 'src', 'mods'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src', 'mods', 'm.jar'), 'jar')
  await tar.c({ gzip: true, file: path.join(dir, 'mods.tar.gz'), cwd: path.join(root, 'src') }, ['mods'])
  assert.deepEqual(await extractArchive('f1', 'mods.tar.gz'), { files: 1 })
  assert.equal(fs.readFileSync(path.join(dir, 'mods', 'm.jar'), 'utf8'), 'jar')

  await assert.rejects(extractArchive('f1', 'up/config/a.json5'), /ARCHIVE_UNSUPPORTED/)
  assert.deepEqual((await searchFiles('f1', 'A.JSON')).map((m) => [m.path, m.dir]), [['up/config/a.json5', false]])
  assert.deepEqual((await searchFiles('f1', 'config')).map((m) => m.path), ['up/config'])
})

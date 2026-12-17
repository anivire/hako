import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { strToU8, zipSync } from 'fflate'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hako-crash-'))
process.env.DATA_DIR = root

test('tick query output becomes TPS and MSPT', async () => {
  const { getGame, loadGames } = await import('../games/registry')
  const { parseTick } = await import('../runtime/tick')
  loadGames()
  const spec = getGame('minecraft')!.tick!
  const out = '> The game is running normally\nTarget tick rate: 20.0 per second.\nAverage time per tick: 12.5ms (Target: 50.0ms)\nPercentiles: P50: 10ms'
  assert.deepEqual(parseTick(out, spec)?.value, { tps: 20, mspt: 12.5 })
  assert.deepEqual(parseTick(out.replace('12.5ms', '100,0ms'), spec)?.value, { tps: 10, mspt: 100 })
  assert.equal(parseTick('Unknown or incomplete command', spec), null)
})

test('crash suspects come from mod ids and stack frames', async () => {
  const { getGame, loadGames } = await import('../games/registry')
  const { serverDir } = await import('../runtime/instances')
  const { findSuspects } = await import('./crash')
  loadGames()
  const spec = getGame('minecraft')!.crash!
  const mods = path.join(serverDir('c1'), 'mods')
  fs.mkdirSync(mods, { recursive: true })
  fs.writeFileSync(path.join(mods, 'create-0.5.jar'), zipSync({ 'META-INF/mods.toml': strToU8('modLoader="javafml"\n[[mods]]\nmodId="create"\n[[dependencies.create]]\nmodId="minecraft"\n') }))
  fs.writeFileSync(path.join(mods, 'sodium.jar'), zipSync({ 'fabric.mod.json': strToU8('{"schemaVersion":1,"id":"sodium"}') }))
  fs.writeFileSync(path.join(mods, 'lib.jar'), zipSync({ 'fabric.mod.json': strToU8('{"id":"lib"}') }))
  fs.writeFileSync(path.join(mods, 'off.jar.disabled'), zipSync({ 'fabric.mod.json': strToU8('{"id":"off"}') }))
  const server = { id: 'c1' } as Parameters<typeof findSuspects>[0]
  const report = [
    'Description: Ticking entity',
    '',
    'java.lang.NullPointerException: boom',
    '\tat com.foo.Bar.baz(Bar.java:1) ~[lib.jar:?]',
    '\tat net.minecraft.Server.tick(Server.java:2) ~[server.jar:?]',
    'Mixin [sodium.mixins.json:X] from mod sodium failed injection check',
    'Suspected Mods: Create (create), Version: 0.5',
    'Mod List: lib.jar off.jar create-0.5.jar',
  ].join('\n')
  const suspects = await findSuspects(server, spec, report)
  assert.deepEqual(suspects.map((s) => [s.id, s.path]), [
    ['create', 'mods/create-0.5.jar'],
    ['sodium', 'mods/sodium.jar'],
    [null, 'mods/lib.jar'],
  ])
  assert.equal(new RegExp(spec.cause!, 'm').exec(report)?.[1], 'java.lang.NullPointerException: boom')
})

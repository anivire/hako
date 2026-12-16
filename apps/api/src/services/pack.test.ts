import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hako-pack-'))

test('packwiz index lists files and the manifest pins its hash', async () => {
  const { packIndex, packManifest } = await import('./pack')
  const index = packIndex([{ path: 'mods/a b.jar', sha1: 'aa' }, { path: 'config/x "y".json', sha1: 'bb' }])
  assert.equal(index, 'hash-format = "sha1"\n\n[[files]]\nfile = "mods/a b.jar"\nhash = "aa"\n\n[[files]]\nfile = "config/x \\"y\\".json"\nhash = "bb"\n')
  const hash = createHash('sha1').update(index).digest('hex')
  const manifest = packManifest('My server', index, '1.21.4')
  assert.match(manifest, new RegExp(`\\[index\\]\nfile = "index.toml"\nhash-format = "sha1"\nhash = "${hash}"`))
  assert.match(manifest, /pack-format = "packwiz:1.1.0"/)
  assert.match(manifest, /\[versions\]\nminecraft = "1.21.4"/)
  assert.doesNotMatch(packManifest('x', index, null), /versions/)
  assert.equal(packIndex([{ path: 'options.txt', sha1: 'cc' }, { path: 'config/options.txt', sha1: 'dd' }]), 'hash-format = "sha1"\n\n[[files]]\nfile = "options.txt"\nhash = "cc"\npreserve = true\n\n[[files]]\nfile = "config/options.txt"\nhash = "dd"\n')
})

test('prism instance picks a loader for the game version and runs the pack before launch', async () => {
  const { pickLoaderVersion, instanceFiles } = await import('./pack')
  const forge = [
    { version: '52.0.1', requires: [{ uid: 'net.minecraft', equals: '1.21.5' }] },
    { version: '51.0.9', requires: [{ uid: 'net.minecraft', equals: '1.21.4' }] },
    { version: '51.0.3', recommended: true, requires: [{ uid: 'net.minecraft', equals: '1.21.4' }] },
  ]
  assert.equal(pickLoaderVersion(forge, '1.21.4'), '51.0.3')
  assert.equal(pickLoaderVersion(forge, '1.21.5'), '52.0.1')
  assert.equal(pickLoaderVersion(forge, '1.7.10'), null)
  assert.equal(pickLoaderVersion([{ version: '21.4.2-beta', type: 'beta' }, { version: '21.4.1', type: 'release' }], '1.21.4'), '21.4.1')
  assert.equal(pickLoaderVersion([{ version: '0.17.0', requires: [{ uid: 'net.fabricmc.intermediary' }] }, { version: '0.16.9', recommended: true }], '1.21.4'), '0.16.9')
  const files = instanceFiles('My "pack"\n', 'https://h.example/api/share/pack/t/pack.toml', '1.21.4', { uid: 'net.fabricmc.fabric-loader', intermediary: true }, '0.16.9')
  assert.equal(files['instance.cfg'], '[General]\nInstanceType=OneSix\nname=My \\"pack\\" \nOverrideCommands=true\nPreLaunchCommand=\\"$INST_JAVA\\" -jar packwiz-installer-bootstrap.jar https://h.example/api/share/pack/t/pack.toml\n')
  assert.match(instanceFiles('a\\b', 'u', '1', { uid: 'x', intermediary: false }, '1')['instance.cfg']!, /^name=a\\\\b$/m)
  assert.deepEqual(JSON.parse(files['mmc-pack.json']!).components.map((c: { uid: string; version: string }) => `${c.uid}@${c.version}`), ['net.minecraft@1.21.4', 'net.fabricmc.intermediary@1.21.4', 'net.fabricmc.fabric-loader@0.16.9'])
})

test('modpack files become metafiles and client-only parts stay in the client pack', async () => {
  const { parseMrpack, parseCurseforgeLoader } = await import('../addons/client-pack')
  const { safeRelative } = await import('../lib/zip')
  const { packIndex, metafile } = await import('./pack')
  const parsed = parseMrpack({
    dependencies: { minecraft: '1.21.1', 'fabric-loader': '0.16.5' },
    files: [
      { path: 'mods/sodium.jar', hashes: { sha1: 's1' }, env: { client: 'required', server: 'unsupported' }, downloads: ['https://cdn.modrinth.com/sodium.jar'] },
      { path: 'mods/lithium.jar', hashes: { sha1: 's2' }, downloads: ['https://cdn.modrinth.com/lithium.jar'] },
      { path: 'mods/servercore.jar', hashes: { sha1: 's3' }, env: { client: 'unsupported', server: 'required' }, downloads: ['https://cdn.modrinth.com/sc.jar'] },
      { path: '../../evil.jar', hashes: { sha1: 's4' }, downloads: ['https://x/evil.jar'] },
    ],
  })
  assert.deepEqual(parsed.files.map((f) => `${f.path}:${f.client}/${f.server}`), ['mods/sodium.jar:true/false', 'mods/lithium.jar:true/true', 'mods/servercore.jar:false/true'])
  assert.deepEqual([parsed.minecraft, parsed.loader, parsed.loaderVersion], ['1.21.1', 'fabric', '0.16.5'])
  assert.deepEqual(parseCurseforgeLoader('neoforge-21.1.77'), { loader: 'neoforge', loaderVersion: '21.1.77' })
  assert.equal(safeRelative('config/../../x'), null)
  assert.equal(safeRelative('C:/x'), null)
  assert.equal(safeRelative('config\\a.toml'), 'config/a.toml')
  const remote = parsed.files[0]!
  assert.equal(metafile(remote), 'name = "sodium.jar"\nfilename = "sodium.jar"\nside = "both"\n\n[download]\nurl = "https://cdn.modrinth.com/sodium.jar"\nhash-format = "sha1"\nhash = "s1"\n')
  assert.match(packIndex([remote, { path: 'config/a.toml', sha1: 'c1' }]), /file = "mods\/sodium.jar.pw.toml"\nhash = "[0-9a-f]{40}"\nmetafile = true\n\n\[\[files\]\]\nfile = "config\/a.toml"\nhash = "c1"/)
})

test('modpack archives with data descriptors and nested jars unpack by the central directory', async () => {
  const { Zip, ZipDeflate, ZipPassThrough, zipSync, strToU8 } = await import('fflate')
  const { extractZip } = await import('../addons/client-pack')
  const jar = zipSync({ 'META-INF/MANIFEST.MF': strToU8('Manifest-Version: 1.0\n'), 'a/B.class': strToU8('x'.repeat(3000)) })
  const chunks: Uint8Array[] = []
  const zip = new Zip((err, data) => {
    if (err) throw err
    chunks.push(data)
  })
  const add = (name: string, data: Uint8Array, stored = false) => {
    const entry = stored ? new ZipPassThrough(name) : new ZipDeflate(name)
    zip.add(entry)
    entry.push(data, true)
  }
  add('modrinth.index.json', strToU8('{"name":"x"}'))
  add('overrides/mods/inner.jar', jar)
  add('overrides/mods/stored.jar', jar, true)
  add('overrides/config/empty.txt', new Uint8Array(0))
  add('../escape.txt', strToU8('no'))
  zip.end()
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hako-zip-'))
  fs.writeFileSync(path.join(root, 'pack.zip'), Buffer.concat(chunks))
  const meta = await extractZip(path.join(root, 'pack.zip'), path.join(root, 'out'))
  assert.deepEqual(meta, { 'modrinth.index.json': '{"name":"x"}' })
  assert.deepEqual(fs.readFileSync(path.join(root, 'out/overrides/mods/inner.jar')), Buffer.from(jar))
  assert.deepEqual(fs.readFileSync(path.join(root, 'out/overrides/mods/stored.jar')), Buffer.from(jar))
  assert.equal(fs.readFileSync(path.join(root, 'out/overrides/config/empty.txt'), 'utf8'), '')
  assert.equal(fs.existsSync(path.join(root, 'escape.txt')), false)
})

test('server icon becomes the prism instance icon', async () => {
  const { iconFile, instanceFiles } = await import('./pack')
  const png = await iconFile(`data:image/png;base64,${Buffer.from([1, 2, 3]).toString('base64')}`)
  assert.deepEqual(png, { ext: 'png', data: Buffer.from([1, 2, 3]) })
  assert.equal(await iconFile('data:image/svg+xml;base64,AAAA'), null)
  assert.equal(await iconFile(null), null)
  const cfg = instanceFiles('x', 'https://h/pack.toml', '1.21.1', { uid: 'net.neoforged', intermediary: false }, '21.1.1', 'hako-abc')['instance.cfg']!
  assert.match(cfg, /^name=x\niconKey=hako-abc\nOverrideCommands=true$/m)
})

test('pack stats count files by kind', async () => {
  const { packStats } = await import('../addons/manager')
  const f = (p: string, size?: number) => ({ path: p, sha1: 'x', size })
  const stats = packStats([f('mods/a.jar', 10), f('mods/b.jar', 5), f('mods/readme.txt'), f('resourcepacks/x.zip', 3), f('shaderpacks/s.zip'), f('config/a.toml'), f('options.txt'), f('servers.dat'), f('kubejs/x.js')])
  assert.deepEqual(stats, { mods: 2, resourcepacks: 1, shaderpacks: 1, configs: 3, other: 2, size: 18 })
})

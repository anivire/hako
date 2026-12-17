import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import net from 'node:net'
import { test } from 'node:test'
import { WAKE_SCRIPTS } from './sleep'

const varint = (n: number) => {
  const out: number[] = []
  do {
    let b = n & 0x7f
    n >>>= 7
    if (n) b |= 0x80
    out.push(b)
  } while (n)
  return Buffer.from(out)
}
const packet = (id: number, data: Buffer) => {
  const body = Buffer.concat([varint(id), data])
  return Buffer.concat([varint(body.length), body])
}
const handshake = (next: number) => {
  const host = Buffer.from('localhost')
  return packet(0, Buffer.concat([varint(767), varint(host.length), host, Buffer.from([0x63, 0xdd]), varint(next)]))
}

function talk(port: number, data: Buffer, until: (all: Buffer) => boolean): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let all = Buffer.alloc(0)
    const socket = net.connect(port, '127.0.0.1', () => socket.write(data))
    socket.on('data', (chunk: Buffer) => {
      all = Buffer.concat([all, chunk])
      if (until(all)) socket.destroy()
    })
    socket.on('close', () => resolve(all))
    socket.on('error', reject)
  })
}

test('the minecraft waker answers pings and exits on a login', async () => {
  const port = 30000 + Math.floor(Math.random() * 20000)
  const child = spawn(process.execPath, ['-e', WAKE_SCRIPTS.minecraft], { env: { ...process.env, PORT: String(port), MOTD: '§7Sleeping', KICK: 'Waking up' } })
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
  try {
    for (let i = 0; i < 50; i++) {
      if (await new Promise((r) => net.connect(port, '127.0.0.1').on('connect', function (this: net.Socket) { this.destroy(); r(true) }).on('error', () => r(false)))) break
      await new Promise((r) => setTimeout(r, 100))
    }
    const status = await talk(port, Buffer.concat([handshake(1), packet(0, Buffer.alloc(0)), packet(1, Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]))]), (all) => all.includes(Buffer.from([9, 1, 1, 2, 3, 4, 5, 6, 7, 8])))
    const text = status.toString('utf8')
    assert.match(text, /"protocol":767/)
    assert.match(text, /§7Sleeping/)
    assert.ok(status.includes(Buffer.from([9, 1, 1, 2, 3, 4, 5, 6, 7, 8])))
    const login = await talk(port, handshake(2), () => false)
    assert.match(login.toString('utf8'), /Waking up/)
    assert.equal(await exited, 0)
  } finally {
    child.kill()
  }
})

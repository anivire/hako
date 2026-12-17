export const SLEEP_IMAGE = 'node:22-alpine'
export const SLEEP_PORT = 25565

const minecraft = `
const net = require('net')
const env = process.env
const varint = (n) => { const out = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b) } while (n); return Buffer.from(out) }
const read = (buf, at) => { let n = 0, shift = 0; for (;;) { if (at >= buf.length || shift > 28) return null; const b = buf[at++]; n |= (b & 0x7f) << shift; shift += 7; if (!(b & 0x80)) return [n >>> 0, at] } }
const str = (s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([varint(b.length), b]) }
const packet = (id, data) => { const body = Buffer.concat([varint(id), data]); return Buffer.concat([varint(body.length), body]) }
net.createServer((socket) => {
  let buf = Buffer.alloc(0), state = 0, protocol = 0
  socket.setTimeout(10000, () => socket.destroy())
  socket.on('error', () => {})
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    if (buf.length > 4096) return socket.destroy()
    for (;;) {
      const head = read(buf, 0)
      if (!head) return
      const [length, start] = head
      if (length < 1 || length > 2048) return socket.destroy()
      if (buf.length < start + length) return
      const body = buf.subarray(start, start + length)
      buf = buf.subarray(start + length)
      const id = read(body, 0)
      if (!id) return socket.destroy()
      if (state === 0) {
        const version = id[0] === 0 && read(body, id[1])
        const host = version && read(body, version[1])
        const next = host && read(body, host[1] + host[0] + 2)
        if (!next) return socket.destroy()
        protocol = version[0]
        state = next[0]
        if (state !== 1) {
          socket.end(packet(0, str(JSON.stringify({ text: env.KICK || '' }))))
          setTimeout(() => process.exit(0), 300)
          return
        }
      } else if (id[0] === 0) {
        socket.write(packet(0, str(JSON.stringify({ version: { name: 'sleeping', protocol }, players: { max: 0, online: 0 }, description: { text: env.MOTD || '' } }))))
      } else if (id[0] === 1) {
        return socket.end(packet(1, body.subarray(id[1])))
      }
    }
  })
}).listen(Number(env.PORT) || ${SLEEP_PORT})
`

export const WAKE_SCRIPTS: Record<'minecraft', string> = { minecraft }

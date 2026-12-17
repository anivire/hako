import type { Duplex } from 'node:stream'
import type { GameTemplate, TickStats } from '@hako/shared'

const INTERVAL = 5000
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|§./g

export function parseTick(text: string, spec: NonNullable<GameTemplate['tick']>): { value: TickStats; end: number } | null {
  const mspt = new RegExp(spec.mspt).exec(text)
  if (!mspt) return null
  const number = (raw?: string) => Number((raw ?? '').replace(',', '.'))
  const ms = number(mspt[1])
  if (!Number.isFinite(ms)) return null
  const rate = spec.rate ? number(new RegExp(spec.rate).exec(text.slice(0, mspt.index + mspt[0].length))?.[1]) : NaN
  return { value: { mspt: ms, tps: rate > 0 ? Math.min(rate, ms > 0 ? 1000 / ms : rate) : null }, end: mspt.index + mspt[0].length }
}

export class TickProbe {
  private value: TickStats | null = null
  private at = 0
  private stream: Duplex | null = null
  private opening = false
  private closed = false
  private failures = 0
  private buffer = ''
  private timer: ReturnType<typeof setInterval>

  constructor(
    private spec: NonNullable<GameTemplate['tick']>,
    private open: (onData: (text: string) => void) => Promise<Duplex>,
  ) {
    this.timer = setInterval(() => void this.poll(), INTERVAL)
    void this.poll()
  }

  get latest(): TickStats | null {
    return Date.now() - this.at < INTERVAL * 3 ? this.value : null
  }

  close() {
    this.closed = true
    clearInterval(this.timer)
    this.stream?.destroy()
    this.stream = null
  }

  private read = (text: string) => {
    this.buffer = (this.buffer + text.replace(ANSI, '')).slice(-8192)
    const found = parseTick(this.buffer, this.spec)
    if (!found) return
    this.value = found.value
    this.at = Date.now()
    this.failures = 0
    this.buffer = this.buffer.slice(found.end)
  }

  private async poll() {
    if (!this.stream) {
      if (this.opening || this.failures >= 3) return
      this.opening = true
      try {
        const opened = Date.now()
        const stream = await this.open(this.read)
        if (this.closed) return void stream.destroy()
        stream.on('close', () => {
          if (this.stream === stream) this.stream = null
          if (this.at < opened) this.failures += 1
        })
        stream.on('error', () => {})
        this.stream = stream
      } catch {
        this.failures += 1
        return
      } finally {
        this.opening = false
      }
    }
    this.stream.write(`${this.spec.command}\n`)
  }
}

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HTTPException } from 'hono/http-exception'
import { jobOf, startJob } from './jobs'
import { curseforgeFingerprint } from './murmur2'

test('jobs report progress, keep the result and hide other users jobs', async () => {
  let finish: (value: string) => void = () => {}
  const { jobId } = startJob(1, (progress) => {
    progress(2, 5, 'download')
    return new Promise<string>((resolve) => (finish = resolve))
  })
  assert.deepEqual(jobOf(jobId, 1), { id: jobId, state: 'running', done: 2, total: 5, step: 'download', result: null, error: null })
  assert.throws(() => jobOf(jobId, 2), /JOB_NOT_FOUND/)
  finish('ok')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(jobOf(jobId, 1).result, 'ok')
  const failed = startJob(1, async () => {
    throw new HTTPException(400, { message: 'PACK_SYNC_RUNNING' })
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual([jobOf(failed.jobId, 1).state, jobOf(failed.jobId, 1).error], ['failed', 'PACK_SYNC_RUNNING'])
})

test('curseforge fingerprints ignore whitespace and match murmur2 with seed 1', () => {
  const bytes = (text: string) => new TextEncoder().encode(text)
  assert.equal(curseforgeFingerprint(bytes('a b\tc\r\nd')), curseforgeFingerprint(bytes('abcd')))
  assert.notEqual(curseforgeFingerprint(bytes('abcd')), curseforgeFingerprint(bytes('abce')))
  assert.equal(curseforgeFingerprint(new Uint8Array(0)), 1540447798)
})

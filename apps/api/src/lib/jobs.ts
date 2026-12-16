import { randomBytes } from 'node:crypto'
import type { JobInfo } from '@hako/shared'
import { HTTPException } from 'hono/http-exception'
import { notFound } from './http'

export type Progress = (done: number, total: number, step?: string) => void

interface Job extends JobInfo {
  userId: number
  at: number
}

const jobs = new Map<string, Job>()
const KEEP = 60 * 60_000

export function startJob<T>(userId: number, run: (progress: Progress) => Promise<T>): { jobId: string } {
  for (const [id, job] of jobs) if (job.state !== 'running' && Date.now() - job.at > KEEP) jobs.delete(id)
  const id = randomBytes(8).toString('hex')
  const job: Job = { id, userId, at: Date.now(), state: 'running', done: 0, total: 0, step: null, result: null, error: null }
  jobs.set(id, job)
  const progress: Progress = (done, total, step) => Object.assign(job, { done, total, step: step ?? job.step })
  run(progress).then(
    (result) => Object.assign(job, { state: 'done', result, at: Date.now() }),
    (e) => {
      if (!(e instanceof HTTPException)) console.error(`[hako] job ${id} failed`, e)
      Object.assign(job, { state: 'failed', error: e instanceof HTTPException ? e.message : 'JOB_FAILED', at: Date.now() })
    },
  )
  return { jobId: id }
}

export function jobOf(id: string, userId: number): JobInfo {
  const job = jobs.get(id)
  if (!job || job.userId !== userId) notFound('JOB_NOT_FOUND')
  const { userId: _user, at: _at, ...info } = job
  return info
}

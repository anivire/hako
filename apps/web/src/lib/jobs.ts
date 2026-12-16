import type { JobInfo } from '@hako/shared'
import { ApiError, api } from './api'

export async function runJob<T>(start: Promise<{ jobId: string }>, onProgress: (job: JobInfo) => void): Promise<T> {
  const { jobId } = await start
  let misses = 0
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 700))
    let job: JobInfo
    try {
      job = await api.job(jobId)
      misses = 0
    } catch (e) {
      const transient = !(e instanceof ApiError) || e.status >= 500
      if (!transient || ++misses > 40) throw e
      continue
    }
    onProgress(job)
    if (job.state === 'done') return job.result as T
    if (job.state === 'failed') throw new ApiError(400, job.error ?? 'JOB_FAILED')
  }
}

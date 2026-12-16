import type { JobInfo } from '@hako/shared'
import { ApiError, api } from './api'

export async function runJob<T>(start: Promise<{ jobId: string }>, onProgress: (job: JobInfo) => void): Promise<T> {
  const { jobId } = await start
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 700))
    const job = await api.job(jobId)
    onProgress(job)
    if (job.state === 'done') return job.result as T
    if (job.state === 'failed') throw new ApiError(400, job.error ?? 'JOB_FAILED')
  }
}

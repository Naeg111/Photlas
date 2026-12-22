import { describe, it, expect } from 'vitest'
import { ApiError } from './apiClient'
import { runPostingBatch } from './runPostingBatch'

/** Spec#162 3.5・3.6: 解析と送信で、断られた理由によって残りを止める決まり */
describe('runPostingBatch', () => {
  const limitError = new ApiError('failed', 429, 60, { code: 'POST_QUOTA_EXCEEDED' })

  async function run(failures: Record<number, unknown>, controller = new AbortController(), abortAt?: number) {
    const started: number[] = []
    const failed: [number, string][] = []
    const errors = await runPostingBatch({
      items: [0, 1, 2, 3],
      limit: 1,
      signal: controller.signal,
      run: async (item) => {
        started.push(item)
        if (item === abortAt) controller.abort()
        if (item in failures) throw failures[item]
      },
      onError: (item, kind) => failed.push([item, kind]),
    })
    return { started, failed, errors }
  }

  it('その写真だけの失敗なら、残りの写真も続ける', async () => {
    const { started, failed } = await run({ 0: new TypeError('Failed to fetch') })
    expect(started).toEqual([0, 1, 2, 3])
    expect(failed).toEqual([[0, 'other']])
  })

  it('ほかの写真も断られる理由なら、残りを始めない', async () => {
    const { started, failed, errors } = await run({ 1: limitError })
    expect(started).toEqual([0, 1])
    expect(failed).toEqual([[1, 'daily_limit']])
    expect(errors.get('daily_limit')).toBe(limitError)
  })

  it('止める合図が出たら、残りを始めない', async () => {
    const { started, failed } = await run({}, new AbortController(), 1)
    expect(started).toEqual([0, 1])
    expect(failed).toEqual([])
  })
})

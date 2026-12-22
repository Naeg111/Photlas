import { describe, it, expect } from 'vitest'
import { runWithConcurrency } from './runWithConcurrency'

/** 外から終わらせられる仕事を作る */
function createManualTasks(count: number) {
  const started: number[] = []
  const finish: (() => void)[] = []
  const run = (item: number) => {
    started.push(item)
    return new Promise<void>((resolve) => {
      finish[item] = resolve
    })
  }
  return { items: Array.from({ length: count }, (_, i) => i), started, finish, run }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('runWithConcurrency (Spec#162)', () => {
  it('決めた数までしか同時に動かさず、1つ終わるごとに次を始める', async () => {
    const { items, started, finish, run } = createManualTasks(5)

    const done = runWithConcurrency(items, 2, run)
    expect(started).toEqual([0, 1])

    finish[1]()
    await flush()
    expect(started).toEqual([0, 1, 2])

    finish[0]()
    finish[2]()
    await flush()
    expect(started).toEqual([0, 1, 2, 3, 4])

    finish[3]()
    finish[4]()
    await done
  })

  it('止める条件を満たしたら新しく始めず、動いている仕事は最後まで待つ', async () => {
    const { items, started, finish, run } = createManualTasks(4)
    let isStopped = false
    let isDone = false

    const done = runWithConcurrency(items, 2, run, () => isStopped).then(() => {
      isDone = true
    })
    isStopped = true
    finish[0]()
    await flush()
    expect(started).toEqual([0, 1])
    expect(isDone).toBe(false)

    finish[1]()
    await done
    expect(started).toEqual([0, 1])
  })

  it('仕事が思わぬエラーを投げたら、新しく始めず、動いている仕事が終わるのを待ってから、そのエラーを投げる', async () => {
    const { items, started, finish, run } = createManualTasks(4)
    let isSettled = false

    const done = runWithConcurrency(items, 2, (item) =>
      item === 1 ? Promise.reject(new Error('unexpected')) : run(item)
    )
    done.catch(() => {}).finally(() => {
      isSettled = true
    })
    await flush()
    expect(isSettled).toBe(false)

    finish[0]()
    await expect(done).rejects.toThrow('unexpected')
    expect(started).toEqual([0])
  })

  it('仕事がなければ、すぐに終わる', async () => {
    await expect(runWithConcurrency([], 2, async () => {})).resolves.toBeUndefined()
  })
})

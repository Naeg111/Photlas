import * as Sentry from '@sentry/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchLoginSaveFailure } from './loginSaveFailure'
import { PhotlasAuth } from './photlasAuth'

vi.mock('./photlasAuth', () => ({ PhotlasAuth: { addListener: vi.fn() } }))

/** Spec#163: ログインを端末に保存できなかったときの記録のテスト。送る中身を確かめるため、本物の Sentry を使う */
describe('watchLoginSaveFailure', () => {
  const handleEvent = vi.fn<(event: Sentry.ErrorEvent) => null>(() => null)

  /** ネイティブ側から「保存できなかった」と知らせる */
  const notifySaveFailed = async () => {
    const [eventName, listener] = vi.mocked(PhotlasAuth.addListener).mock.calls[0]
    expect(eventName).toBe('saveFailed')
    listener()
    await Sentry.flush()
  }

  beforeEach(() => {
    vi.mocked(PhotlasAuth.addListener).mockReset()
    handleEvent.mockClear()
    // beforeSend が null を返すので、外へは送らない
    Sentry.init({ dsn: 'https://key@sentry.example/1', beforeSend: handleEvent })
  })

  afterEach(async () => {
    await Sentry.close()
  })

  it('Spec#163 - 保存できなかったと知らされたら、Sentry に記録する', async () => {
    await watchLoginSaveFailure()
    expect(handleEvent).not.toHaveBeenCalled()

    await notifySaveFailed()

    expect(handleEvent).toHaveBeenCalledTimes(1)
    expect(handleEvent.mock.calls[0][0]).toMatchObject({
      message: 'アプリのログインを、端末に保存できなかった', level: 'warning',
    })
  })

  it('Spec#163 - 直前の操作の記録と、開いていたページの URL は送らない', async () => {
    Sentry.addBreadcrumb({ message: 'taro@example.com' })
    await watchLoginSaveFailure()

    await notifySaveFailed()

    const [event] = handleEvent.mock.calls[0]
    expect(event.breadcrumbs).toBeUndefined()
    expect(event.request).toBeUndefined()
    expect(JSON.stringify(event)).not.toContain('taro@example.com')
  })
})

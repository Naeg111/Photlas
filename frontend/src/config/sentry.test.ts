import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as SentryCapacitor from '@sentry/capacitor'
import * as Sentry from '@sentry/react'
import { version } from '../../package.json'
import { getAppPlatform, isNativeApp } from '../utils/nativeApp'

vi.mock('@sentry/react', () => ({ init: vi.fn() }))
vi.mock('@sentry/capacitor', () => ({ init: vi.fn() }))
vi.mock('../utils/nativeApp', () => ({ isNativeApp: vi.fn(), getAppPlatform: vi.fn() }))

/** エラーの記録（Sentry）を始める処理のテスト */
describe('initSentry', () => {
  const init = async (dsn: string) => {
    vi.resetModules()
    vi.stubEnv('VITE_SENTRY_DSN', dsn)
    await (await import('./sentry')).initSentry()
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('送り先が設定されていなければ、何もしない', async () => {
    vi.mocked(isNativeApp).mockReturnValue(true)

    await init('')

    expect(Sentry.init).not.toHaveBeenCalled()
    expect(SentryCapacitor.init).not.toHaveBeenCalled()
  })

  it('Web では、ブラウザ用の SDK だけを使う', async () => {
    vi.mocked(isNativeApp).mockReturnValue(false)

    await init('https://key@sentry.example/1')

    expect(Sentry.init).toHaveBeenCalledWith(expect.objectContaining({ environment: 'test' }))
    expect(SentryCapacitor.init).not.toHaveBeenCalled()
  })

  it('Spec#163 - アプリでは、ネイティブの故障も取れる SDK を使い、Web と区別できる名前とバージョンを付ける', async () => {
    vi.mocked(isNativeApp).mockReturnValue(true)
    vi.mocked(getAppPlatform).mockReturnValue('ios')

    await init('https://key@sentry.example/1')

    const [options, siblingInit] = vi.mocked(SentryCapacitor.init).mock.calls[0]
    expect(options).toMatchObject({ environment: 'test-ios', release: `photlas@${version}` })
    expect(siblingInit).toBe(Sentry.init)
  })

  it.each([false, true])('Spec#164 - 位置の記録まわりの操作は、エラーの記録に残さない（アプリ: %s）', async (isApp) => {
    vi.mocked(isNativeApp).mockReturnValue(isApp)
    vi.mocked(getAppPlatform).mockReturnValue('ios')
    await init('https://key@sentry.example/1')
    const { beforeBreadcrumb } = vi.mocked(isApp ? SentryCapacitor.init : Sentry.init).mock.calls[0][0]!
    document.body.innerHTML = '<div data-recording><button><svg></svg></button></div><button id="post"></button>'

    const click = { category: 'ui.click' }
    const recordingClick = beforeBreadcrumb!(click, { event: { target: document.querySelector('svg') } })
    const otherClick = beforeBreadcrumb!(click, { event: { target: document.querySelector('#post') } })

    expect(recordingClick).toBeNull()
    expect(otherClick).toEqual(click)
    // クリック以外（通信など）には、押したものの情報がない
    expect(beforeBreadcrumb!({ category: 'fetch' }, undefined)).toEqual({ category: 'fetch' })
  })

  it('Spec#164 - 画面の録画・スクリーンショット・画面構成の添付を使わない', async () => {
    vi.mocked(isNativeApp).mockReturnValue(true)
    await init('https://key@sentry.example/1')

    const [options] = vi.mocked(SentryCapacitor.init).mock.calls[0]

    for (const name of ['integrations', 'replaysSessionSampleRate', 'replaysOnErrorSampleRate', 'attachScreenshot', 'attachViewHierarchy']) {
      expect(options).not.toHaveProperty(name)
    }
  })
})

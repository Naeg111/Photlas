import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { buildNativeAuth } from '../test/nativeAuth'
import { createAppAuthStorage, type RenewalResult, type RestoredLogin } from './appAuthStorage'
import { AUTH_CHANGED_EVENT, type AuthStorage, type RenewableSession } from './authStorage'

/**
 * Spec#163: アプリ用のログイン情報の保存先のテスト
 */
const HOUR_MS = 60 * 60 * 1000
const NOW = new Date('2026-12-23T00:00:00Z')

/** 有効期間が1時間の通行証を作る（name で見分ける） */
function buildToken(name: string): string {
  return `${name}.${btoa(JSON.stringify({ iat: 1000, exp: 4600 }))}.signature`
}

function sessionOf(storage: AuthStorage): RenewableSession {
  const session = storage.getRenewableSession()
  if (!session) throw new Error('ログインしていない')
  return session
}

describe('createAppAuthStorage', () => {
  const requestRenewal = vi.fn<() => Promise<RenewalResult>>()
  const requestRestore = vi.fn<() => Promise<RestoredLogin | null>>()
  const requestSaveUser = vi.fn<(userJson: string) => Promise<void>>()
  const requestLogout = vi.fn<() => Promise<void>>()
  const handleAuthChanged = vi.fn()
  let storage: AuthStorage

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'], now: NOW })
    requestRenewal.mockReset()
    requestRestore.mockReset()
    requestSaveUser.mockReset().mockResolvedValue()
    requestLogout.mockReset().mockResolvedValue()
    handleAuthChanged.mockReset()
    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)
    storage = createAppAuthStorage(buildNativeAuth({
      renew: requestRenewal,
      restore: requestRestore,
      saveUser: requestSaveUser,
      logout: requestLogout,
    }))
  })

  afterEach(() => {
    window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)
    vi.useRealTimers()
  })

  it('Spec#163 - ログインの情報をメモリに持ち、ブラウザの保存場所には書かない', () => {
    const localSetItem = vi.mocked(localStorage.setItem)
    const sessionSetItem = vi.mocked(sessionStorage.setItem)
    localSetItem.mockClear()
    sessionSetItem.mockClear()

    storage.save(buildToken('first'), '{"userId":1}', true)
    storage.saveUserJson('{"userId":1,"username":"new"}')

    expect(storage.getToken()).toBe(buildToken('first'))
    expect(storage.getUserJson()).toBe('{"userId":1,"username":"new"}')
    expect(localSetItem).not.toHaveBeenCalled()
    expect(sessionSetItem).not.toHaveBeenCalled()
  })

  it('Spec#163 - 消すと、ログインしていない状態に戻る', () => {
    storage.save(buildToken('first'), '{"userId":1}', true)
    storage.clear()

    expect(storage.getToken()).toBeNull()
    expect(storage.getUserJson()).toBeNull()
    expect(storage.getRenewableSession()).toBeNull()
  })

  describe('ネイティブ側への引き継ぎ', () => {
    it('Spec#163 - ユーザー情報が変わるたびに、次の起動のためにネイティブ側にも保存する', () => {
      storage.save(buildToken('first'), '{"userId":1}', true)
      storage.saveUserJson('{"userId":1,"username":"new"}')

      expect(requestSaveUser.mock.calls).toEqual([['{"userId":1}'], ['{"userId":1,"username":"new"}']])
    })

    it('Spec#163 - ログアウトすると、ネイティブ側の更新用トークンも消すよう頼む', () => {
      storage.save(buildToken('first'), '{"userId":1}', true)
      storage.clear()

      expect(requestLogout).toHaveBeenCalledTimes(1)
      expect(requestLogout).toHaveBeenCalledWith({ isExpired: false })
    })

    it('Spec#164 - ログインが切れて消すときは、そのことをネイティブ側に伝える', () => {
      storage.save(buildToken('first'), '{"userId":1}', true)
      storage.clear({ isExpired: true })

      expect(requestLogout).toHaveBeenCalledWith({ isExpired: true })
    })

    it('Spec#163 - ログインし直しただけでは、新しいログインを消すよう頼まない', () => {
      storage.save(buildToken('first'), '{"userId":1}', true)
      storage.save(buildToken('second'), '{"userId":2}', true)

      expect(requestLogout).not.toHaveBeenCalled()
    })

    it('Spec#163 - ネイティブ側の処理に失敗しても、画面側のログイン・ログアウトは続ける', async () => {
      requestSaveUser.mockRejectedValue(new Error('bridge error'))
      requestLogout.mockRejectedValue(new Error('bridge error'))

      storage.save(buildToken('first'), '{"userId":1}', true)
      storage.clear()
      await Promise.resolve()

      expect(storage.getToken()).toBeNull()
    })
  })

  describe('起動したときの読み戻し', () => {
    it('Spec#163 - 前のログインの続きから始める', async () => {
      requestRestore.mockResolvedValue({ accessToken: buildToken('new'), userJson: '{"userId":1}', isRenewed: true })

      await storage.restore?.()

      expect(storage.getToken()).toBe(buildToken('new'))
      expect(storage.getUserJson()).toBe('{"userId":1}')
      expect(sessionOf(storage).isExpiringSoon()).toBe(false)
    })

    it('Spec#163 - 今は取り直せなかったときは、前の通行証で始め、次の通信の前に取り直す', async () => {
      requestRestore.mockResolvedValue({ accessToken: buildToken('old'), userJson: '{"userId":1}', isRenewed: false })

      await storage.restore?.()

      expect(storage.getToken()).toBe(buildToken('old'))
      expect(sessionOf(storage).isExpiringSoon()).toBe(true)
    })

    it.each([
      ['ログインしていなかった', () => Promise.resolve(null)],
      ['読み戻しの処理が例外を投げた', () => Promise.reject(new Error('bridge error'))],
    ])('Spec#163 - ログインしていない状態で始める（%s）', async (_name, respond) => {
      requestRestore.mockImplementation(respond)

      await expect(storage.restore?.()).resolves.toBeUndefined()

      expect(storage.getToken()).toBeNull()
    })

    it('Spec#163 - 読み戻す間に別の人がログインしたら、読み戻した内容を使わない', async () => {
      let resolveRestore: (login: RestoredLogin) => void = () => {}
      requestRestore.mockReturnValue(new Promise(resolve => { resolveRestore = resolve }))

      const restoring = storage.restore?.()
      storage.save(buildToken('other'), '{"userId":2}', true)
      resolveRestore({ accessToken: buildToken('old'), userJson: '{"userId":1}', isRenewed: true })
      await restoring

      expect(storage.getToken()).toBe(buildToken('other'))
    })
  })

  describe('期限が近いかどうかの判定', () => {
    it('Spec#163 - 受け取ってからの時間が有効期間の9割を過ぎたら、期限が近いとみなす', () => {
      storage.save(buildToken('first'), '{}', true)

      vi.advanceTimersByTime(HOUR_MS * 0.9 - 1)
      expect(sessionOf(storage).isExpiringSoon()).toBe(false)

      vi.advanceTimersByTime(1)
      expect(sessionOf(storage).isExpiringSoon()).toBe(true)
    })

    it('Spec#163 - 端末の時計が通行証の期限より進んでいても、受け取った直後は期限が近いとみなさない', () => {
      vi.setSystemTime(new Date('2100-01-01T00:00:00Z'))
      storage.save(buildToken('first'), '{}', true)

      expect(sessionOf(storage).isExpiringSoon()).toBe(false)
    })

    it('Spec#163 - 受け取ったあとに端末の時計が戻されても、経過した時間で判定する', () => {
      storage.save(buildToken('first'), '{}', true)
      vi.advanceTimersByTime(HOUR_MS)
      vi.setSystemTime(NOW)

      expect(sessionOf(storage).isExpiringSoon()).toBe(true)
    })

    it('Spec#163 - 有効期間を読めない通行証は、先回りで取り直さない', () => {
      storage.save('unreadable', '{}', true)
      vi.advanceTimersByTime(HOUR_MS * 100)

      expect(sessionOf(storage).isExpiringSoon()).toBe(false)
    })
  })

  describe('取り直し', () => {
    it('Spec#163 - 新しい通行証に替え、受け取った時刻も新しくする', async () => {
      requestRenewal.mockResolvedValue({ status: 'renewed', accessToken: buildToken('second') })
      storage.save(buildToken('first'), '{"userId":1}', true)
      vi.advanceTimersByTime(HOUR_MS)

      await expect(sessionOf(storage).renew()).resolves.toBe('renewed')

      expect(storage.getToken()).toBe(buildToken('second'))
      expect(storage.getUserJson()).toBe('{"userId":1}')
      expect(sessionOf(storage).isExpiringSoon()).toBe(false)
    })

    it('Spec#163 - 同時に何度頼まれても、取り直しは1回にまとめる', async () => {
      requestRenewal.mockResolvedValue({ status: 'renewed', accessToken: buildToken('second') })
      storage.save(buildToken('first'), '{}', true)
      const session = sessionOf(storage)

      const statuses = await Promise.all([session.renew(), session.renew(), session.renew()])

      expect(statuses).toEqual(['renewed', 'renewed', 'renewed'])
      expect(requestRenewal).toHaveBeenCalledTimes(1)
    })

    it('Spec#163 - 終わったあとに頼まれたら、もう一度取り直す', async () => {
      requestRenewal.mockResolvedValue({ status: 'renewed', accessToken: buildToken('second') })
      storage.save(buildToken('first'), '{}', true)

      await sessionOf(storage).renew()
      await sessionOf(storage).renew()

      expect(requestRenewal).toHaveBeenCalledTimes(2)
    })

    it('Spec#163 - 「無効」と言われたら、ログインの情報を消して知らせる', async () => {
      requestRenewal.mockResolvedValue({ status: 'invalid' })
      storage.save(buildToken('first'), '{}', true)

      await expect(sessionOf(storage).renew()).resolves.toBe('invalid')

      expect(storage.getToken()).toBeNull()
      expect(handleAuthChanged).toHaveBeenCalledTimes(1)
      // ネイティブ側は、無効と分かった時点で自分で消している
      expect(requestLogout).not.toHaveBeenCalled()
    })

    it.each([
      ['今は取り直せない', () => Promise.resolve<RenewalResult>({ status: 'unavailable' })],
      ['取り直しの処理が例外を投げた', () => Promise.reject(new Error('bridge error'))],
    ])('Spec#163 - 無効と言われていなければ、ログインを保つ（%s）', async (_name, respond) => {
      requestRenewal.mockImplementation(respond)
      storage.save(buildToken('first'), '{}', true)

      await expect(sessionOf(storage).renew()).resolves.toBe('unavailable')

      expect(storage.getToken()).toBe(buildToken('first'))
      expect(handleAuthChanged).not.toHaveBeenCalled()
    })

    it.each<[string, RenewalResult]>([
      ['新しい通行証が届いた', { status: 'renewed', accessToken: buildToken('late') }],
      ['無効と言われた', { status: 'invalid' }],
    ])('Spec#163 - 待つ間に別の人がログインしたら、前の人の結果を使わない（%s）', async (_name, result) => {
      let resolveRenewal: (result: RenewalResult) => void = () => {}
      requestRenewal.mockReturnValue(new Promise(resolve => { resolveRenewal = resolve }))
      storage.save(buildToken('first'), '{"userId":1}', true)
      const oldSession = sessionOf(storage)

      const renewal = oldSession.renew()
      storage.clear()
      storage.save(buildToken('other'), '{"userId":2}', true)
      resolveRenewal(result)

      await expect(renewal).resolves.toBe('invalid')
      expect(oldSession.getToken()).toBeNull()
      expect(storage.getToken()).toBe(buildToken('other'))
      expect(handleAuthChanged).not.toHaveBeenCalled()
    })
  })
})

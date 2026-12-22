import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { getAuthStorage, setAuthStorage, webAuthStorage, type AuthStorage } from './authStorage'

/**
 * Spec#163: ログインの情報の保存先（Web 用）と、その切り替えのテスト
 */
function createStorageStub() {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  }
}

describe('authStorage', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorageStub())
    vi.stubGlobal('sessionStorage', createStorageStub())
  })

  afterEach(() => {
    setAuthStorage(webAuthStorage)
    vi.unstubAllGlobals()
  })

  it('Spec#163 - 何も指定しなければ Web 用の保存先を使う', () => {
    expect(getAuthStorage()).toBe(webAuthStorage)
  })

  it('Spec#163 - 保存先を切り替えられる', () => {
    const other = { ...webAuthStorage } satisfies AuthStorage
    setAuthStorage(other)

    expect(getAuthStorage()).toBe(other)
  })

  describe('Web 用の保存先', () => {
    it('Spec#163 - ログインを保持するときは localStorage に保存する', () => {
      webAuthStorage.save('token-1', '{"userId":1}', true)

      expect(localStorage.getItem('auth_token')).toBe('token-1')
      expect(localStorage.getItem('auth_user')).toBe('{"userId":1}')
      expect(sessionStorage.getItem('auth_token')).toBeNull()
      expect(webAuthStorage.getToken()).toBe('token-1')
      expect(webAuthStorage.getUserJson()).toBe('{"userId":1}')
    })

    it('Spec#163 - ログインを保持しないときは sessionStorage に保存する', () => {
      webAuthStorage.save('token-2', '{"userId":2}', false)

      expect(sessionStorage.getItem('auth_token')).toBe('token-2')
      expect(localStorage.getItem('auth_token')).toBeNull()
      expect(webAuthStorage.getToken()).toBe('token-2')
      expect(webAuthStorage.getUserJson()).toBe('{"userId":2}')
    })

    it.each([true, false])(
      'Spec#163 - ユーザー情報は、通行証と同じ場所を書き換える（ログインの保持: %s）',
      (shouldPersist) => {
        webAuthStorage.save('token', '{"userId":1}', shouldPersist)
        webAuthStorage.saveUserJson('{"userId":1,"username":"new"}')

        const used = shouldPersist ? localStorage : sessionStorage
        const unused = shouldPersist ? sessionStorage : localStorage
        expect(used.getItem('auth_user')).toBe('{"userId":1,"username":"new"}')
        expect(unused.getItem('auth_user')).toBeNull()
      }
    )

    it('Spec#163 - 消すときは両方の場所から消す', () => {
      webAuthStorage.save('token-1', '{}', true)
      webAuthStorage.save('token-2', '{}', false)
      webAuthStorage.clear()

      expect(webAuthStorage.getToken()).toBeNull()
      expect(webAuthStorage.getUserJson()).toBeNull()
    })

    it('Spec#163 - Web は通行証を取り直さない', () => {
      webAuthStorage.save('token', '{}', true)

      expect(webAuthStorage.getRenewableSession()).toBeNull()
    })
  })
})

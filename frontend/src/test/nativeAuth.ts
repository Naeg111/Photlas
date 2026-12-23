import type { NativeAuth } from '../utils/appAuthStorage'

/** テスト用の、ネイティブ側のログインの処理。確かめたい処理だけを差し替える */
export function buildNativeAuth(overrides: Partial<NativeAuth> = {}): NativeAuth {
  return {
    renew: async () => ({ status: 'unavailable' }),
    restore: async () => null,
    saveUser: async () => {},
    logout: async () => {},
    ...overrides,
  }
}

import { setAuthStorage, webAuthStorage } from '../utils/authStorage'

/** テストで、ログイン中の通行証を決める（null ならログインしていない） */
export function setTestAuthToken(token: string | null): void {
  setAuthStorage({ ...webAuthStorage, getToken: () => token })
}

/** fetch のモックに渡された順に、付いていた Authorization ヘッダーを返す */
export function sentAuthorizations(calls: unknown[][]): Array<string | null> {
  return calls.map(([, init]) =>
    new Headers((init as RequestInit | undefined)?.headers).get('Authorization')
  )
}

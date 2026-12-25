import { API_V1_URL } from '../config/api'
import type { User } from '../contexts/AuthContext'
import { apiFetch } from './apiFetch'

/**
 * SNS ログインで受け取った通行証を使って、ログインした人の情報を取る。
 *
 * この時点ではまだログインした状態になっておらず、authFetch が使う通行証がないので、ヘッダーをここで付ける。
 */
export async function fetchLoginUser(accessToken: string): Promise<User> {
  const response = await apiFetch(`${API_V1_URL}/users/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) throw new Error(`failed to fetch user profile: ${response.status}`)

  const { userId, username, email, role, language } = await response.json()
  return { userId, username, email, role, language }
}

import { API_V1_URL } from '../config/api'
import { loginInApp } from '../native/appAuth'
import { fetchJson } from './fetchJson'
import { isNativeApp } from './nativeApp'

export interface LoginCredentials {
  email: string
  password: string
}

export interface LoginResponse {
  user: { id: number; email: string; username: string; role?: unknown; language?: string }
  token: string
}

/** Spec#163: メールアドレスでログインする。アプリでは、更新用トークンを受け取るネイティブ側に任せる */
export function requestLogin(credentials: LoginCredentials): Promise<LoginResponse> {
  if (isNativeApp()) return loginInApp(credentials)
  return fetchJson<LoginResponse>(`${API_V1_URL}/auth/login`, { method: 'POST', body: credentials })
}

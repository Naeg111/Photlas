/**
 * 認証コンテキスト
 * Spec#5: ログイン・ログアウト機能
 * Spec#36: ユーザー情報更新機能追加
 * Spec#118: ログイン成功時に登録壁の閲覧履歴をクリア
 */
import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, type ReactNode } from 'react'
import i18n, { applyAccountLanguage, loadLanguageResource } from '../i18n'
import { type SupportedLanguage } from '../i18n'
import { authFetch } from '../utils/authFetch'
import { AUTH_CHANGED_EVENT, getAuthStorage, type LogoutOptions } from '../utils/authStorage'
import { readJwtPayload } from '../utils/jwt'
import { clearViewedPhotoIds } from '../utils/registrationWall'

export interface User {
  userId: number
  username: string
  email: string
  role: number
  language?: string
}

interface AuthContextType {
  user: User | null
  isAuthenticated: boolean
  /** Spec#163: アプリを起動した直後で、ログインしているかをまだ確かめているか（Web では常に false） */
  isRestoring: boolean
  login: (user: User, token: string, remember: boolean) => void
  logout: (options?: LogoutOptions) => void
  getAuthToken: () => string | null
  updateUser: (updatedUser: Partial<User>) => void
  changeLanguage: (language: SupportedLanguage) => void
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

function isTokenExpired(token: string): boolean {
  const expiresAt = readJwtPayload(token)?.exp
  return expiresAt !== undefined && expiresAt * 1000 < Date.now()
}

interface AuthProviderProps {
  children: ReactNode
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null)
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false)
  const [isRestoring, setIsRestoring] = useState<boolean>(() => getAuthStorage().restore !== null)

  /**
   * ストレージから auth 情報を読み込み、有効ならコンテキスト state に反映する。
   * 初回マウントと、外部イベント（AUTH_CHANGED_EVENT）の両方から呼ばれる。
   */
  const loadAuthFromStorage = useCallback(() => {
    const storage = getAuthStorage()
    const token = storage.getToken()
    const savedUser = storage.getUserJson()

    if (!token || !savedUser) {
      // 保存されていない: 未ログイン状態
      setUser(null)
      setIsAuthenticated(false)
      return
    }

    // Spec#163: 取り直せる通行証（アプリ）は、期限が切れていてもログインを保つ
    if (!storage.getRenewableSession() && isTokenExpired(token)) {
      logout()
      return
    }

    try {
      const parsedUser = JSON.parse(savedUser)
      if (!parsedUser.userId) {
        // userIdがない古いデータの場合は再ログインを要求
        logout()
        return
      }
      setUser(parsedUser)
      setIsAuthenticated(true)
    } catch {
      logout()
    }
    // logout は useCallback で安定参照のため deps に含めなくて良いが、
    // lint 警告回避のため後段で定義する logout を closure で参照する形にする。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 初回マウント時にストレージを読む
  useEffect(() => {
    loadAuthFromStorage()
  }, [loadAuthFromStorage])

  // Spec#163: アプリでは、ネイティブ側に保存した前のログインを読み戻してから始める
  useEffect(() => {
    // restore は、失敗してもログインしていない状態で終わる（例外を投げない）
    getAuthStorage().restore?.().then(() => {
      loadAuthFromStorage()
      setIsRestoring(false)
    })
  }, [loadAuthFromStorage])

  // 外部からの auth 変更通知（OAuth callback 等）を購読してストレージを再読
  useEffect(() => {
    const handler = () => loadAuthFromStorage()
    window.addEventListener(AUTH_CHANGED_EVENT, handler)
    return () => window.removeEventListener(AUTH_CHANGED_EVENT, handler)
  }, [loadAuthFromStorage])

  const login = useCallback((userData: User, token: string, remember: boolean) => {
    getAuthStorage().save(token, JSON.stringify(userData), remember)

    // Spec#93: ログイン時にDBの言語設定をi18nとlocalStorageに反映
    void applyAccountLanguage(userData.language)

    // Spec#118: ログイン成功時に登録壁の閲覧履歴をクリア（ログイン後は壁が出ないため不要）
    clearViewedPhotoIds()

    setUser(userData)
    setIsAuthenticated(true)
  }, [])

  const logout = useCallback((options?: LogoutOptions) => {
    getAuthStorage().clear(options)
    setUser(null)
    setIsAuthenticated(false)
  }, [])

  const getAuthToken = useCallback((): string | null => {
    return getAuthStorage().getToken()
  }, [])

  /**
   * Spec#36: ユーザー情報を部分更新
   * ログイン中のユーザー情報を更新し、ストレージにも保存する
   */
  const updateUser = useCallback((updatedUser: Partial<User>) => {
    setUser(prev => {
      if (!prev) return prev
      const newUser = { ...prev, ...updatedUser }
      getAuthStorage().saveUserJson(JSON.stringify(newUser))
      return newUser
    })
  }, [])

  /**
   * Spec#93: 言語設定を変更する
   * i18n、localStorage、ログイン中はAPIも更新する
   */
  const changeLanguage = useCallback(async (language: SupportedLanguage) => {
    // Spec#130: 言語リソースは動的 import なので、changeLanguage 前にロードを完了させる
    await loadLanguageResource(language)
    await i18n.changeLanguage(language)
    localStorage.setItem('photlas-language', language)

    if (isAuthenticated && getAuthStorage().getToken()) {
      try {
        const { API_V1_URL } = await import('../config/api')
        await authFetch(`${API_V1_URL}/users/me/language`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ language }),
        })
        updateUser({ language })
      } catch {
        // API failure is non-critical; local change already applied
      }
    }
  }, [isAuthenticated, updateUser])

  const value = useMemo<AuthContextType>(() => ({
    user,
    isAuthenticated,
    isRestoring,
    login,
    logout,
    getAuthToken,
    updateUser,
    changeLanguage
  }), [user, isAuthenticated, isRestoring, login, logout, getAuthToken, updateUser, changeLanguage])

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
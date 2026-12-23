import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { initSentry } from './config/sentry'
import { AppStartupGate } from './components/AppStartupGate'
import { ErrorBoundary } from './components/ErrorBoundary'
import { initI18n } from './i18n'
import { nativeAuth } from './native/appAuth'
import { watchLoginSaveFailure } from './native/loginSaveFailure'
import { hideNativeSplashAfterPaint } from './native/nativeSplash'
import { createAppAuthStorage } from './utils/appAuthStorage'
import { setAuthStorage } from './utils/authStorage'
import { isNativeApp } from './utils/nativeApp'
import './index.css'
import App from './App.tsx'

// エラーの記録を始められなくても、画面は出す
initSentry()
  // Spec#163: 記録の準備ができてから受け取る。先に受け取ると、起動した直後の失敗を記録できない
  .then(() => isNativeApp() ? watchLoginSaveFailure() : undefined)
  .catch(() => {})

// Spec#163: アプリでは、更新用トークンをネイティブ側に持つ
if (isNativeApp()) setAuthStorage(createAppAuthStorage(nativeAuth))

// Spec#129: SW 登録は vite-plugin-pwa の injectRegister: 'auto' が
// ビルド時に index.html へ自動注入するため、ここでの手動登録は不要

// Spec#130: i18n を非同期初期化（初期言語の翻訳 JSON だけを動的 import）してから render
initI18n().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <BrowserRouter>
          <AppStartupGate>
            <App />
          </AppStartupGate>
        </BrowserRouter>
      </ErrorBoundary>
    </StrictMode>,
  )
}).finally(hideNativeSplashAfterPaint)

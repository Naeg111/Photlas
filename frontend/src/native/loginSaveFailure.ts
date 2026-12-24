import * as Sentry from '@sentry/react'
import { PhotlasAuth } from './photlasAuth'

/**
 * Spec#163: アプリのログインを端末に保存できなかったら、Sentry に記録する。
 * 次に開いたときにログインし直しになるので、「毎回ログアウトされる」という問い合わせの原因を調べられるようにする。
 */
export async function watchLoginSaveFailure(): Promise<void> {
  await PhotlasAuth.addListener('saveFailed', reportLoginSaveFailure)
}

function reportLoginSaveFailure(): void {
  Sentry.withScope((scope) => {
    // Sentry が自動で付ける、直前の操作の記録と開いていたページは、個人の情報が入ることがあるので送らない
    scope.addEventProcessor((event) => ({ ...event, breadcrumbs: undefined, request: undefined }))
    Sentry.captureMessage('アプリのログインを、端末に保存できなかった', 'warning')
  })
}

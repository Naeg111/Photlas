import { readErrorCode } from './apiErrorMessage'
import { notifyIfMaintenance } from './maintenance'

const SERVICE_UNAVAILABLE_STATUS = 503

/**
 * Spec#163: API への通信の共通の処理。使い方は `fetch` と同じで、アプリではメンテナンス中かどうかも確かめる。
 *
 * API への通信は、直接 `fetch` を呼ばずにこれを通す（ログインが要るなら `authFetch`、JSON なら `fetchJson`。
 * どちらも中でこれを通る）。S3 など、API 以外への通信は対象外。
 */
export async function apiFetch(...args: Parameters<typeof fetch>): Promise<Response> {
  const response = await fetch(...args)
  if (response.status === SERVICE_UNAVAILABLE_STATUS) {
    // 本文は呼び出し元も読むので、写しを読む
    notifyIfMaintenance(await readErrorCode(response.clone()))
  }
  return response
}

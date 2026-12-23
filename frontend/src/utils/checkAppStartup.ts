import { version } from '../../package.json'
import { API_V1_URL } from '../config/api'
import { getErrorCode } from './apiErrorMessage'
import { fetchJson } from './fetchJson'
import { isOlderVersion } from './isOlderVersion'
import { MAINTENANCE_CODE } from './maintenance'
import { getAppPlatform } from './nativeApp'

/** 確認を待つ上限。過ぎたら「取れなかった」とみなす */
const CHECK_TIMEOUT_MS = 10_000

interface VersionRequirements {
  iosMinVersion: string
  androidMinVersion: string
}

/**
 * - `ok`: 使ってよい
 * - `updateRequired`: 古い版なので、更新してもらう
 * - `maintenance`: メンテナンス中
 * - `failed`: 確かめられなかった
 */
export type AppStartupResult = 'ok' | 'updateRequired' | 'maintenance' | 'failed'

/** Spec#163: 自分のバージョンが、サーバーの決めた最低バージョンより古くないかを確かめる */
export async function checkAppStartup(): Promise<AppStartupResult> {
  try {
    const requirements = await fetchJson<VersionRequirements | null>(`${API_V1_URL}/app/version-requirements`, {
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    })
    const minimum = getAppPlatform() === 'ios' ? requirements?.iosMinVersion : requirements?.androidMinVersion
    return isOlderVersion(version, minimum) ? 'updateRequired' : 'ok'
  } catch (error) {
    return getErrorCode(error) === MAINTENANCE_CODE ? 'maintenance' : 'failed'
  }
}

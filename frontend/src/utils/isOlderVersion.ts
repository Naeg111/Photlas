const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/

function parseVersion(version: unknown): number[] | null {
  const match = typeof version === 'string' ? VERSION_PATTERN.exec(version) : null
  return match && match.slice(1).map(Number)
}

/**
 * Spec#163: 今のバージョンが、最低バージョンより古いか。
 * サーバーの設定ミスでアプリが使えなくならないよう、読めない形（1.2.3 の形でない）なら false を返す。
 */
export function isOlderVersion(current: string, minimum: unknown): boolean {
  const currentParts = parseVersion(current)
  const minimumParts = parseVersion(minimum)
  if (!currentParts || !minimumParts) return false

  const index = currentParts.findIndex((part, i) => part !== minimumParts[i])
  return index !== -1 && currentParts[index] < minimumParts[index]
}

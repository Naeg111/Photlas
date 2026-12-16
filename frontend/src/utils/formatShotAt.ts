/**
 * 撮影日時を表示言語の書式にする（例: ja「2026年1月15日 18:30」、en「January 15, 2026 at 18:30」）
 *
 * @param shotAt   撮影日時（`YYYY-MM-DDTHH:mm:ss`。カメラの時計の時刻）
 * @param language 表示言語
 */
export function formatShotAt(shotAt: string, language: string): string {
  return new Intl.DateTimeFormat(language, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(shotAt))
}

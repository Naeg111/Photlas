/** 秒を「時:分」にする（例: 5025 → `1:23`） */
export function formatElapsed(seconds: number): string {
  const totalMinutes = Math.floor(seconds / 60)
  return `${Math.floor(totalMinutes / 60)}:${String(totalMinutes % 60).padStart(2, '0')}`
}

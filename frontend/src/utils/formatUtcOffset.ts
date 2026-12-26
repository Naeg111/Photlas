/** 時差を「UTC+9」「UTC+5:45」の形にする */
export function formatUtcOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+'
  const total = Math.abs(minutes)
  const rest = total % 60
  return `UTC${sign}${Math.floor(total / 60)}${rest === 0 ? '' : `:${String(rest).padStart(2, '0')}`}`
}

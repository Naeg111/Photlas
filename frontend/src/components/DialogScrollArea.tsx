import type { ComponentProps } from 'react'

/**
 * ダイアログの中で、見出しと下のボタンを固定したまま、中身だけをスクロールさせる枠。
 * iOS Safari では、ダイアログ自体（position: fixed と transform を使っている）をスクロールさせると正しく動かないため、
 * この枠の中でスクロールさせる。
 */
export function DialogScrollArea({ children, ...props }: Readonly<ComponentProps<'div'>>) {
  return (
    <div
      className="flex-1 overflow-y-auto px-6 pb-6"
      style={{ WebkitOverflowScrolling: 'touch', overscrollBehaviorY: 'contain' }}
      {...props}
    >
      {children}
    </div>
  )
}

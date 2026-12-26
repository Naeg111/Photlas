import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBackHandler } from '../hooks/useBackHandler'
import { minimizeApp } from '../native/minimizeApp'

interface AppNoticeProps {
  title: string
  description?: string
  /** Android の「戻る」を効かせないか（更新のお願い・メンテナンス中）。それ以外では、アプリを裏に回す */
  shouldBlockBack?: boolean
  children?: ReactNode
}

/**
 * Spec#163: アプリ全体を覆うお知らせ（更新のお願い・メンテナンス中・通信できないとき）。
 *
 * #root の中に置くと、body の直下に出るダイアログの裏に隠れるため、body の直下に描画する
 * （RotateToPortraitOverlay と同じ）。
 */
export function AppNotice({ title, description, shouldBlockBack = false, children }: Readonly<AppNoticeProps>) {
  useBackHandler(shouldBlockBack ? null : minimizeApp)

  return createPortal(
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="app-notice-title"
      aria-describedby={description ? 'app-notice-description' : undefined}
      // 押しても後ろのダイアログを閉じないよう、isFrontLayerTarget が見分けるための目印
      data-app-notice
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center gap-4 bg-black px-8 text-center text-white"
      // ダイアログを開いているあいだ、body はクリックを受けない設定になるため、自身が受ける
      style={{ pointerEvents: 'auto' }}
    >
      <h1 id="app-notice-title" className="text-lg font-semibold">{title}</h1>
      {description && <p id="app-notice-description" className="text-sm text-gray-300">{description}</p>}
      {children}
    </div>,
    document.body,
  )
}

/**
 * Spec#163: アプリで開く URL の一覧が、画面側の判定（appLink.ts）と OS に渡す一覧でそろっているかを確かめるための例。
 * iOS と Android のテストで、同じものを使う。
 */
export const APP_LINK_EXAMPLE_PATHS: readonly string[] = [
  // アプリで開くもの
  '/app/auth/callback', '/photo-viewer/123', '/verify-email', '/reset-password', '/confirm-email-change',
  '/review-location',
  // ブラウザで開くもの
  '/', '/photo-viewer/', '/photo-viewer/abc', '/photo-viewer/1/edit', '/admin', '/terms',
]

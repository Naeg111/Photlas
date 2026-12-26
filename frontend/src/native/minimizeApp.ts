import { App as CapacitorApp } from '@capacitor/app'

/** Spec#163: Android で、アプリを終わらせずに裏に回し、ホーム画面に戻る。ほかのアプリの「戻る」と同じ動き */
export function minimizeApp(): void {
  CapacitorApp.minimizeApp().catch(() => {})
}

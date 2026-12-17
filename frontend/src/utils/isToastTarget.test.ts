import { afterEach, describe, expect, it } from 'vitest'
import { isToastTarget } from './isToastTarget'

describe('isToastTarget', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('Spec#161 - メッセージ（トースト）の中の要素なら true を返す', () => {
    document.body.innerHTML = '<ol data-sonner-toaster><li><span id="message">失敗しました</span></li></ol>'

    expect(isToastTarget(document.getElementById('message'))).toBe(true)
  })

  it('メッセージの外の要素なら false を返す', () => {
    document.body.innerHTML = '<ol data-sonner-toaster></ol><div id="overlay"></div>'

    expect(isToastTarget(document.getElementById('overlay'))).toBe(false)
  })

  it('要素でないもの（document・null）なら false を返す', () => {
    expect(isToastTarget(document)).toBe(false)
    expect(isToastTarget(null)).toBe(false)
  })
})

import { describe, it, expect, vi, beforeEach } from 'vitest'
import i18n from '../i18n'
import { notifyProfileImageError } from './notifyProfileImageError'

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
  },
}))

import { toast } from 'sonner'

const ja = i18n.getFixedT('ja')

function errorResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers })
}

describe('Spec#162 - notifyProfileImageError', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('24時間の上限では、待ち時間の入った専用の文を出す', async () => {
    const response = errorResponse(429, { code: 'PROFILE_IMAGE_CHANGE_LIMITED' }, { 'Retry-After': '5400' })

    expect(await notifyProfileImageError(response, ja)).toBe(true)
    expect(toast.error).toHaveBeenCalledWith(
      'プロフィール画像の変更は24時間で1回までです。あと1時間30分で、また変更できるようになります。'
    )
  })

  it('審査で隔離された画像では、設定できない理由を出す', async () => {
    expect(await notifyProfileImageError(errorResponse(400, { code: 'UPLOAD_QUARANTINED' }), ja)).toBe(true)
    expect(toast.error).toHaveBeenCalledWith(
      'この画像はコンテンツポリシーに違反している可能性があるため、プロフィール画像に設定できません。'
    )
  })

  it.each([
    [429, { code: 'RATE_LIMIT_EXCEEDED' }],
    [500, { code: 'INTERNAL_ERROR' }],
    [400, null],
  ])('ほかのエラー（%i）では何も出さず false を返す', async (status, body) => {
    expect(await notifyProfileImageError(errorResponse(status, body), ja)).toBe(false)
    expect(toast.error).not.toHaveBeenCalled()
  })
})

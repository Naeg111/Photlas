import { describe, expect, it } from 'vitest'
import { parseAppLink } from './appLink'

/** Spec#163: アプリで開く URL の一覧のテスト */
describe('parseAppLink', () => {
  it.each([
    ['https://photlas.jp/photo-viewer/12', '/photo-viewer/12'],
    ['https://photlas.jp/photo-viewer/12/?utm_source=line', '/photo-viewer/12'],
    ['https://photlas.jp/verify-email?token=abc', '/verify-email?token=abc'],
    ['https://photlas.jp/reset-password?token=a%2Bb', '/reset-password?token=a%2Bb'],
    ['https://photlas.jp/confirm-email-change?token=abc', '/confirm-email-change?token=abc'],
    ['https://photlas.jp/review-location?token=abc#top', '/review-location?token=abc'],
  ])('Spec#163 - %s は、アプリの中の同じ画面で開く', (url, path) => {
    expect(parseAppLink(url)).toEqual({ kind: 'page', path })
  })

  it('Spec#163 - ログインの戻り先は、ログインの続きに回す', () => {
    const url = 'https://photlas.jp/app/auth/callback?code=abc'

    expect(parseAppLink(url)).toEqual({ kind: 'loginCallback', url })
  })

  it.each([
    'https://photlas.jp/',
    'https://photlas.jp/tags/sakura',
    'https://photlas.jp/manage/moderation',
    'https://photlas.jp/oauth/callback#access_token=abc',
    'https://photlas.jp/app/auth/callback/?code=abc',
    'https://photlas.jp/photo-viewer/',
    'https://photlas.jp/photo-viewer/abc',
    'https://photlas.jp/photo-viewer/12/edit',
    'https://photlas.jp/photo-viewer/../manage/moderation',
    'https://photlas.jp/verify-email/other',
    'http://photlas.jp/photo-viewer/12',
    'https://photlas.jp.evil.example/photo-viewer/12',
    'https://photlas.jp@evil.example/photo-viewer/12',
    'https://evil.example/photo-viewer/12',
    'photlas://photlas.jp/photo-viewer/12',
    'javascript:alert(1)',
    'こわれた URL',
  ])('Spec#163 - 一覧にない「%s」は開かない', (url) => {
    expect(parseAppLink(url)).toBeNull()
  })
})

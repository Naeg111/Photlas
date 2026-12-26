import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import type { LoginMethods } from '../hooks/useLoginMethods'
import { setTestAuthToken } from '../test/authToken'
import { recordingState, resetFakeRecording } from '../test/fakeRecording'
import { AccountSettingsDialog } from './AccountSettingsDialog'

/** Spec#164（3.8）: パスワードやメールアドレスを変えると位置の記録も消えるので、記録があるときだけ、先に確かめる */

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../native/photlasRecording', async () => (await import('../test/fakeRecording')).fakeRecordingModule)
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ getAuthToken: () => 'test-token', logout: vi.fn() }),
}))
const { mockUseLoginMethods } = vi.hoisted(() => ({ mockUseLoginMethods: vi.fn<() => LoginMethods | null>() }))
vi.mock('../hooks/useLoginMethods', () => ({ useLoginMethods: mockUseLoginMethods }))

const track = {
  id: 1, startedAt: 0, timeZone: 'Asia/Tokyo', durationSeconds: 60, pointCount: 2, endReason: 'manual' as const,
}

/** 欄の表示名と、入れる値 */
type Fields = [label: string, value: string][]

const operations: [name: string, button: string, path: string, fields: Fields][] = [
  ['メールアドレスの変更の申し込み', 'メールアドレスを変更', '/users/me/email', [
    ['新しいメールアドレス', 'new@example.com'], ['パスワード', 'Passw0rd1'],
  ]],
  ['パスワードの変更', 'パスワードを変更', '/users/me/password', [
    ['現在のパスワード', 'Passw0rd1'], ['新しいパスワード', 'Passw0rd2'], ['新しいパスワード（確認）', 'Passw0rd2'],
  ]],
]

describe('AccountSettingsDialog - 位置の記録が消えることの確認', () => {
  const mockFetch = vi.fn(async () => new Response(null, { status: 204 }))
  const sentPaths = () => mockFetch.mock.calls.map((call: unknown[]) => String(call[0]))
  const renderDialog = (loginMethods: LoginMethods) => {
    mockUseLoginMethods.mockReturnValue(loginMethods)
    render(<MemoryRouter><AccountSettingsDialog open onOpenChange={() => {}} currentEmail="user@example.com" /></MemoryRouter>)
  }
  const submit = async (button: string, fields: Fields) => {
    fields.forEach(([label, value]) => fireEvent.change(screen.getByLabelText(label), { target: { value } }))
    await userEvent.click(screen.getByRole('button', { name: button }))
    await act(async () => {})
  }

  beforeEach(async () => {
    resetFakeRecording()
    mockFetch.mockClear()
    global.fetch = mockFetch as unknown as typeof fetch
    setTestAuthToken('test-token')
    await i18n.changeLanguage('ja')
  })

  it.each(operations)('%s: 記録があれば、確かめてから送る', async (_name, button, path, fields) => {
    recordingState.tracks = [track]
    renderDialog({ hasPassword: true, oauthProviders: [] })

    await submit(button, fields)
    const confirm = screen.getByRole('alertdialog', { name: '位置の記録も削除されます' })
    expect(sentPaths()).toEqual([])
    await userEvent.click(within(confirm).getByRole('button', { name: '続ける' }))

    expect(sentPaths()).toEqual([expect.stringContaining(path)])
  })

  it.each(operations)('%s: 確認でキャンセルしたら、送らない', async (_name, button, _path, fields) => {
    recordingState.tracks = [track]
    renderDialog({ hasPassword: true, oauthProviders: [] })

    await submit(button, fields)
    await userEvent.click(screen.getByRole('button', { name: 'キャンセル' }))

    expect(sentPaths()).toEqual([])
  })

  it.each(operations)('%s: 記録がなければ、確かめずに送る', async (_name, button, path, fields) => {
    renderDialog({ hasPassword: true, oauthProviders: [] })

    await submit(button, fields)

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(sentPaths()).toEqual([expect.stringContaining(path)])
  })

  it('初めてのパスワードの設定: 記録があれば、確かめてから送る', async () => {
    recordingState.tracks = [track]
    renderDialog({ hasPassword: false, oauthProviders: ['GOOGLE'] })
    await userEvent.click(screen.getByRole('button', { name: '確認コードを送る' }))

    await submit('パスワードを設定する', [
      ['確認コード', '123456'], ['新しいパスワード', 'Passw0rd2'], ['新しいパスワード（確認）', 'Passw0rd2'],
    ])
    expect(sentPaths()).not.toContainEqual(expect.stringContaining('set-password'))
    await userEvent.click(screen.getByRole('button', { name: '続ける' }))

    expect(sentPaths()).toContainEqual(expect.stringContaining('set-password'))
  })
})

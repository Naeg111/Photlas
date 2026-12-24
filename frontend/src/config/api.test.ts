/**
 * Spec#163: API の URL の書き方の検査。
 *
 * Web では画面と API が同じ場所にあるので `/api/...` でも届くが、アプリでは届かない。
 * Web のテストや動作確認では気づけないため、ソースコードを調べて確かめる。
 */
const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../test/**', '!./api.ts'], {
  query: '?raw', import: 'default', eager: true,
})

const RELATIVE_API_URL = /['"`]\/api\//
const COMMENT_LINE = /^\s*(\/\/|\/?\*)/

function findRelativeApiUrls(source: string): string[] {
  return source.split('\n').filter(line => !COMMENT_LINE.test(line) && RELATIVE_API_URL.test(line))
}

describe('API の URL', () => {
  it('Spec#163 - `/api/` で始まる URL を直接書かず、API_V1_URL から作っている', () => {
    const found = Object.entries(sources)
      .map(([path, source]) => ({ path, lines: findRelativeApiUrls(source) }))
      .filter(({ lines }) => lines.length > 0)

    expect(Object.keys(sources).length).toBeGreaterThan(0)
    expect(found).toEqual([])
  })
})

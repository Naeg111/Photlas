// Spec#182: cdn-cors.js.template（写真の配信で、読んでよい相手の印を付ける CloudFront Function）の単体テスト

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadHandler, buildViewerResponseEvent } = require('./test-utils');

const WEB = 'https://photlas.jp';
const IOS_APP = 'capacitor://localhost';
const ANDROID_APP = 'https://localhost';

const handler = loadHandler('cdn-cors.js.template', {
  __ALLOWED_ORIGINS__: [WEB, IOS_APP, ANDROID_APP].join(' '),
});

/** ためてある応答を、指定した相手に返すときのヘッダー（名前と値だけ） */
function respondTo(origin, responseHeaders = {}) {
  const requestHeaders = origin ? { origin } : {};
  const response = handler(buildViewerResponseEvent({ requestHeaders, responseHeaders }));
  return Object.fromEntries(Object.entries(response.headers).map(([name, header]) => [name, header.value]));
}

for (const origin of [WEB, IOS_APP, ANDROID_APP]) {
  test(`cdn-cors: ${origin} には、その相手向けの印を付ける`, () => {
    const headers = respondTo(origin);
    assert.equal(headers['access-control-allow-origin'], origin);
    // 拡大表示の読み込みの進み具合に使う
    assert.equal(headers['access-control-expose-headers'], 'Content-Length');
  });
}

test('cdn-cors: 先に Web が読んでためられた応答でも、アプリ向けの印に付け替える', () => {
  const headers = respondTo(IOS_APP, {
    'access-control-allow-origin': WEB,
    'access-control-allow-credentials': 'true',
  });
  assert.equal(headers['access-control-allow-origin'], IOS_APP);
  assert.equal(headers['access-control-allow-credentials'], undefined);
});

for (const origin of ['https://evil.example', 'https://photlas.jp.evil.example', 'null', '']) {
  test(`cdn-cors: 知らない相手（${origin || '送信元なし'}）には、ためた応答に付いていた印も外す`, () => {
    const headers = respondTo(origin, {
      'access-control-allow-origin': WEB,
      'access-control-expose-headers': 'Content-Length',
    });
    assert.equal(headers['access-control-allow-origin'], undefined);
    assert.equal(headers['access-control-expose-headers'], undefined);
  });
}

test('cdn-cors: 送信元で中身が変わることを、ブラウザのキャッシュにも伝える', () => {
  // 画像として（送信元なしで）読んだ応答を、拡大表示の fetch が使い回すと、印がなくて失敗するため
  assert.equal(respondTo(undefined).vary, 'Origin');
  assert.equal(respondTo(WEB, { vary: 'Accept-Encoding' }).vary, 'Accept-Encoding, Origin');
  assert.equal(respondTo(WEB, { vary: 'Origin, Access-Control-Request-Method' }).vary, 'Origin, Access-Control-Request-Method');
});

test('cdn-cors: Vary の書き方が違っても、Origin を二重に足さない', () => {
  assert.equal(respondTo(WEB, { vary: 'Accept-Encoding,Origin' }).vary, 'Accept-Encoding, Origin');
  assert.equal(respondTo(WEB, { vary: 'origin' }).vary, 'origin');
});

test('cdn-cors: Vary が「すべて」(*) なら、そのまま返す', () => {
  assert.equal(respondTo(WEB, { vary: '*' }).vary, '*');
});

test('cdn-cors: Vary が複数の行に分かれていても、全部残す', () => {
  const event = buildViewerResponseEvent({ requestHeaders: { origin: WEB } });
  event.response.headers.vary = {
    value: 'Accept-Encoding',
    multiValue: [{ value: 'Accept-Encoding' }, { value: 'Access-Control-Request-Method' }],
  };
  const { vary } = handler(event).headers;
  assert.equal(vary.value, 'Accept-Encoding, Access-Control-Request-Method, Origin');
  assert.equal(vary.multiValue, undefined);
});

test('cdn-cors: 写真がないとき (403) も、ステータスを変えずに印を付ける', () => {
  const event = buildViewerResponseEvent({ requestHeaders: { origin: WEB } });
  event.response.statusCode = 403;
  const response = handler(event);
  assert.equal(response.statusCode, 403);
  assert.equal(response.headers['access-control-allow-origin'].value, WEB);
});

test('cdn-cors: ほかのヘッダーとステータスは変えない', () => {
  const event = buildViewerResponseEvent({ responseHeaders: { 'cache-control': 'public, max-age=31536000, immutable' } });
  const response = handler(event);
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'].value, 'public, max-age=31536000, immutable');
});

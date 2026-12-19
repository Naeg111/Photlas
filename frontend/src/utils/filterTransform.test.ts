import { describe, it, expect } from 'vitest'
import {
  transformMonths,
  transformTimesOfDay,
  transformWeathers,
  transformDeviceTypes,
  transformCategories,
  categoryNamesToIds,
} from './filterTransform'
import {
  TIME_OF_DAY_MORNING, TIME_OF_DAY_DAY, TIME_OF_DAY_EVENING, TIME_OF_DAY_NIGHT,
  WEATHER_SUNNY, WEATHER_CLOUDY, WEATHER_RAIN, WEATHER_SNOW,
  DEVICE_TYPE_SLR, DEVICE_TYPE_MIRRORLESS, DEVICE_TYPE_COMPACT,
  DEVICE_TYPE_SMARTPHONE, DEVICE_TYPE_FILM, DEVICE_TYPE_OTHER,
} from './codeConstants'

/**
 * filterTransform.ts ユニットテスト
 * Spec#16: フィルター機能 - UI表示値からAPI値への変換
 * Spec#87: 数値コード対応
 */

describe('filterTransform', () => {
  describe('transformMonths', () => {
    it('月文字列を数値に変換する', () => {
      expect(transformMonths(['1月', '12月'])).toEqual([1, 12])
    })

    it('全12ヶ月を正しく変換する', () => {
      const allMonths = Array.from({ length: 12 }, (_, i) => `${i + 1}月`)
      const expected = Array.from({ length: 12 }, (_, i) => i + 1)
      expect(transformMonths(allMonths)).toEqual(expected)
    })

    it('空配列で空配列を返す', () => {
      expect(transformMonths([])).toEqual([])
    })

    it('不正な月文字列をフィルタリングする', () => {
      expect(transformMonths(['13月', 'abc', '0月'])).toEqual([])
    })

    it('有効・無効が混在する場合、有効なもののみ返す', () => {
      expect(transformMonths(['1月', 'invalid', '6月'])).toEqual([1, 6])
    })
  })

  describe('transformTimesOfDay', () => {
    it('朝 を 301 に変換する', () => {
      expect(transformTimesOfDay(['朝'])).toEqual([TIME_OF_DAY_MORNING])
    })

    it('昼 を 302 に変換する', () => {
      expect(transformTimesOfDay(['昼'])).toEqual([TIME_OF_DAY_DAY])
    })

    it('夕方 を 303 に変換する', () => {
      expect(transformTimesOfDay(['夕方'])).toEqual([TIME_OF_DAY_EVENING])
    })

    it('夜 を 304 に変換する', () => {
      expect(transformTimesOfDay(['夜'])).toEqual([TIME_OF_DAY_NIGHT])
    })

    it('空配列で空配列を返す', () => {
      expect(transformTimesOfDay([])).toEqual([])
    })

    it('不正な値をフィルタリングする', () => {
      expect(transformTimesOfDay(['早朝', 'abc'])).toEqual([])
    })
  })

  describe('transformWeathers', () => {
    it('全4天気を正しく数値コードに変換する', () => {
      expect(transformWeathers(['晴れ', '曇り', '雨', '雪'])).toEqual([
        WEATHER_SUNNY, WEATHER_CLOUDY, WEATHER_RAIN, WEATHER_SNOW,
      ])
    })

    it('空配列で空配列を返す', () => {
      expect(transformWeathers([])).toEqual([])
    })

    it('不正な値をフィルタリングする', () => {
      expect(transformWeathers(['暴風', 'abc'])).toEqual([])
    })
  })

  // Spec#46・#87: フィルター画面（FilterPanel）は機材種別を英字（SLR など）で渡し、
  // API には数値コード（501〜506）で送る
  describe('transformDeviceTypes', () => {
    it('全6機材種別の英字を数値コードに変換する', () => {
      expect(transformDeviceTypes(['SLR', 'MIRRORLESS', 'COMPACT', 'SMARTPHONE', 'FILM', 'OTHER'])).toEqual([
        DEVICE_TYPE_SLR, DEVICE_TYPE_MIRRORLESS, DEVICE_TYPE_COMPACT,
        DEVICE_TYPE_SMARTPHONE, DEVICE_TYPE_FILM, DEVICE_TYPE_OTHER,
      ])
    })

    it('SLR を 501 に変換する', () => {
      expect(transformDeviceTypes(['SLR'])).toEqual([501])
    })

    it('空配列で空配列を返す', () => {
      expect(transformDeviceTypes([])).toEqual([])
    })

    it('不正な値をフィルタリングする', () => {
      expect(transformDeviceTypes(['DRONE', 'slr', ''])).toEqual([])
    })

    it('日本語のラベルは受け付けない（フィルター画面は英字で渡す）', () => {
      expect(transformDeviceTypes(['一眼レフ', 'ミラーレス'])).toEqual([])
    })

    it('有効・無効が混在する場合、有効なもののみ返す', () => {
      expect(transformDeviceTypes(['MIRRORLESS', 'invalid', 'FILM'])).toEqual([
        DEVICE_TYPE_MIRRORLESS, DEVICE_TYPE_FILM,
      ])
    })
  })

  describe('transformCategories', () => {
    it('Spec#63 - 全14ジャンルを正しく変換する', () => {
      const genres = [
        '自然風景', '街並み', '建造物', '夜景', 'グルメ', '植物', '動物',
        '野鳥', '自動車', 'バイク', '鉄道', '飛行機', '星空', 'その他',
      ]
      expect(transformCategories(genres)).toEqual(genres)
    })

    it('Spec#63 - 旧カテゴリ名（風景、食べ物、ポートレート）はフィルタリングされる', () => {
      expect(transformCategories(['風景', '食べ物', 'ポートレート'])).toEqual([])
    })

    it('空配列で空配列を返す', () => {
      expect(transformCategories([])).toEqual([])
    })

    it('未定義カテゴリをフィルタリングする', () => {
      expect(transformCategories(['自然風景', '未知のカテゴリ'])).toEqual(['自然風景'])
    })
  })

  describe('categoryNamesToIds', () => {
    it('カテゴリ名をIDに変換する', () => {
      const categoryMap = new Map<string, number>([
        ['自然風景', 201],
        ['街並み', 202],
      ])
      expect(categoryNamesToIds(['自然風景', '街並み'], categoryMap)).toEqual([201, 202])
    })

    it('マッピングにない名前をフィルタリングする', () => {
      const categoryMap = new Map<string, number>([['自然風景', 201]])
      expect(categoryNamesToIds(['自然風景', '未知'], categoryMap)).toEqual([201])
    })

    it('空配列で空配列を返す', () => {
      const categoryMap = new Map<string, number>([['自然風景', 201]])
      expect(categoryNamesToIds([], categoryMap)).toEqual([])
    })
  })
})

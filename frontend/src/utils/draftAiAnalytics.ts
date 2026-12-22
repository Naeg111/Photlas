/**
 * Spec#162 3.3: 投稿画面で AI が埋めた値の計測（イベントの種類は Spec#119・#132）
 */

import {
  compareAiPrefill,
  trackAiPrefillEvent,
  trackExifRuleFiredEvents,
  trackParentFallbackEvents,
} from './aiPrefillAnalytics'
import { CATEGORY_NAME_TO_ID } from './codeConstants'
import type { PhotoAnalyzeResponse } from './photoAnalyzeApi'
import { hasAiFilledField, type PhotoDraft } from './photoDraft'

/** 解析できた写真ごとに、カテゴリーの決まり方を送る */
export function trackAnalyzed(response: PhotoAnalyzeResponse): void {
  trackParentFallbackEvents(response.parentFallbacks)
  trackExifRuleFiredEvents(response.exifRulesFired)
}

export function trackAnalyzeFailed(error: unknown): void {
  trackAiPrefillEvent('ai_prefill_failed', { error_type: error instanceof Error ? error.name : 'unknown' })
}

/** 確認の段階で見せる、AI が埋めた項目のある写真について送る */
export function trackAiFilledShown(drafts: readonly PhotoDraft[]): void {
  for (const draft of drafts.filter(hasAiFilledField)) {
    trackAiPrefillEvent('ai_prefill_shown', {
      categories_count: draft.aiFilled.category ? 1 : 0,
      weather_filled: draft.aiFilled.weather,
    })
  }
}

/** AI が埋めた値のまま送るか（accepted）、直して送るか（modified）を送る */
export function trackAiDecisions(drafts: readonly PhotoDraft[]): void {
  for (const draft of drafts.filter(hasAiValue)) {
    const { isModified, modificationType, userDiffFlag } = compareAiPrefill({
      aiCategories: toCategoryCodes(draft.aiValues.category),
      aiWeather: draft.aiValues.weather,
      aiTagIds: draft.aiValues.tagIds,
      userCategories: toCategoryCodes(draft.category),
      userWeather: draft.weather,
      userTagIds: draft.keywords.map((keyword) => keyword.tagId),
    })
    if (isModified) {
      trackAiPrefillEvent('ai_prefill_modified', {
        modification_type: modificationType,
        user_diff_flag: userDiffFlag,
      })
    } else {
      trackAiPrefillEvent('ai_prefill_accepted')
    }
  }
}

function hasAiValue({ aiValues }: PhotoDraft): boolean {
  return aiValues.category !== null || aiValues.weather !== null || aiValues.tagIds.length > 0
}

function toCategoryCodes(name: string | null): number[] {
  return name === null ? [] : [CATEGORY_NAME_TO_ID[name]]
}

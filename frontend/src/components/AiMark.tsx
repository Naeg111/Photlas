import { useTranslation } from 'react-i18next'

/** Spec#162 3.3: AI が埋めた項目に付ける印 */
export function AiMark() {
  const { t } = useTranslation()
  return (
    <span className="rounded bg-violet-600 px-1 text-xs font-semibold leading-4 text-white">
      {t('photoBatch.aiMark')}
    </span>
  )
}

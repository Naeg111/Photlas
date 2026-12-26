# Photlas 資料匯出

使用者: {{username}}
匯出時間: {{exportedAt}}

本壓縮檔包含 Photlas 所保存的您的資料，依據 GDPR（歐盟一般資料保護規則）
第 20 條所規定的資料可攜權提供。

## 檔案結構

| 檔案 / 資料夾                | 內容 |
|------------------------------|------|
| `README.md`                  | 本檔案（壓縮檔的結構與欄位說明） |
| `user.json`                  | 個人資料（暱稱、電子郵件、語言等） |
| `profile_image.*`            | 大頭貼（已設定時） |
| `photos.json`                | 已上傳照片的中繼資料 |
| `photos/`                    | 原始照片檔案（`{photoId}.{副檔名}`） |
| `favorites.json`             | 收藏的照片 |
| `sns_links.json`             | 個人資料中的社群連結 |
| `oauth.json`                 | OAuth 連結（Google / LINE 等） |
| `reports.json`               | 您提交的檢舉紀錄 |
| `sanctions.json`             | 帳號處分紀錄（已移除管理員的自由備註） |
| `violations.json`            | 違規紀錄（已移除管理員的自由備註） |
| `location_suggestions.json`  | 您提交的拍攝地點修正建議 |
| `spots.json`                 | 您建立的拍攝地點 |
| `errors.json`                | 下載錯誤紀錄（沒有錯誤時為空陣列） |
| `_complete.flag`             | 壓縮檔完整性標記（存在即表示完整） |

## 主要欄位說明

### `photos.json` 的 `moderationStatus`
- `1001` = PENDING_REVIEW（待審核）
- `1002` = PUBLISHED（已公開）
- `1003` = QUARANTINED（隔離中）
- `1004` = REMOVED（已刪除）— 不包含圖片檔案

### `photos.json` 的 `locationSource` 與 `locationConfidence`
- `locationSource` 表示拍攝地點的判定依據（`1501` = 照片 EXIF 中的 GPS，`1502` = 手機應用程式中保存的位置記錄，`1503` = 在地圖上指定）。
- `locationConfidence` 表示依位置記錄判定的拍攝地點預計有多準確（`1801` = 高，`1802` = 中，`1803` = 低）。其他照片為 `null`。

### 時間格式
- 所有 JSON 檔案中的時間皆為 **UTC** 的 ISO 8601 格式（結尾為 `Z`，例如 `2026-03-10T05:30:00Z`）。
- 例外：`photos.json` 中的 `shotAt`（拍攝時間）不轉換為 UTC，而是原樣記錄拍攝時相機時鐘顯示的時間（透過手機應用程式發布的照片為拍攝地點的當地時間。結尾沒有 `Z`，例如 `2026-11-11T14:30:00`）。
- `shotAtOffsetMinutes` 表示 `shotAt` 的時間比 UTC 快多少分鐘（例如 `+09:00` 為 `540`）。將 `shotAt` 減去該分鐘數，即為拍攝瞬間的 UTC 時間。無法確定的照片為 `null`。
- `shotAtOffsetSource` 表示 `shotAtOffsetMinutes` 的判定依據（`1601` = 照片的 EXIF，`1602` = 手機應用程式中的比對）。無法確定的照片為 `null`。
- 只有本檔案與通知郵件會依您註冊的語言，以對應的當地時間顯示。

## 重要提醒

- 本壓縮檔包含個人資料（電子郵件、拍攝位置、裝置資訊等），與他人分享時請務必小心。
- 若壓縮檔中沒有 `_complete.flag`，下載可能中途中斷，請重新申請。
- REMOVED 狀態的照片僅保留中繼資料，不會再次提供圖片檔案。
- 如有疑問或需要進一步的資料揭露，請聯絡 support@photlas.jp。

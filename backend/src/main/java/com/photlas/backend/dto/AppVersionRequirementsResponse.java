package com.photlas.backend.dto;

/**
 * Spec#163: アプリの最低バージョン。
 *
 * @param iosMinVersion     iOS 版の最低バージョン（例: 1.2.0）
 * @param androidMinVersion Android 版の最低バージョン
 */
public record AppVersionRequirementsResponse(String iosMinVersion, String androidMinVersion) {
}

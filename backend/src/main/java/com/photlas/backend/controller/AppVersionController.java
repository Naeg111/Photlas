package com.photlas.backend.controller;

import com.photlas.backend.dto.AppVersionRequirementsResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Spec#163: アプリの最低バージョンを返す API。
 * API を古い版と合わない形に変えたときに、古い版のアプリへ更新をお願いするために使う。
 */
@RestController
@RequestMapping("/api/v1/app")
public class AppVersionController {

    private final AppVersionRequirementsResponse requirements;

    public AppVersionController(
            @Value("${app.min-version.ios}") String iosMinVersion,
            @Value("${app.min-version.android}") String androidMinVersion) {
        this.requirements = new AppVersionRequirementsResponse(iosMinVersion, androidMinVersion);
    }

    /**
     * iOS と Android の最低バージョンを返す。
     *
     * @return 最低バージョン
     */
    @GetMapping("/version-requirements")
    public AppVersionRequirementsResponse getVersionRequirements() {
        return requirements;
    }
}

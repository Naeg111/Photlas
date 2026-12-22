package com.photlas.backend.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Spec#163: 使い捨てコードを通行証に取り替えるリクエスト。
 *
 * @param code         ログインの戻り先で受け取った使い捨てコード
 * @param codeVerifier ログインを始めたときに作った値。長さと文字は RFC 7636 の決まり
 * @param clientType   アプリからは APP が送られる。ないときは Web として扱う
 */
public record ExchangeCodeRequest(
        @NotBlank @Size(max = 100) String code,
        @NotBlank @Pattern(regexp = "[A-Za-z0-9._~-]{43,128}") String codeVerifier,
        ClientType clientType) {

    /** ログに書かれても値が漏れないよう、中身を出さない。 */
    @Override
    public String toString() {
        return "ExchangeCodeRequest[masked]";
    }
}

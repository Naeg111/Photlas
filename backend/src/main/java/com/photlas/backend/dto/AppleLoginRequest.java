package com.photlas.backend.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * Spec#163: Sign in with Apple のログインのリクエスト。
 *
 * @param identityToken     Apple が署名した、本人の情報の入ったトークン
 * @param authorizationCode Apple のトークンに1回だけ取り替えられるコード
 * @param nonce             アプリが作った使い捨ての値。Apple には、この値の SHA-256（hex）を渡しておく
 * @param clientType        アプリからは APP が送られる。ないときは Web として扱う
 * @param language          アプリの表示言語（任意）。新規登録のときの言語設定に使う
 */
public record AppleLoginRequest(
        @NotBlank @Size(max = 5000) String identityToken,
        @NotBlank @Size(max = 1000) String authorizationCode,
        @NotBlank @Size(max = 200) String nonce,
        ClientType clientType,
        @Size(max = 10) String language) {

    /** ログに書かれても値が漏れないよう、中身を出さない。 */
    @Override
    public String toString() {
        return "AppleLoginRequest[masked]";
    }
}

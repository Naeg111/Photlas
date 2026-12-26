package jp.photlas.auth.core

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

private const val VERIFIER_BYTES = 32

/**
 * ログインを始めた本人かを確かめるための値（PKCE。RFC 7636）。
 *
 * 始めるときは [challenge]（元に戻せない形）だけをサーバーに渡し、終えるときに [verifier] を見せる。
 * 戻り先の URL をほかの人に見られても、[verifier] がないのでログインはできない。
 */
internal class Pkce(val verifier: String = makeRandomValue()) {
    val challenge: String
        get() = MessageDigest.getInstance("SHA-256").digest(verifier.encodeToByteArray()).toBase64Url()
}

/** 推測できない使い捨ての値。32バイトの乱数を、URL に使える文字だけの43文字にする */
private fun makeRandomValue(): String = ByteArray(VERIFIER_BYTES).also(SecureRandom()::nextBytes).toBase64Url()

private fun ByteArray.toBase64Url(): String = Base64.getUrlEncoder().withoutPadding().encodeToString(this)

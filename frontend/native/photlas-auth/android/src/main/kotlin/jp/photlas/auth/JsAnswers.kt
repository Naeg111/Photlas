package jp.photlas.auth

import com.getcapacitor.JSObject
import jp.photlas.auth.core.AuthFailure
import jp.photlas.auth.core.AuthResult
import jp.photlas.auth.core.LoginResult
import jp.photlas.auth.core.RenewalOutcome
import jp.photlas.auth.core.RestoredLogin
import jp.photlas.auth.core.SocialLoginOutcome

// 画面側に返す形。変えるときは `frontend/src/native/photlasAuth.ts` も合わせて直す。

internal fun AuthResult<LoginResult>.toJsObject(): JSObject = when (this) {
    is AuthResult.Success -> answer("loggedIn", "accessToken" to value.accessToken, "userJson" to value.userJson)
    is AuthResult.Failure -> reason.toJsObject()
}

private fun AuthFailure.toJsObject(): JSObject = when (this) {
    is AuthFailure.Rejected -> answer("rejected", "httpStatus" to status, "body" to body, "retryAfter" to retryAfter)
    AuthFailure.Unreachable -> answer("unreachable")
    AuthFailure.UnexpectedAnswer -> answer("unexpectedAnswer")
}

internal fun SocialLoginOutcome.toJsObject(): JSObject = when (this) {
    is SocialLoginOutcome.LoggedIn -> answer("loggedIn", "accessToken" to accessToken)
    is SocialLoginOutcome.LinkRequired ->
        answer("linkRequired", "linkConfirmationToken" to confirmationToken, "provider" to provider)
    SocialLoginOutcome.Cancelled -> answer("cancelled")
    is SocialLoginOutcome.Refused -> answer("refused", "code" to code)
    SocialLoginOutcome.Incomplete -> answer("incomplete")
    SocialLoginOutcome.Ignored -> answer("ignored")
    is SocialLoginOutcome.Failed -> reason.toJsObject()
}

internal fun RenewalOutcome.toJsObject(): JSObject = when (this) {
    is RenewalOutcome.Renewed -> answer("renewed", "accessToken" to accessToken)
    RenewalOutcome.Invalid -> answer("invalid")
    is RenewalOutcome.Unavailable -> answer("unavailable", "code" to code)
}

/** null は、ログインしていないこと */
internal fun RestoredLogin?.toJsObject(): JSObject = if (this == null) {
    answer("loggedOut")
} else {
    answer(
        "loggedIn", "accessToken" to accessToken, "userJson" to userJson, "isRenewed" to isRenewed, "code" to code,
    )
}

/** 値が null の項目は入れない（画面側では undefined になる） */
private fun answer(status: String, vararg values: Pair<String, Any?>): JSObject = JSObject().apply {
    put("status", status)
    for ((key, value) in values) if (value != null) put(key, value)
}

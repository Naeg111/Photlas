import Capacitor
import PhotlasAuthCore

// 画面側に返す形。変えるときは `frontend/src/native/photlasAuth.ts` も合わせて直す。

extension Result where Success == LoginResult, Failure == AuthFailure {
    var asJSObject: JSObject {
        switch self {
        case .success(let login):
            return ["status": "loggedIn", "accessToken": login.accessToken, "userJson": login.userJSON]
        case .failure(let failure):
            return failure.asJSObject
        }
    }
}

extension AuthFailure {
    var asJSObject: JSObject {
        switch self {
        case .rejected(let rejection):
            var object: JSObject = [
                "status": "rejected", "httpStatus": rejection.status, "body": rejection.body
            ]
            object["retryAfter"] = rejection.retryAfter
            return object
        case .unreachable:
            return ["status": "unreachable"]
        case .unexpectedAnswer:
            return ["status": "unexpectedAnswer"]
        }
    }
}

extension SocialLoginOutcome {
    var asJSObject: JSObject {
        switch self {
        case .loggedIn(let accessToken):
            return ["status": "loggedIn", "accessToken": accessToken]
        case .linkRequired(let request):
            return [
                "status": "linkRequired",
                "linkConfirmationToken": request.confirmationToken,
                "provider": request.provider
            ]
        case .cancelled:
            return ["status": "cancelled"]
        case .refused(let code):
            return ["status": "refused", "code": code]
        case .incomplete:
            return ["status": "incomplete"]
        case .ignored:
            return ["status": "ignored"]
        case .failed(let failure):
            return failure.asJSObject
        }
    }
}

extension RenewalOutcome {
    var asJSObject: JSObject {
        switch self {
        case .renewed(let accessToken):
            return ["status": "renewed", "accessToken": accessToken]
        case .invalid:
            return ["status": "invalid"]
        case .unavailable(let code):
            var object: JSObject = ["status": "unavailable"]
            object["code"] = code
            return object
        }
    }
}

extension RestoredLogin {
    var asJSObject: JSObject {
        var object: JSObject = [
            "status": "loggedIn", "accessToken": accessToken, "userJson": userJSON, "isRenewed": isRenewed
        ]
        object["code"] = code
        return object
    }
}

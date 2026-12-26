import Capacitor
import PhotlasAuth
import PhotlasRecordingCore

/// 投稿する写真の選択と、撮影場所の照合（Spec#165）。
///
/// 画面側からは、ネイティブ側で出した番号だけを受け取る。時刻やファイルの場所は受け取らない。
extension PhotlasRecordingPlugin {
    static let photoMethods: [CAPPluginMethod] = [
        "pickPhotos", "matchPhotos", "answerClockQuestion", "reselectClock", "removePhotos", "closePhotos"
    ].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    @objc func pickPhotos(_ call: CAPPluginCall) {
        let limit = call.getInt("limit") ?? 1
        run(call) { [weak self] service in
            guard let bridge = self?.bridge, let viewController = bridge.viewController else { throw PhotoError.noScreen }
            let picked = await service.photoPicker.pick(limit: limit, from: viewController)
            // 選んでいる間にログインが切れたら、受け取らない
            try requireLogin()
            let received = await service.photos.receive(picked.files)
            return [
                "photos": received.photos.map { $0.asJSObject(url: bridge.portablePath(fromLocalURL: $0.url)) },
                "unreadableCount": picked.unreadableCount,
                "timeQrCount": received.timeQRCount,
                "hasLargeClockGap": received.hasLargeClockGap
            ]
        }
    }

    @objc func matchPhotos(_ call: CAPPluginCall) {
        guard let ids = call.getArray("ids", String.self) else { return call.reject("ids is required") }
        runMatching(call) { try await $0.match(ids) }
    }

    @objc func answerClockQuestion(_ call: CAPPluginCall) {
        guard let questionID = call.getString("questionId") else { return call.reject("questionId is required") }
        let optionID = call.getString("optionId")
        runMatching(call) { try await $0.answer(questionID, with: optionID) }
    }

    @objc func reselectClock(_ call: CAPPluginCall) {
        guard let choiceID = call.getString("choiceId"), let optionID = call.getString("optionId") else {
            return call.reject("choiceId and optionId are required")
        }
        runMatching(call) { try await $0.reselect(choiceID, with: optionID) }
    }

    @objc func removePhotos(_ call: CAPPluginCall) {
        guard let ids = call.getArray("ids", String.self) else { return call.reject("ids is required") }
        run(call) { service in
            await service.photos.remove(ids)
            return [:]
        }
    }

    @objc func closePhotos(_ call: CAPPluginCall) {
        run(call) { service in
            await service.photos.close()
            return [:]
        }
    }

    private func runMatching(_ call: CAPPluginCall, _ work: @escaping (PhotoMatcher) async throws -> MatchStep) {
        let language = call.getString("language") ?? "en"
        run(call) { service in
            try requireLogin()
            return try await work(service.photos.matcher).asJSObject(language: language)
        }
    }
}

private enum PhotoError: Error {
    case noScreen
    case notLoggedIn
}

private func requireLogin() throws {
    guard try PhotlasLogin.isLoggedIn() else { throw PhotoError.notLoggedIn }
}

// MARK: - 画面側に渡す形（`frontend/src/native/photoMatching.ts` と合わせる）

private extension PickedPhoto {
    func asJSObject(url: URL?) -> JSObject {
        ["id": id, "url": url?.absoluteString ?? "", "name": name, "type": mimeType, "size": byteCount]
    }
}

private extension MatchStep {
    func asJSObject(language: String) -> JSObject {
        switch self {
        case .question(let question):
            ["status": "question", "question": question.asJSObject(language: language)]
        case .done(let result):
            [
                "status": "done",
                "matches": result.matched.map(\.asJSObject),
                "unmatchedIds": result.unmatchedIDs,
                "clockChoices": result.clockChoices.map { $0.asJSObject(language: language) },
                "usesTimeQr": result.usesTimeQR
            ]
        }
    }
}

private extension ClockQuestion {
    func asJSObject(language: String) -> JSObject {
        ["id": id, "photoIds": photoIDs, "options": options.map { $0.asJSObject(language: language) }]
    }
}

private extension ClockOption {
    func asJSObject(language: String) -> JSObject {
        var object: JSObject = [
            "id": id, "offsetMinutes": offset.minutes, "photoCount": photoCount, "isSelected": isSelected
        ]
        if let placeName = placeName(language: language) { object["placeName"] = placeName }
        if let season { object["season"] = season.rawValue }
        return object
    }
}

private extension MatchedPhoto {
    var asJSObject: JSObject {
        [
            "photoId": photoID, "latitude": latitude, "longitude": longitude, "confidence": confidence.rawValue,
            "takenAt": takenAt.text, "offsetMinutes": offset.minutes, "isOffsetFromPhoto": isOffsetFromPhoto
        ]
    }
}

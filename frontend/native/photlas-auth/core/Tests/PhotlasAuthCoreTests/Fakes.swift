import Foundation
@testable import PhotlasAuthCore

/// サーバーの代わり。用意した答えを順に返し、送られた内容を覚えておく。
actor FakeServer: HTTPSending {
    enum Answer {
        case response(HTTPResponse)
        case networkFailure
    }

    private(set) var requests: [HTTPRequest] = []
    private var answers: [Answer] = []
    private var gates: [CheckedContinuation<Void, Never>] = []
    private var shouldHold = false

    func prepare(_ answers: Answer...) {
        self.answers = answers
    }

    /// 通信の答えを、`release` を呼ぶまで返さない
    func hold() {
        shouldHold = true
    }

    func release() {
        shouldHold = false
        gates.forEach { $0.resume() }
        gates = []
    }

    func waitUntilRequested(count: Int) async {
        while requests.count < count { await Task.yield() }
        while shouldHold && gates.isEmpty { await Task.yield() }
    }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        requests.append(request)
        let answer = answers.isEmpty ? .networkFailure : answers.removeFirst()
        if shouldHold {
            await withCheckedContinuation { gates.append($0) }
        }
        switch answer {
        case .response(let response): return response
        case .networkFailure: throw URLError(.notConnectedToInternet)
        }
    }
}

/// キーチェーンの代わり
final class FakeSessionStore: SessionStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var session: StoredSession?
    private var isBroken = false

    init(session: StoredSession? = nil) {
        self.session = session
    }

    var current: StoredSession? { lock.withLock { session } }

    func breakDown() {
        lock.withLock { isBroken = true }
    }

    func load() throws -> StoredSession? {
        try lock.withLock {
            if isBroken { throw FakeStoreError.unreadable }
            return session
        }
    }

    func save(_ session: StoredSession) throws {
        try lock.withLock {
            if isBroken { throw FakeStoreError.unreadable }
            self.session = session
        }
    }

    func clear() throws {
        lock.withLock { session = nil }
    }
}

enum FakeStoreError: Error { case unreadable }

final class FakeInstallMarker: InstallMarking, @unchecked Sendable {
    private let lock = NSLock()
    private var isMarked: Bool

    init(isMarked: Bool) {
        self.isMarked = isMarked
    }

    var hasMark: Bool { lock.withLock { isMarked } }

    func mark() {
        lock.withLock { isMarked = true }
    }
}

extension HTTPResponse {
    static func json(_ status: Int, _ body: String, retryAfter: String? = nil) -> HTTPResponse {
        HTTPResponse(status: status, body: Data(body.utf8), retryAfter: retryAfter)
    }
}

import Foundation
import Network

/// テストの間だけ、この Mac の中で動かす小さな HTTP サーバー。届いた要求を覚えておく。
final class LocalHTTPServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "LocalHTTPServer")
    private let lock = NSLock()
    private var received: [String] = []
    private let answers: [String: String]

    /// - Parameter answers: パスごとの答え（HTTP の応答そのもの）
    init(answers: [String: String]) throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
        self.answers = answers
    }

    var requests: [String] { lock.withLock { received } }

    func start() async throws -> URL {
        listener.newConnectionHandler = { [weak self] in self?.answer($0) }
        await withCheckedContinuation { continuation in
            listener.stateUpdateHandler = { state in
                if case .ready = state { continuation.resume() }
            }
            listener.start(queue: queue)
        }
        return URL(string: "http://127.0.0.1:\(listener.port!.rawValue)")!
    }

    func stop() {
        listener.cancel()
    }

    private func answer(_ connection: NWConnection) {
        connection.start(queue: queue)
        receive(from: connection, soFar: "")
    }

    private func receive(from connection: NWConnection, soFar: String) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, _, error in
            guard let self, let data, error == nil else { return }
            let text = soFar + String(decoding: data, as: UTF8.self)
            // 本文（JSON）の終わりまで届いてから答える
            guard text.contains("\r\n\r\n"), text.hasSuffix("}") else {
                return self.receive(from: connection, soFar: text)
            }
            self.lock.withLock { self.received.append(text) }
            let path = text.split(separator: " ").dropFirst().first.map(String.init) ?? ""
            let answer = self.answers[path] ?? "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"
            connection.send(content: Data(answer.utf8), completion: .contentProcessed { _ in connection.cancel() })
        }
    }
}

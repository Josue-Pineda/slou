import CryptoKit
import DeviceCheck
import Foundation

// Sign-up from the app proves it comes from the real SLOU app on a real iPhone
// (App Attest): the app's equivalent of the web's anti-bot check. The server
// gives a one-time challenge; a new Secure Enclave key signs it and Apple vouches
// for the key. Simulators cannot do this.
enum AppAttest {
    struct Proof: Encodable { let challengeId: String; let keyId: String; let attestation: String }
    private struct Challenge: Decodable { let id: String; let challenge: String }

    static func proof() async throws -> Proof {
        let service = DCAppAttestService.shared
        guard service.isSupported else { throw APIError(status: 0, code: "attest_unsupported") }
        let c = try await API.shared.post("/attest/challenge", body: Optional<[String: String]>.none, as: Challenge.self)
        do {
            let keyId = try await service.generateKey()
            let attestation = try await service.attestKey(keyId, clientDataHash: Data(SHA256.hash(data: Data(c.challenge.utf8))))
            return Proof(challengeId: c.id, keyId: keyId, attestation: attestation.base64EncodedString())
        } catch {
            throw APIError(status: 0, code: "attest_failed")
        }
    }
}

/// How this server lets the app sign up: "open" (no check), "attest", or "closed".
struct AppConfig: Decodable {
    let appSignup: String?
}

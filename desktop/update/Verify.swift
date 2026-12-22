import Foundation
import CryptoKit
// The key is taken from the bundled channel, never from the response.
let data = FileHandle.standardInput.readDataToEndOfFile()
guard data.count > 96, data.count < 16384,
      let key = try? Curve25519.Signing.PublicKey(rawRepresentation: data.prefix(32)),
      key.isValidSignature(data[32..<96], for: data.dropFirst(96)) else { exit(1) }

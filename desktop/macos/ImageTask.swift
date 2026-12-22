import Foundation

@main struct ImageTask {
  static func main() {
    do {
      let input = FileHandle.standardInput.readDataToEndOfFile()
      guard let data = try JSONSerialization.jsonObject(with: input) as? [String:Any],
            let prompt = data["prompt"] as? String, !prompt.isEmpty, prompt.count <= 2000
      else { exit(1) }
      try DoubaoReader(data).submitImage(prompt)
    } catch {
      FileHandle.standardError.write(Data(error.localizedDescription.utf8))
      exit(1)
    }
  }
}

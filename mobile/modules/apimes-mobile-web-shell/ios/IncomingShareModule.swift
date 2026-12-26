import ExpoModulesCore

public final class IncomingShareModule: Module {
  private func root() throws -> URL {
    guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.apimes.studio.share") else {
      throw CocoaError(.fileNoSuchFile)
    }
    var url = container.appendingPathComponent("incoming", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    var flags = URLResourceValues()
    flags.isExcludedFromBackup = true
    try url.setResourceValues(flags)
    return url
  }

  private func manifest(_ id: String) throws -> URL {
    if id == "picker" { return try root().appendingPathComponent("picker-v2.json") }
    return try root().appendingPathComponent(id == "index" ? "index.json" : "\(id)/batch.json")
  }

  public func definition() -> ModuleDefinition {
    Name("IncomingShare")
    Constant("pickerVersion") { 2 }
    AsyncFunction("list") { () -> [String] in
      let root = try self.root()
      return try FileManager.default.contentsOfDirectory(atPath: root.path).filter { id in
        guard UUID(uuidString: id) != nil else { return false }
        let folder = root.appendingPathComponent(id)
        if FileManager.default.fileExists(atPath: folder.appendingPathComponent("batch.json").path) { return true }
        if let date = try? folder.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
           date.timeIntervalSinceNow < -604800 { try? FileManager.default.removeItem(at: folder) }
        return false
      }
    }
    AsyncFunction("read") { (id: String) -> String? in
      let file = try self.manifest(id)
      guard FileManager.default.fileExists(atPath: file.path) else { return nil }
      return try String(contentsOf: file, encoding: .utf8)
    }
    AsyncFunction("write") { (id: String, value: String) in
      try Data(value.utf8).write(to: self.manifest(id), options: [.atomic, .completeFileProtection])
    }
    AsyncFunction("remove") { (id: String) in
      try FileManager.default.removeItem(at: self.root().appendingPathComponent(id))
    }
    AsyncFunction("discard") { (id: String, key: String) in
      try FileManager.default.removeItem(at: self.root().appendingPathComponent("\(id)/\(key)"))
    }
    AsyncFunction("adopt") { (id: String, key: String, source: String, expected: Int) in
      guard let url = URL(string: source), url.isFileURL else { throw CocoaError(.fileReadUnknown) }
      let dir = try self.root().appendingPathComponent(id)
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let info = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
      guard info.isRegularFile == true, info.isSymbolicLink != true, info.fileSize == expected else {
        throw CocoaError(.fileReadUnknown)
      }
      try FileManager.default.moveItem(at: url, to: dir.appendingPathComponent(key))
    }
    AsyncFunction("uri") { (id: String, key: String) in
      try self.root().appendingPathComponent("\(id)/\(key)").absoluteString
    }
    AsyncFunction("chunk") { (id: String, key: String, offset: Int, size: Int) -> String in
      let handle = try FileHandle(forReadingFrom: self.root().appendingPathComponent("\(id)/\(key)"))
      defer { try? handle.close() }
      try handle.seek(toOffset: UInt64(offset))
      guard let bytes = try handle.read(upToCount: size), bytes.count == size else { throw CocoaError(.fileReadUnknown) }
      return bytes.base64EncodedString()
    }
  }
}

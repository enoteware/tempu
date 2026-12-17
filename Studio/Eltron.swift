import Foundation

func isEltronMixID(_ id: String) -> Bool {
  id.utf8.count == 2 && id.utf8.allSatisfy { (48...57).contains($0) }
}

func eltronMixID(_ url: URL) -> String? {
  let prefix = "eltron-mix://open/"
  let link = url.absoluteString
  guard link.hasPrefix(prefix) else { return nil }
  let id = String(link.dropFirst(prefix.count))
  return isEltronMixID(id) ? id : nil
}

// The browser supplies only a mix ID. The executable and library root are local settings.
func openEltronMix(_ id: String, previous: String?) throws -> String {
  guard eltronBuild, isEltronMixID(id) else { throw Issue("Invalid Eltron mix.") }
  let projects = support.appendingPathComponent("Eltron Mixes", isDirectory: true)
  try fm.createDirectory(at: projects, withIntermediateDirectories: true,
                         attributes: [.posixPermissions: 0o700])
  let saved = projects.appendingPathComponent(id + ".tempu")
  let next: String
  if fm.fileExists(atPath: saved.path) {
    next = try unpack(saved)
  } else {
    guard let root = UserDefaults.standard.string(forKey: "EltronProjectRoot"), root.hasPrefix("/"),
          let python = binary("python3") else {
      throw Issue("Set up the local Eltron Studio checkout before opening mixes.")
    }
    let exporter = URL(fileURLWithPath: root, isDirectory: true)
      .appendingPathComponent("tools/mixes/export_tempu.py")
    let work = temp.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try fm.createDirectory(at: work, withIntermediateDirectories: false,
                           attributes: [.posixPermissions: 0o700])
    defer { try? fm.removeItem(at: work) }
    let project = work.appendingPathComponent(id + ".tempu")
    _ = try run(python, [exporter.path, id, project.path], timeout: 75)
    next = try unpack(project)
  }
  if let previous,
     let song = try JSONSerialization.jsonObject(with: Data(previous.utf8)) as? Dict,
     let previousID = song["eltronMixID"] as? String, isEltronMixID(previousID), previousID != id {
    try archive(previous, to: projects.appendingPathComponent(previousID + ".tempu"))
  }
  return next
}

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

private func eltronProjects() throws -> URL {
  let projects = support.appendingPathComponent("Eltron Mixes", isDirectory: true)
  try fm.createDirectory(at: projects, withIntermediateDirectories: true,
                         attributes: [.posixPermissions: 0o700])
  return projects
}

// The browser supplies only a mix ID. The executable and library root are local settings.
func eltronRoot() throws -> URL {
  guard let root = UserDefaults.standard.string(forKey: "EltronProjectRoot"), root.hasPrefix("/") else {
    throw Issue("Set up the local Eltron Studio checkout before opening or saving mixes.")
  }
  return URL(fileURLWithPath: root, isDirectory: true)
}

private func runEltronTool(_ name: String, arguments: [String]) throws {
  guard let python = binary("python3") else { throw Issue("Install Python 3 to open or save mixes.") }
  let tool = try eltronRoot().appendingPathComponent("tools/mixes/" + name)
  _ = try run(python, [tool.path] + arguments, timeout: 75)
}

func openEltronMix(_ id: String, previous: String?) throws -> String {
  guard eltronBuild, isEltronMixID(id) else { throw Issue("Invalid Eltron mix.") }
  let projects = try eltronProjects()
  let saved = projects.appendingPathComponent(id + ".tempu")
  let next: String
  if fm.fileExists(atPath: saved.path) {
    next = try unpack(saved)
  } else {
    let work = temp.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try fm.createDirectory(at: work, withIntermediateDirectories: false,
                           attributes: [.posixPermissions: 0o700])
    defer { try? fm.removeItem(at: work) }
    let project = work.appendingPathComponent(id + ".tempu")
    try runEltronTool("export_tempu.py", arguments: [id, project.path])
    next = try unpack(project)
  }
  if let previous,
     let song = try JSONSerialization.jsonObject(with: Data(previous.utf8)) as? Dict,
     let previousID = song["eltronMixID"] as? String, isEltronMixID(previousID), previousID != id {
    try archive(previous, to: projects.appendingPathComponent(previousID + ".tempu"))
  }
  return next
}

func saveEltronMix(_ score: String, encodedAudio: String) throws {
  guard eltronBuild,
        let song = try JSONSerialization.jsonObject(with: Data(score.utf8)) as? Dict,
        let id = song["eltronMixID"] as? String, isEltronMixID(id) else {
    throw Issue("Open a mix from Eltron Studio before saving it back.")
  }
  guard let audio = Data(base64Encoded: encodedAudio), audio.count <= 240_000_000,
        audio.starts(with: Data("RIFF".utf8)) else { throw Issue("Invalid mix audio.") }

  let work = temp.appendingPathComponent(UUID().uuidString, isDirectory: true)
  try fm.createDirectory(at: work, withIntermediateDirectories: false,
                         attributes: [.posixPermissions: 0o700])
  defer { try? fm.removeItem(at: work) }
  let wave = work.appendingPathComponent("mix.wav")
  try audio.write(to: wave)
  try archive(score, to: try eltronProjects().appendingPathComponent(id + ".tempu"))
  try runEltronTool("publish_editor_mix.py", arguments: [id, wave.path])
}

import AVFoundation
import Foundation

final class EltronLibrary {
  private let player = AVPlayer()
  private var playing = false

  private func endpoint(_ path: String, query: [URLQueryItem] = []) throws -> URL {
    var parts = URLComponents()
    parts.scheme = "http"
    parts.host = "127.0.0.1"
    parts.port = UserDefaults.standard.object(forKey: "EltronLibraryPort") as? Int ?? 9482
    parts.path = "/library/v1" + path
    if !query.isEmpty { parts.queryItems = query }
    guard let url = parts.url else { throw Issue("Check the Eltron Library port.") }
    return url
  }

  private func trackID(_ id: String) throws -> String {
    guard let uuid = UUID(uuidString: id) else { throw Issue("Invalid library track.") }
    return uuid.uuidString.lowercased()
  }

  private func json(_ url: URL) async throws -> Dict {
    let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
    let (data, response) = try await URLSession.shared.data(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200,
          let body = try JSONSerialization.jsonObject(with: data) as? Dict else {
      throw Issue("The local Track Library could not complete the request.")
    }
    return body
  }

  private func mixURL(_ id: String, saved: Bool) throws -> URL {
    guard isEltronMixID(id) else { throw Issue("Invalid Eltron mix.") }
    let folder = try eltronRoot().appendingPathComponent("web/mixes", isDirectory: true)
    return folder.appendingPathComponent(saved ? "edits/\(id).m4a" : "v1/\(id)/mix.m4a")
  }

  private func mixes() throws -> [Dict] {
    let manifest = try eltronRoot().appendingPathComponent("web/mixes/v1/previews.json")
    guard let catalog = try JSONSerialization.jsonObject(with: Data(contentsOf: manifest)) as? Dict,
          let items = catalog["items"] as? [Dict] else { throw Issue("No mix previews are available.") }
    return try items.compactMap { item in
      guard let id = item["id"] as? String, isEltronMixID(id), let title = item["title"] as? String else {
        return nil
      }
      let saved = try mixURL(id, saved: true)
      var row: Dict = ["id": id, "title": title, "saved": fm.fileExists(atPath: saved.path)]
      for key in ["bpm", "key", "duration"] { row[key] = item[key] }
      return row
    }
  }

  private func tracks(search: String, offset: Int) async throws -> Dict {
    let url = try endpoint("/assets", query: [
      URLQueryItem(name: "q", value: String(search.prefix(200))),
      URLQueryItem(name: "limit", value: "25"),
      URLQueryItem(name: "offset", value: String(max(0, min(offset, 100_000))))
    ])
    let catalog = try await json(url)
    let fields = ["assetId", "title", "artist", "bpm", "key", "duration", "playable", "issue"]
    let items = (catalog["items"] as? [Dict] ?? []).map { item in item.filter { fields.contains($0.key) } }
    return ["items": items, "total": catalog["total"] as? Int ?? items.count]
  }

  private func trackImport(_ value: String) async throws -> Dict {
    let id = try trackID(value)
    let item = try await json(endpoint("/assets/\(id)"))
    guard item["playable"] as? Bool == true else { throw Issue("This track is unavailable for import.") }
    if let duration = item["duration"] as? Double, duration > 900 {
      throw Issue("Choose a track under 15 minutes.")
    }
    let request = URLRequest(url: try endpoint("/assets/\(id)/audio"), timeoutInterval: 30)
    let (download, response) = try await URLSession.shared.download(for: request)
    defer { try? fm.removeItem(at: download) }
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Issue("Could not download the track.") }
    var ref = try importAudio(download)
    ref["name"] = String((item["title"] as? String ?? "Library track").prefix(128))
    return ref
  }

  private func playback() throws -> Dict {
    let current = player.currentTime().seconds
    let duration = player.currentItem?.duration.seconds ?? 0
    if player.currentItem?.status == .failed {
      stop()
      throw Issue("This recording could not be played.")
    }
    if current.isFinite, duration.isFinite, duration > 0, current >= duration - 0.02 { playing = false }
    return ["playing": playing, "current": current.isFinite ? current : 0,
            "duration": duration.isFinite ? duration : 0]
  }

  func stop() {
    player.pause()
    player.replaceCurrentItem(with: nil)
    playing = false
  }

  func handle(_ operation: String, value: String, options: Dict, reply: @escaping (Any?, String?) -> Void) {
    // Fetching and converting track audio happens away from the UI thread.
    if operation == "eltronLibraryTracks" || operation == "eltronLibraryImport" {
      Task.detached {
        do {
          let data = try await operation == "eltronLibraryTracks"
            ? self.tracks(search: value, offset: options["offset"] as? Int ?? 0)
            : self.trackImport(value)
          await MainActor.run { reply(data, nil) }
        } catch {
          let message = (error as? URLError).map { _ in "The local Track Library is unavailable." }
            ?? error.localizedDescription
          await MainActor.run { reply(nil, message) }
        }
      }
      return
    }
    do {
      switch operation {
      case "eltronLibraryMixes": reply(try mixes(), nil); return
      case "eltronLibraryPlay":
        let url: URL
        switch options["kind"] as? String {
        case "saved", "original":
          url = try mixURL(value, saved: options["kind"] as? String == "saved")
          guard fm.fileExists(atPath: url.path) else { throw Issue("This mix version is unavailable.") }
        case "track": url = try endpoint("/assets/\(trackID(value))/audio")
        default: throw Issue("Choose a library recording.")
        }
        player.replaceCurrentItem(with: AVPlayerItem(url: url))
        player.play()
        playing = true
      case "eltronLibraryToggle":
        if playing { player.pause() } else {
          if let duration = player.currentItem?.duration.seconds, player.currentTime().seconds >= duration - 0.02 {
            player.seek(to: .zero)
          }
          player.play()
        }
        playing.toggle()
      case "eltronLibrarySeek":
        if let duration = player.currentItem?.duration.seconds, duration.isFinite,
           let seconds = Double(value), seconds.isFinite {
          player.seek(to: CMTime(seconds: max(0, min(duration, seconds)), preferredTimescale: 600))
        }
      case "eltronLibraryStop": stop()
      case "eltronLibraryState": break
      default: throw Issue("Unknown library action.")
      }
      reply(try playback(), nil)
    } catch { reply(nil, error.localizedDescription) }
  }
}

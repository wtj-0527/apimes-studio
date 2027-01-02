import Foundation

// swiftc ShareDirectory.swift tests/ShareDirectoryChecks.swift -o /tmp/share-directory-checks
@main struct ShareDirectoryChecks {
  static func main() throws {
    let home = String(repeating: "a", count: 64)
    let side = String(repeating: "b", count: 64)
    let other = String(repeating: "c", count: 64)
    func row(_ key: String, _ group: String?, _ isHome: Bool) -> [String: Any] {
      var result: [String: Any] = [
        "key": key, "title": "Review", "bot": "Dev", "home": isHome,
        "fresh": false, "closed": false, "worker": false, "disabled": false
      ]
      if let group {
        result["group"] = group
        result["observed"] = 1_000
        result["state"] = "working"
        result["agent"] = "codex"
      }
      return result
    }
    func read(_ rows: [[String: Any]]) throws -> ShareDirectory {
      let host: [String: Any] = ["id": "pc", "name": "Studio", "updated": 1_000, "rows": rows]
      return try ShareDirectory.decode(JSONSerialization.data(withJSONObject: ["version": 2, "hosts": [host]]))
    }
    let twin = "bbbbbbdd" + String(repeating: "b", count: 56)
    let twins = try read([row(home, "one", true), row(side, "one", false), row(twin, "one", false)])
    let chosen = ShareIntent(key: twin, hostId: "pc", project: nil)
    precondition(twins.find(chosen)?.hint == "#BBBBBBDD")
    precondition(twins.hosts[0].rows[1].hint == "#BBBBBBBB")
    let filtered = twins.hosts[0].rows.filter { $0.hint == "#BBBBBBDD" }
    precondition(twins.hosts[0].children(of: twins.hosts[0].rows[0], in: filtered).first?.key == twin)
    let reordered = try read([row(home, "one", true), row(twin, "one", false), row(side, "one", false)])
    precondition(reordered.find(chosen)?.hint == twins.find(chosen)?.hint)
    var first = ShareIntent(key: home, hostId: "pc", project: nil)
    first.initialHome = true
    let encoded = try JSONEncoder().encode(first)
    let decoded = try JSONDecoder().decode(ShareIntent.self, from: encoded)
    precondition(decoded.initialHome == true && twins.find(decoded)?.home == true)
    let old = try read([row(home, nil, true), row(side, nil, false)]).hosts[0]
    precondition(old.children(of: old.rows[0], in: old.rows).isEmpty)
    let directory = try read([row(home, "one", true), row(side, "one", false), row(other, "two", false)])
    let pc = directory.hosts[0]
    precondition(pc.children(of: pc.rows[0], in: pc.rows).map(\.key) == [side])
    precondition(pc.rows[1].recentState(at: Date(timeIntervalSince1970: 2)) == "working")
    precondition(pc.rows[1].recentState(at: Date(timeIntervalSince1970: 31)) == nil)
    precondition(directory.find(ShareIntent(key: side, hostId: "elsewhere", project: nil)) == nil)
    precondition(directory.find(ShareIntent(key: side, hostId: "pc", project: nil))?.agent == "codex")
  }
}

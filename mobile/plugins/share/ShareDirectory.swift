import Foundation

struct Destination: Codable, Identifiable {
  let hostId: String
  let computer: String
  let worktreeId: String
  let executionHost: String?
  let sessionId: String
  let title: String
  let used: Double
  var id: [String] { [hostId, executionHost ?? "", worktreeId, sessionId] }
}

struct ShareIntent: Codable, Equatable {
  let key: String
  let hostId: String
  let project: String?
  var initialHome: Bool?
}

struct ShareRow: Decodable, Identifiable {
  let key: String
  let project: String?
  let title: String
  let bot: String?
  let group: String?
  let server: String?
  var hint: String?
  let agent: String?
  let state: String?
  let observed: Double?
  let failed: Bool?

  func recentState(at date: Date) -> String? {
    guard !closed, let observed else { return nil }
    let age = date.timeIntervalSince1970 * 1000 - observed
    return (0..<30000).contains(age) ? state : nil
  }
  let repo: String?
  let workspace: String?
  let home: Bool
  let fresh: Bool
  let closed: Bool
  let worker: Bool
  let disabled: Bool
  let mascot: String?
  let color: String?
  let icon: String?
  var id: String { key }
}

struct ShareComputer: Decodable, Identifiable {
  let id: String
  let name: String
  let displayIndex: Int?
  let updated: Double
  var rows: [ShareRow]

  // Cached v2 directories can predate the shared branch hints.
  mutating func restoreHints() {
    let branches = rows.indices.filter { !rows[$0].home && rows[$0].bot != nil }
    let groups = Dictionary(grouping: branches) { index in
      let row = rows[index]
      return [row.group ?? row.bot ?? "", row.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()]
    }
    for indices in groups.values where indices.count > 1 {
      var length = 6
      while length < 64 && Set(indices.map { rows[$0].key.prefix(length) }).count < indices.count {
        length += 2
      }
      for i in indices where rows[i].hint == nil {
        rows[i].hint = "#" + rows[i].key.prefix(length).uppercased()
      }
    }
  }

  func children(of home: ShareRow, in matches: [ShareRow]) -> [ShareRow] {
    guard home.home, let group = home.group else { return [] }
    return matches.filter { !$0.home && $0.bot != nil && $0.group == group }
  }
}

struct ShareDirectory: Decodable {
  let version: Int
  var hosts: [ShareComputer]

  var displayHosts: [ShareComputer] {
    hosts.sorted { ($0.displayIndex ?? Int.max) < ($1.displayIndex ?? Int.max) }
  }

  static func decode(_ data: Data) throws -> ShareDirectory {
    guard data.count <= 1_048_576 else { throw CocoaError(.fileReadTooLarge) }
    var directory = try JSONDecoder().decode(Self.self, from: data)
    guard directory.version == 2,
          directory.hosts.allSatisfy({ $0.rows.allSatisfy { $0.key.count == 64 } })
    else { throw CocoaError(.fileReadCorruptFile) }
    for index in directory.hosts.indices {
      directory.hosts[index].restoreHints()
    }
    return directory
  }

  static func legacy(_ data: Data) throws -> [Destination] {
    try JSONDecoder().decode([Destination].self, from: data).sorted { $0.used > $1.used }
  }

  func find(_ intent: ShareIntent) -> ShareRow? {
    hosts.first { $0.id == intent.hostId }?.rows.first { $0.key == intent.key && !$0.disabled }
  }
}

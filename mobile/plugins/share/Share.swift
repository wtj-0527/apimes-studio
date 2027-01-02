import SwiftUI
import UniformTypeIdentifiers
import ImageIO

private let labels: [String: String] = {
  guard let url = Bundle.main.url(forResource: "ShareLabels", withExtension: "json"),
        let data = try? Data(contentsOf: url),
        let catalogs = try? JSONDecoder().decode([String: [String: String]].self, from: data) else { return [:] }
  let preferred = Bundle.preferredLocalizations(from: Array(catalogs.keys)).first ?? "en"
  return catalogs[preferred] ?? catalogs["en"] ?? [:]
}()

private func label(_ key: String) -> String {
  labels[key] ?? key
}

private struct Item: Codable, Identifiable {
  var key: String = UUID().uuidString
  var name: String?
  var mime: String?
  var size: Int?
  var text: String?
  var error: String?
  var id: String { key }
  var reason: String {
    switch error {
    case "size": return label("errorSize")
    case "total": return label("errorTotal")
    case "space": return label("errorSpace")
    case "count": return label("errorCount")
    case "images": return label("errorImages")
    case "text": return label("errorText")
    case "type": return label("errorType")
    default: return label("errorRead")
    }
  }
}

private struct Batch: Codable {
  var id = UUID().uuidString
  var presentation = "new"
  var created = Date().timeIntervalSince1970 * 1000
  var items = [Item]()
  var note = ""
  var target: Destination?
  var intent: ShareIntent?
}

private func inbox() throws -> URL {
  guard let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.apimes.studio.share") else {
    throw CocoaError(.fileNoSuchFile)
  }
  var root = group.appendingPathComponent("incoming", isDirectory: true)
  try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
  var flags = URLResourceValues()
  flags.isExcludedFromBackup = true
  try root.setResourceValues(flags)
  return root
}

private struct Claim: Decodable { let presentation: String? }

private struct DirectoryRead {
  var snapshot: ShareDirectory?
  var legacy = [Destination]()
  var failed = false

  static func read() -> Self {
    do {
      let root = try inbox()
      let url = root.appendingPathComponent("picker-v2.json")
      do {
        return Self(snapshot: try ShareDirectory.decode(Data(contentsOf: url)))
      } catch CocoaError.fileReadNoSuchFile {
        do {
          return Self(legacy: try ShareDirectory.legacy(Data(contentsOf: root.appendingPathComponent("index.json"))))
        } catch CocoaError.fileReadNoSuchFile { return Self() }
      }
    } catch {
      NSLog("[share] directory read failed (%ld)", (error as NSError).code)
      return Self(failed: true)
    }
  }
}

private func sharedFileName(_ value: String) -> String {
  String(value.split(omittingEmptySubsequences: false, whereSeparator: { $0 == "/" || $0 == "\\" }).last ?? "")
}

private func receiveFile(_ provider: NSItemProvider, _ identifier: String, _ dir: URL, _ remaining: Int) async -> Item {
  let suggested = provider.suggestedName.map(sharedFileName)
  return await withCheckedContinuation { continuation in
    provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, _ in
      var item = Item(name: suggested ?? "File")
      defer { continuation.resume(returning: item) }
      do {
        guard let url else { throw CocoaError(.fileReadUnknown) }
        let info = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
        let name = suggested ?? sharedFileName(url.lastPathComponent)
        let ext = url.pathExtension.lowercased()
        item.name = !ext.isEmpty && (name as NSString).pathExtension.isEmpty ? name + "." + ext : name
        guard info.isRegularFile == true, info.isSymbolicLink != true,
              !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              name != ".", name != "..", !name.contains("\0") else {
          item.error = "type"
          return
        }
        let type = UTType(filenameExtension: ext)
        item.mime = type?.preferredMIMEType ?? "application/octet-stream"
        let image = type?.conforms(to: .image) == true
        let maxSize = image ? Limits.imageBytes : Limits.fileBytes
        let limit = min(maxSize, remaining)
        let free = try dir.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity ?? 0
        guard free > (info.fileSize ?? 0) + 65536 else { item.error = "space"; return }
        let reason = (info.fileSize ?? 0) > maxSize ? (image ? "images" : "size") : "total"
        guard (info.fileSize ?? 0) <= limit else { item.error = reason; return }
        let file = dir.appendingPathComponent(item.key)
        let input = try FileHandle(forReadingFrom: url)
        defer { try? input.close() }
        try Data().write(to: file, options: .completeFileProtection)
        let output = try FileHandle(forWritingTo: file)
        defer { try? output.close() }
        var size = 0
        while let bytes = try input.read(upToCount: 65536), !bytes.isEmpty {
          size += bytes.count
          guard size <= limit else { item.error = reason; return }
          try output.write(contentsOf: bytes)
        }
        if let expected = info.fileSize, size != expected { item.error = "read"; return }
        item.size = size
      } catch { item.error = "read" }
    }
  }
}

private func receive(_ provider: NSItemProvider, _ dir: URL, _ remaining: Int) async -> Item {
  if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) &&
      !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
    if let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL,
       !url.isFileURL { return Item(text: url.absoluteString) }
  }
  if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
      provider.suggestedName == nil,
      let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
    return text.utf8.count <= 65536 ? Item(text: text) : Item(name: "Text", error: "text")
  }
  guard let type = provider.registeredTypeIdentifiers.first(where: { $0 != UTType.fileURL.identifier })
      ?? provider.registeredTypeIdentifiers.first else { return Item(error: "read") }
  return await receiveFile(provider, type, dir, remaining)
}

private func thumbnail(_ url: URL) -> UIImage? {
  guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
        let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceThumbnailMaxPixelSize: 160
        ] as CFDictionary) else { return nil }
  return UIImage(cgImage: image)
}

@MainActor private final class ShareState: ObservableObject {
  @Published var batch = Batch()
  @Published var directoryRead = DirectoryRead.read()
  var targets: [Destination] { directoryRead.legacy }
  var computers: [ShareComputer] { directoryRead.snapshot?.hosts ?? [] }
  var displayComputers: [ShareComputer] { directoryRead.snapshot?.displayHosts ?? [] }
  var hasRows: Bool { !targets.isEmpty || computers.contains { !$0.rows.isEmpty } }
  func displayName(_ computer: ShareComputer) -> String {
    guard computers.contains(where: { $0.name == computer.name && $0.id != computer.id }),
          let index = computers.firstIndex(where: { $0.id == computer.id }) else { return computer.name }
    return computer.name + " (\(index + 1))"
  }
  var chosen: ShareRow? { batch.intent.flatMap { directoryRead.snapshot?.find($0) } }
  @Published var selected: Destination?
  @Published var ready = false
  @Published var status = ""
  @Published var saved = false
  @Published var opening = false
  @Published var refused = false
  var directory: URL?
  weak var context: NSExtensionContext?
  var launch: ((@escaping @MainActor (Bool) -> Void) -> Void)?
  private(set) var staged = false
  private var attempt = 0

  func load(_ context: NSExtensionContext) async {
    self.context = context
    selected = targets.first
    for computer in computers {
      if let row = computer.rows.first(where: { $0.home && !$0.disabled && !$0.worker }) {
        batch.intent = ShareIntent(key: row.key, hostId: computer.id, project: row.project)
        break
      }
    }
    do {
      let dir = try inbox().appendingPathComponent(batch.id, isDirectory: true)
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      directory = dir
      var imageBytes = 0
      var remaining = Limits.batchBytes
      for input in context.inputItems.compactMap({ $0 as? NSExtensionItem }) {
        for provider in input.attachments ?? [] {
          if Task.isCancelled { return }
          var item = batch.items.count >= Limits.items
            ? Item(name: provider.suggestedName.map(sharedFileName) ?? "File", error: "count")
            : await receive(provider, dir, remaining)
          if item.mime?.hasPrefix("image/") == true, item.error == nil {
            let total = imageBytes + (item.size ?? 0)
            if total > Limits.imageTotalBytes { item.error = "images" } else { imageBytes = total }
          }
          if item.error == nil { remaining -= item.size ?? 0 }
          else { try? FileManager.default.removeItem(at: dir.appendingPathComponent(item.key)) }
          batch.items.append(item)
        }
        if let text = input.attributedContentText?.string, !text.isEmpty,
           !batch.items.contains(where: { $0.text == text }) {
          batch.items.append(Item(text: text, error: batch.items.count >= Limits.items ? "count" : (text.utf8.count > 65536 ? "text" : nil)))
        }
      }
      if Task.isCancelled { return }
      if batch.items.isEmpty { batch.items.append(Item(error: "read")) }
      ready = true
    } catch {
      NSLog("[share] staging failed (%ld)", (error as NSError).code)
      status = label("saveError")
      refused = true
    }
  }

  var usable: [Item] { batch.items.filter { $0.error == nil } }

  // Returns false once the app has taken the batch: writing it again would import the share twice.
  private func stage(_ value: Batch) throws -> Bool {
    guard let directory else { throw CocoaError(.fileNoSuchFile) }
    let file = directory.appendingPathComponent("batch.json")
    if staged {
      guard FileManager.default.fileExists(atPath: file.path) else { return false }
      let claim = try JSONDecoder().decode(Claim.self, from: Data(contentsOf: file))
      if claim.presentation != "new" { return false }
    }
    if value.items.allSatisfy({ $0.error != nil }) {
      if staged { try FileManager.default.removeItem(at: file) }
      staged = false
      return true
    }
    try JSONEncoder().encode(value).write(to: file, options: [.atomic, .completeFileProtection])
    staged = true
    return true
  }

  func remove(_ item: Item) {
    let previous = batch.items
    batch.items.removeAll { $0.id == item.id }
    guard let directory else { return }
    do {
      if staged {
        var value = batch
        value.intent = nil
        guard try stage(value) else { return }
      }
      try? FileManager.default.removeItem(at: directory.appendingPathComponent(item.key))
    } catch {
      NSLog("[share] staging failed (%ld)", (error as NSError).code)
      batch.items = previous
      status = label("saveError")
    }
  }

  // The app asks where to send it, so the choice made here by default is left out.
  func openAutomatically() {
    guard ready, !opening, !refused else { return }
    guard !usable.isEmpty else { refused = true; return }
    var value = batch
    value.intent = nil
    open(value)
  }

  private func open(_ value: Batch) {
    do { _ = try stage(value) } catch {
      NSLog("[share] staging failed (%ld)", (error as NSError).code)
      status = label("saveError")
      refused = true
      return
    }
    guard let launch else { return refuse() }
    opening = true
    attempt += 1
    let current = attempt
    launch { [weak self] opened in
      guard let self else { return }
      if opened { self.context?.completeRequest(returningItems: nil) }
      else if self.opening, self.attempt == current { self.refuse() }
    }
    Task { [weak self] in
      try? await Task.sleep(nanoseconds: 3_000_000_000)
      guard let self, self.opening, self.attempt == current else { return }
      self.refuse()
    }
  }

  private func refuse() {
    NSLog("[share] app open refused")
    opening = false
    guard refused else {
      refused = true
      status = label("openFailed")
      return
    }
    saved = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.3) { self.context?.completeRequest(returningItems: nil) }
  }

  func save() {
    guard ready, !saved, !opening else { return }
    let read = DirectoryRead.read()
    if let intent = batch.intent, read.snapshot?.find(intent) == nil {
      directoryRead = read
      batch.intent = nil
      status = label(read.failed ? "listError" : "reselect")
      return
    }
    let current = read.legacy
    if let selected, !current.contains(where: { $0.id == selected.id }) {
      directoryRead = read
      self.selected = nil
      status = label("changed")
      return
    }
    batch.target = selected
    var valid = batch
    valid.items = usable
    if chosen?.home == true { valid.intent?.initialHome = true }
    open(valid)
  }
}

private struct ShareView: View {
  @ObservedObject var state: ShareState
  @State private var query = ""
  @State private var expanded = Set<String>()
  let cancel: () -> Void
  var filtered: [Destination] {
    state.targets.filter { query.isEmpty || $0.computer.localizedCaseInsensitiveContains(query) || $0.title.localizedCaseInsensitiveContains(query) }
  }

  @ViewBuilder func preview(_ item: Item) -> some View {
    HStack {
      if let text = item.text { Text(text).lineLimit(3).frame(maxWidth: 270) }
      else if item.mime?.hasPrefix("image/") == true, let dir = state.directory,
              let image = thumbnail(dir.appendingPathComponent(item.key)) {
        Image(uiImage: image).resizable().scaledToFill().frame(width: 58, height: 58).clipped()
      } else {
        Image(systemName: "doc")
        VStack(alignment: .leading) {
          Text(item.name ?? "File").lineLimit(1).truncationMode(.middle)
          Text(ByteCountFormatter.string(fromByteCount: Int64(item.size ?? 0), countStyle: .file)).font(.caption).foregroundStyle(.secondary)
        }.frame(width: 168, alignment: .leading)
      }
    }.clipShape(RoundedRectangle(cornerRadius: 12))
      .overlay(alignment: .topTrailing) {
        Button { state.remove(item) } label: {
          Image(systemName: "xmark").font(.caption2.bold()).frame(width: 20, height: 20)
            .background(Color(uiColor: .systemBackground), in: Circle())
        }.buttonStyle(.plain).foregroundStyle(.primary).offset(x: 5, y: -5)
      }.padding(6)
  }

  var body: some View {
    VStack(spacing: 12) {
      Text(label("title")).font(.headline).frame(maxWidth: .infinity)
        .overlay(alignment: .trailing) {
          if !state.saved && !state.opening { Button(action: cancel) { Image(systemName: "xmark").foregroundStyle(.primary) }.buttonStyle(.plain) }
        }
      if state.saved {
        Spacer()
        Image(systemName: "checkmark.circle").font(.largeTitle)
        Text(label("saved")).font(.headline)
        Text(label("continue")).foregroundStyle(.secondary)
        Spacer()
      } else if !state.refused || state.opening {
        Spacer()
        ProgressView()
        Text(label("opening")).foregroundStyle(.secondary)
        Spacer()
      } else {
        if !state.status.isEmpty { Text(state.status).foregroundStyle(.red) }
        ScrollView(.horizontal, showsIndicators: false) {
          HStack { ForEach(state.batch.items.filter { $0.error == nil }) { preview($0) } }
        }.fixedSize(horizontal: false, vertical: true)
        if state.hasRows {
          HStack {
            Image(systemName: "magnifyingglass")
            TextField(label("search"), text: $query)
              .onChange(of: query) { value in
                if !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                  state.batch.intent = nil
                  state.selected = nil
                }
              }
          }.padding(10).background(.quaternary, in: RoundedRectangle(cornerRadius: 12))
        }
        ScrollView {
          VStack(alignment: .leading, spacing: 12) {
            ForEach(state.batch.items.filter { $0.error != nil }) { item in
              HStack {
                Text((item.name ?? "") + " · " + item.reason).font(.footnote)
                Spacer()
                Button { state.remove(item) } label: { Image(systemName: "xmark") }.buttonStyle(.plain).foregroundStyle(.primary)
              }
            }
            if !state.hasRows {
              VStack(spacing: 12) {
                Image(systemName: "desktopcomputer").font(.title)
                Text(label(emptyText)).multilineTextAlignment(.center)
              }.foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.vertical, 40)
            }
            ForEach(state.displayComputers.filter { !$0.rows.isEmpty }) { computer in
              computerRows(computer)
            }
            ForEach(filtered.reduce(into: [String]()) { if !$0.contains($1.hostId) { $0.append($1.hostId) } }, id: \.self) { host in
              let rows = filtered.filter { $0.hostId == host }
              Label(rows.first?.computer ?? "", systemImage: "desktopcomputer").font(.footnote).foregroundStyle(.secondary)
              VStack(spacing: 0) {
                ForEach(rows) { row in
                  Button { state.selected = row } label: {
                    HStack {
                      Text(row.title).lineLimit(1).truncationMode(.middle)
                      Spacer()
                      if state.selected?.id == row.id { Image(systemName: "checkmark") }
                    }.padding(.horizontal).frame(minHeight: 48).contentShape(Rectangle())
                  }.buttonStyle(.plain)
                  if row.id != rows.last?.id { Divider().padding(.leading) }
                }
              }.background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16))
            }
          }.frame(maxWidth: .infinity, alignment: .leading)
        }
        if let chosen = state.chosen, let intent = state.batch.intent {
          let name = state.computers.first { $0.id == intent.hostId }.map { state.displayName($0) }
          HStack {
            if let hint = chosen.hint { Text(hint).fixedSize() }
            Text([name, chosen.server, chosen.bot ?? chosen.repo, chosen.home ? label("home") : rowTitle(chosen)].compactMap { $0 }.joined(separator: " · "))
              .lineLimit(3).frame(maxWidth: .infinity, alignment: .leading)
          }.font(.footnote)
        } else if let selected = state.selected {
          Text(selected.computer + " · " + selected.title).font(.footnote).lineLimit(1)
        }
        TextField(label("addNote"), text: $state.batch.note)
          .padding(12).background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 24))
        Button { state.save() } label: {
          Text(state.chosen == nil && state.selected == nil ? label("open") : label("addToDraft"))
            .font(.headline).frame(maxWidth: .infinity, minHeight: 48)
            .foregroundStyle(Color(uiColor: .systemBackground))
            .background(Color.primary, in: RoundedRectangle(cornerRadius: 12))
        }.disabled(!state.ready || state.usable.isEmpty || (state.hasRows && state.chosen == nil && state.selected == nil && !query.isEmpty))
      }
    }.padding().background(Color(uiColor: .systemGroupedBackground))
  }
}

final class ShareController: UIViewController {
  private let state = ShareState()
  private var loading: Task<Void, Never>?
  private var appeared = false
  override func viewDidLoad() {
    super.viewDidLoad()
    preferredContentSize = CGSize(width: 390, height: 760)
    let host = UIHostingController(rootView: ShareView(state: state) { [weak self] in
      self?.loading?.cancel()
      if self?.state.staged == true {
        self?.extensionContext?.completeRequest(returningItems: nil)
        return
      }
      if let directory = self?.state.directory { try? FileManager.default.removeItem(at: directory) }
      self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
    })
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
    state.launch = { [weak self] done in self?.openApp(done) ?? done(false) }
    if let context = extensionContext {
      loading = Task {
        await state.load(context)
        if appeared { state.openAutomatically() }
      }
    }
  }

  // The responder chain only reaches the application once the view is on screen.
  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    appeared = true
    state.openAutomatically()
  }

  // Apple gives share extensions no supported way to open their app, so a refusal must stay harmless.
  private func openApp(_ done: @escaping @MainActor (Bool) -> Void) {
    var responder: UIResponder? = self
    while let current = responder {
      if let application = current as? UIApplication, let url = URL(string: "apimes-studio://incoming-share") {
        application.open(url, options: [:]) { done($0) }
        return
      }
      responder = current.next
    }
    done(false)
  }
}

private let agentAliases = ["claude-agent-teams": "claude", "opencode2": "opencode",
                            "qoder-cn": "qoder", "deepseek": "dsh", "dsb": "dsh"]

private extension ShareView {
  var emptyText: String {
    if state.directoryRead.failed { return "listError" }
    guard state.directoryRead.snapshot != nil else { return "sync" }
    return state.computers.isEmpty ? "noComputer" : "waiting"
  }

  func rowTitle(_ row: ShareRow) -> String { row.fresh ? label("newChat") : row.title }

  func matches(_ row: ShareRow, _ name: String) -> Bool {
    if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return !row.worker }
    let fields = [name, row.hint, row.server, rowTitle(row), row.home ? label("home") : nil, row.bot, row.repo, row.workspace, row.worker ? label("worker") : nil]
    return fields.compactMap { $0 }.contains { $0.localizedCaseInsensitiveContains(query) }
  }

  func heading(_ text: String) -> some View {
    Text(text).font(.subheadline.weight(.medium)).foregroundStyle(.secondary).padding(.vertical, 8)
  }

  func fold(_ id: String, _ title: String, _ icon: String) -> some View {
    Button {
      if !expanded.insert(id).inserted { expanded.remove(id) }
    } label: {
      HStack(spacing: 12) {
        Image(systemName: icon).frame(width: 40).foregroundStyle(.secondary)
        Text(title).lineLimit(1)
        Spacer()
        Image(systemName: expanded.contains(id) || !query.isEmpty ? "chevron.down" : "chevron.right")
          .font(.footnote).foregroundStyle(.secondary)
      }.padding(.horizontal).frame(minHeight: 48).contentShape(Rectangle())
    }.buttonStyle(.plain)
  }

  @ViewBuilder func face(_ row: ShareRow) -> some View {
    let rgb = UInt32(String((row.color ?? "").dropFirst()), radix: 16) ?? 0xb3dbf4
    ZStack {
      Color(red: Double(rgb >> 16) / 255, green: Double(rgb >> 8 & 255) / 255, blue: Double(rgb & 255) / 255)
      if let mascot = row.mascot, let image = UIImage(named: mascot + ".webp") {
        Image(uiImage: image).resizable().scaledToFit()
      } else { Text(String(row.title.prefix(1))).foregroundStyle(.black) }
    }.frame(width: 32, height: 32).clipShape(Circle())
  }

  @ViewBuilder func chatMark(_ row: ShareRow) -> some View {
    ZStack(alignment: .bottomTrailing) {
      Group {
        if row.home { face(row).scaleEffect(18.0 / 32) }
        else if let agent = row.agent {
          if let image = UIImage(named: "agent-" + (agentAliases[agent] ?? agent)) {
            Image(uiImage: image).resizable().scaledToFit()
          } else {
            Text(String(agent.prefix(1)).uppercased()).font(.caption.bold())
              .frame(width: 18, height: 18).background(.quaternary, in: RoundedRectangle(cornerRadius: 4))
          }
        } else { Image(systemName: "terminal").foregroundStyle(.secondary) }
      }.frame(width: 18, height: 18)
      if row.state != nil {
        TimelineView(.periodic(from: .now, by: 2)) { context in
          if let state = row.recentState(at: context.date) {
            Group {
              switch state {
              case "working": Text("⠸").foregroundStyle(.orange)
              case "monitoring": Image(systemName: "waveform.path.ecg")
              case "waiting", "blocked", "permission": Image(systemName: "questionmark.circle").foregroundStyle(.orange)
              case "done": Circle().fill(.green).padding(2)
              case "failed": Circle().fill(.red).padding(2)
              default: EmptyView()
              }
            }.font(.system(size: 10)).frame(width: 10, height: 10).padding(2)
              .background(Color(uiColor: .systemGroupedBackground), in: Circle()).offset(x: 6, y: 5)
          }
        }
      }
    }
  }

  @ViewBuilder func botRows(_ home: ShareRow, _ computer: ShareComputer, _ rows: [ShareRow]) -> some View {
    let children = computer.children(of: home, in: rows)
    let open = home.group != nil && (expanded.contains(home.key) || !query.isEmpty)
    if matches(home, computer.name) || !children.isEmpty {
      let layout = home.failed == true
        ? AnyLayout(VStackLayout(alignment: .trailing, spacing: 0))
        : AnyLayout(HStackLayout(spacing: 4))
      layout {
        leaf(home, computer.id, hideCheck: open)
        if home.group != nil {
          Button {
            if home.failed == true {
              state.directoryRead = DirectoryRead.read()
              let intent = ShareIntent(key: home.key, hostId: computer.id, project: nil)
              let refreshed = state.directoryRead.snapshot?.find(intent)
              state.status = refreshed == nil || refreshed?.failed == true ? label("sync") : ""
              expanded.insert(home.key)
            } else if !expanded.insert(home.key).inserted { expanded.remove(home.key) }
          } label: {
            HStack(spacing: 4) {
              Text(home.failed == true ? label("retryBranches") : label("branches").replacingOccurrences(of: "{{count}}", with: String(children.count)))
              if home.failed != true { Image(systemName: open ? "chevron.down" : "chevron.right") }
            }.font(.footnote).foregroundStyle(.secondary).padding(.trailing, 8)
              .frame(minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.plain).disabled(!query.isEmpty && home.failed != true)
        }
      }
      if open {
        leaf(home, computer.id, nested: true)
        ForEach(children) { leaf($0, computer.id, nested: true) }
      }
    }
  }

  func leaf(_ row: ShareRow, _ host: String, nested: Bool = false, hideCheck: Bool = false) -> some View {
    let subtitle = [row.hint, row.worker ? label("worker") : nil, nested ? nil : row.home ? row.server : row.bot ?? row.workspace,
                    row.closed ? label("closed") : nil].compactMap { $0 }.joined(separator: " · ")
    return Button {
      state.status = ""
      state.batch.intent = ShareIntent(key: row.key, hostId: host, project: row.project)
    } label: {
      HStack(spacing: 12) {
        Group {
          if nested { chatMark(row) }
          else if row.home { face(row) }
          else { Image(systemName: row.fresh ? "plus" : "message").foregroundStyle(.secondary) }
        }.frame(width: 40)
        VStack(alignment: .leading, spacing: 2) {
          Text(nested && row.home ? label("home") : rowTitle(row)).lineLimit(nested ? 3 : 2)
          if !subtitle.isEmpty && !row.fresh { Text(subtitle).font(.footnote).foregroundStyle(.secondary).lineLimit(1) }
        }
        Spacer()
        if !hideCheck && state.batch.intent?.hostId == host && state.batch.intent?.key == row.key { Image(systemName: "checkmark") }
      }.padding(.horizontal).padding(.leading, row.home && !nested ? 0 : 24)
        .frame(minHeight: nested || row.home || row.fresh ? 48 : 56).contentShape(Rectangle())
    }.buttonStyle(.plain).disabled(row.disabled)
  }

  @ViewBuilder func computerRows(_ computer: ShareComputer) -> some View {
    let rows = computer.rows.filter { matches($0, computer.name) }
    let bots = rows.filter { $0.bot != nil }
    let more = bots.filter { !$0.home && $0.group == nil }
    let projects = computer.rows.filter { $0.bot == nil && $0.fresh }
    let key = "more-" + computer.id
    if !rows.isEmpty || query.isEmpty {
      VStack(alignment: .leading, spacing: 0) {
        HStack {
          Label(state.displayName(computer), systemImage: "desktopcomputer").lineLimit(1)
          Spacer()
          if computer.updated > 0 {
            Text(Date(timeIntervalSince1970: computer.updated / 1000), style: .relative)
          }
        }.font(.footnote).foregroundStyle(.secondary).padding(.vertical, 8)
        if !bots.isEmpty || query.isEmpty { heading("Bot") }
        ForEach(computer.rows.filter { $0.home }) { botRows($0, computer, bots) }
        if !more.isEmpty && query.isEmpty { fold(key, label("more"), "message") }
        if expanded.contains(key) || !query.isEmpty {
          ForEach(more) { leaf($0, computer.id) }
        }
        if rows.contains(where: { $0.bot == nil }) || query.isEmpty { heading(label("projects")) }
        ForEach(projects) { project in
          let children = rows.filter { $0.project == project.project }
          if !children.isEmpty {
            let icons = ["Palette": "paintpalette", "Layers": "square.3.layers.3d", "Code2": "chevron.left.forwardslash.chevron.right", "Globe": "globe"]
            fold(project.key, project.title, icons[project.icon ?? ""] ?? "folder")
            if expanded.contains(project.key) || !query.isEmpty {
              ForEach(children) { leaf($0, computer.id) }
            }
          }
        }
      }.font(.body)
    }
  }
}

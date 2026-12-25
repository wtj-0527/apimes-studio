import SwiftUI
import UniformTypeIdentifiers
import ImageIO

private func label(_ zh: String, _ en: String) -> String {
  Locale.preferredLanguages.first?.hasPrefix("zh") == true ? zh : en
}

private struct Destination: Codable, Identifiable {
  let hostId: String
  let computer: String
  let worktreeId: String
  let executionHost: String?
  let sessionId: String
  let title: String
  let used: Double
  var id: [String] { [hostId, executionHost ?? "", worktreeId, sessionId] }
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
    case "size": return label("超过 \(Limits.fileBytes/1000000) MB，未加入", "Over \(Limits.fileBytes/1000000) MB, not added")
    case "total": return label("合计超过 \(Limits.batchBytes/1000000) MB，未加入", "Total exceeds \(Limits.batchBytes/1000000) MB, not added")
    case "space": return label("本机空间不足，未加入", "Not enough storage, not added")
    case "count": return label("超过 20 项，未加入", "Over 20 items, not added")
    case "images": return label("图片超过限制，未加入", "Image limit exceeded, not added")
    case "text": return label("文字太长，未加入", "Text too long, not added")
    case "type": return label("类型不支持，未加入", "Unsupported type, not added")
    default: return label("读取失败，未加入", "Could not read, not added")
    }
  }
}

private struct Batch: Codable {
  var id = UUID().uuidString
  var created = Date().timeIntervalSince1970 * 1000
  var items = [Item]()
  var note = ""
  var target: Destination?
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

private func destinations() -> [Destination] {
  guard let data = try? Data(contentsOf: inbox().appendingPathComponent("index.json")),
        let list = try? JSONDecoder().decode([Destination].self, from: data) else { return [] }
  return list.sorted { $0.used > $1.used }
}

private let allowed = Set("jpg jpeg png gif webp heic heif bmp tif tiff pdf doc docx ppt pptx xls xlsx odt ods odp txt md csv tsv json xml yaml yml rtf zip rar 7z tar gz tgz bz2 xz".split(separator: " ").map(String.init))

private func receiveFile(_ provider: NSItemProvider, _ identifier: String, _ dir: URL, _ remaining: Int) async -> Item {
  let suggested = provider.suggestedName
  return await withCheckedContinuation { continuation in
    provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, _ in
      var item = Item(name: suggested ?? "File")
      defer { continuation.resume(returning: item) }
      do {
        guard let url else { throw CocoaError(.fileReadUnknown) }
        let info = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
        let name = suggested ?? url.lastPathComponent
        let ext = url.pathExtension.lowercased()
        item.name = (name as NSString).pathExtension.isEmpty ? name + "." + ext : name
        guard info.isRegularFile == true, info.isSymbolicLink != true,
              allowed.contains(ext), (item.name! as NSString).pathExtension.lowercased() == ext else {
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
  @Published var targets = destinations()
  @Published var selected: Destination?
  @Published var ready = false
  @Published var status = ""
  @Published var saved = false
  var directory: URL?
  weak var context: NSExtensionContext?

  func load(_ context: NSExtensionContext) async {
    self.context = context
    selected = targets.first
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
            ? Item(name: provider.suggestedName ?? "File", error: "count")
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
      if batch.items.isEmpty { batch.items.append(Item(error: "read")) }
      ready = true
    } catch { status = label("无法保存分享内容", "Unable to save shared items") }
  }

  func remove(_ item: Item) {
    batch.items.removeAll { $0.id == item.id }
    if let directory { try? FileManager.default.removeItem(at: directory.appendingPathComponent(item.key)) }
  }

  func save() {
    guard let directory, ready, !saved else { return }
    let current = destinations()
    if let selected, !current.contains(where: { $0.id == selected.id }) {
      targets = current
      self.selected = current.first
      status = label("聊天已变更，请重新选择", "Chat changed. Choose again.")
      return
    }
    batch.target = selected
    do {
      var valid = batch
      valid.items.removeAll { $0.error != nil }
      try JSONEncoder().encode(valid).write(to: directory.appendingPathComponent("batch.json"),
                                           options: [.atomic, .completeFileProtection])
      saved = true
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.3) { self.context?.completeRequest(returningItems: nil) }
    } catch { status = label("保存失败，请重试", "Could not save. Try again.") }
  }
}

private struct ShareView: View {
  @ObservedObject var state: ShareState
  @State private var query = ""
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
      Button { state.remove(item) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
    }.padding(8).background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16))
  }

  var body: some View {
    VStack(spacing: 12) {
      Text(label("分享到", "Share to")).font(.headline).frame(maxWidth: .infinity)
        .overlay(alignment: .trailing) {
          if !state.saved { Button(action: cancel) { Image(systemName: "xmark").foregroundStyle(.primary) } }
        }
      if state.saved {
        Spacer()
        Image(systemName: "checkmark.circle").font(.largeTitle)
        Text(state.selected == nil ? label("已保存在本机", "Saved on this device") : label("已保存到草稿", "Draft saved")).font(.headline)
        Text(label("下次打开 APIMes 时继续", "Continue next time you open APIMes")).foregroundStyle(.secondary)
        Spacer()
      } else {
        if !state.status.isEmpty { Text(state.status).foregroundStyle(.red) }
        ScrollView(.horizontal, showsIndicators: false) {
          HStack { ForEach(state.batch.items.filter { $0.error == nil }) { preview($0) } }
        }.fixedSize(horizontal: false, vertical: true)
        if !state.ready { ProgressView() }
        if !state.targets.isEmpty {
          HStack {
            Image(systemName: "magnifyingglass")
            TextField(label("搜索聊天或电脑", "Search chats or computers"), text: $query)
          }.padding(10).background(.quaternary, in: RoundedRectangle(cornerRadius: 12))
        }
        ScrollView {
          VStack(alignment: .leading, spacing: 12) {
            ForEach(state.batch.items.filter { $0.error != nil }) { item in
              HStack {
                Text((item.name ?? "") + " · " + item.reason).font(.footnote)
                Spacer()
                Button { state.remove(item) } label: { Image(systemName: "xmark") }
              }
            }
            if state.targets.isEmpty {
              Text(label("请先打开一次 APIMes，连接电脑并进入聊天。", "Open APIMes once, connect a computer and open a chat."))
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
        TextField(label("加一句话（选填）", "Add a note (optional)"), text: $state.batch.note)
          .padding(10).background(.quaternary, in: RoundedRectangle(cornerRadius: 12))
        Button { state.save() } label: {
          Text(state.selected == nil ? label("保存在本机", "Save on device") : label("放进输入框", "Add to draft"))
            .font(.headline).frame(maxWidth: .infinity, minHeight: 48)
            .foregroundStyle(Color(uiColor: .systemBackground))
            .background(Color.primary, in: RoundedRectangle(cornerRadius: 12))
        }.disabled(!state.ready || (!state.targets.isEmpty && state.selected == nil) || !state.batch.items.contains { $0.error == nil })
      }
    }.padding().background(Color(uiColor: .systemGroupedBackground))
      .onChange(of: query) { _ in
        if !filtered.contains(where: { $0.id == state.selected?.id }) { state.selected = filtered.first }
      }
  }
}

final class ShareController: UIViewController {
  private let state = ShareState()
  private var loading: Task<Void, Never>?
  override func viewDidLoad() {
    super.viewDidLoad()
    preferredContentSize = CGSize(width: 390, height: 500)
    let host = UIHostingController(rootView: ShareView(state: state) { [weak self] in
      self?.loading?.cancel()
      if let directory = self?.state.directory { try? FileManager.default.removeItem(at: directory) }
      self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
    })
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
    if let context = extensionContext { loading = Task { await state.load(context) } }
  }
}

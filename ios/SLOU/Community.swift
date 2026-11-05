import PhotosUI
import SwiftUI

// Comunidad: the studio's posts, with likes and comments from clients. Staff
// publish, pin and moderate; any comment can be reported and any person blocked
// (App Review guideline 1.2).

struct Post: Decodable, Identifiable {
    let id: String
    let title: String?
    let body: String
    let pinned: Bool
    let createdAt: String
    var likes: Int
    var comments: Int?
    var liked: Bool
    var images: [String]?
}
struct PostList: Decodable { let posts: [Post] }

struct Comment: Decodable, Identifiable {
    let id: String
    let body: String
    let createdAt: String
    let userId: String
    let author: String
    let hidden: Bool
    let mine: Bool
}
struct PostThread: Decodable { var post: Post; let comments: [Comment] }

struct Report: Decodable, Identifiable {
    let id: String
    let reason: String?
    let commentId: String
    let body: String
    let hidden: Bool
    let author: String
    let postTitle: String?
    let reports: Int
}
struct ReportList: Decodable { let reports: [Report] }

enum When {
    /// "hace 5 min", "ayer", "12 oct".
    static func ago(_ iso: String) -> String {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let d = f.date(from: iso) else { return "" }
        if Date.now.timeIntervalSince(d) < 60 { return "ahora" }
        let r = RelativeDateTimeFormatter(); r.locale = Locale(identifier: "es_MX"); r.unitsStyle = .short
        return Date.now.timeIntervalSince(d) < 6 * 86_400 ? r.localizedString(for: d, relativeTo: .now) : d.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "es_MX")))
    }
}

struct CommunityView: View {
    var staff = false
    @State private var posts: [Post] = []
    @State private var loaded = false
    @State private var composing = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 18) {
                if !staff {
                    Text("SLOU CLUB").font(.tag).foregroundStyle(Color.muted)
                    Text("La práctica nos une.").font(.title.weight(.semibold)).foregroundStyle(Color.ink)
                    Text("Noticias del estudio, ideas para tu práctica y un espacio para conversar.").font(.subheadline).foregroundStyle(Color.muted)
                }
                if loaded && posts.isEmpty {
                    Panel { Text(staff ? "Todavía no hay publicaciones. Escribe la primera." : "Pronto verás aquí noticias, tips y eventos del estudio.").foregroundStyle(Color.bodyText) }
                }
                ForEach($posts) { $p in
                    NavigationLink { PostView(id: p.id, staff: staff) { await load() } } label: { PostCard(post: $p) }
                        .buttonStyle(.plain)
                }
                if let error { Text(error).foregroundStyle(Color.danger) }
            }
            .padding(16)
        }
        .background(Color.page)
        .navigationTitle("Comunidad").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if staff { ToolbarItem(placement: .topBarTrailing) { Button { composing = true } label: { Label("Publicar", systemImage: "square.and.pencil") } } }
        }
        .sheet(isPresented: $composing) { NavigationStack { ComposePost { await load() } } }
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        do { posts = try await API.shared.get("/community/posts", as: PostList.self).posts; error = nil }
        catch { self.error = error.localizedDescription }
        loaded = true
    }
}

struct PostCard: View {
    @Binding var post: Post
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Logo(height: 14)
                if post.pinned { Label("Fijada", systemImage: "pin.fill").font(.caption2.weight(.semibold)).foregroundStyle(Color.brand) }
                Spacer()
                Text(When.ago(post.createdAt)).font(.caption).foregroundStyle(Color.muted)
            }
            if let t = post.title { Text(t).font(.title3.weight(.semibold)).foregroundStyle(Color.ink).multilineTextAlignment(.leading) }
            if !post.body.isEmpty { Text(post.body).foregroundStyle(Color.bodyText).lineLimit(5).multilineTextAlignment(.leading) }
            PostPhotos(ids: post.images ?? [], height: 220)
            HStack(spacing: 18) {
                LikeButton(post: $post)
                Label("\(post.comments ?? 0)", systemImage: "bubble.right").foregroundStyle(Color.muted)
            }
            .font(.subheadline)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

struct LikeButton: View {
    @Binding var post: Post
    var body: some View {
        Button {
            post.liked.toggle()
            post.likes += post.liked ? 1 : -1
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            let (id, on) = (post.id, post.liked)
            Task { _ = try? await API.shared.post("/community/posts/\(id)/like", body: ["on": on]) }
        } label: {
            Label("\(post.likes)", systemImage: post.liked ? "heart.fill" : "heart").foregroundStyle(post.liked ? Color.danger : Color.muted)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(post.liked ? "Ya no me gusta" : "Me gusta")
    }
}

struct PostView: View {
    let id: String
    var staff = false
    var onChange: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var thread: PostThread?
    @State private var draft = ""
    @State private var sending = false
    @State private var error: String?
    @State private var reporting: Comment?
    @State private var notice: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let t = Binding($thread) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(When.ago(t.wrappedValue.post.createdAt)).font(.caption).foregroundStyle(Color.muted)
                        if let title = t.wrappedValue.post.title { Text(title).font(.title2.weight(.bold)).foregroundStyle(Color.ink) }
                        if !t.wrappedValue.post.body.isEmpty { Text(t.wrappedValue.post.body).foregroundStyle(Color.bodyText) }
                        PostPhotos(ids: t.wrappedValue.post.images ?? [], height: 320)
                        LikeButton(post: t.post).font(.body)
                    }
                    Divider()
                    TagText("Comentarios")
                    if t.wrappedValue.comments.isEmpty { Text("Sé la primera en comentar.").foregroundStyle(Color.muted) }
                    ForEach(t.wrappedValue.comments) { c in commentRow(c) }
                    if let notice { Text(notice).font(.footnote).foregroundStyle(Color.ok) }
                }
                if let error { Text(error).foregroundStyle(Color.danger) }
            }
            .padding(16)
        }
        .background(Color.page)
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) { composer }
        .toolbar {
            if staff {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu { Button("Borrar publicación", role: .destructive) { Task { await deletePost() } } } label: { Image(systemName: "ellipsis.circle") }
                }
            }
        }
        .confirmationDialog("¿Reportar este comentario?", isPresented: Binding(get: { reporting != nil }, set: { if !$0 { reporting = nil } }), titleVisibility: .visible) {
            ForEach(["Ofensivo", "Spam", "Otro"], id: \.self) { reason in
                Button(reason) { if let c = reporting { Task { await report(c, reason) } } }
            }
        } message: { Text("El estudio lo revisa y lo quita si no va con la comunidad.") }
        .task { await load() }
    }

    private var composer: some View {
        HStack(spacing: 10) {
            TextField("Escribe un comentario…", text: $draft, axis: .vertical).lineLimit(1...4)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            Button { Task { await send() } } label: { Image(systemName: "arrow.up.circle.fill").font(.system(size: 30)) }
                .disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty || sending)
                .foregroundStyle(Color.ink)
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .background(.bar)
    }

    @ViewBuilder private func commentRow(_ c: Comment) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(c.author).font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                Text(When.ago(c.createdAt)).font(.caption).foregroundStyle(Color.muted)
                if c.hidden { Text("Oculto").font(.caption2.weight(.semibold)).foregroundStyle(Color.danger) }
                Spacer()
                Menu {
                    if c.mine { Button("Borrar mi comentario", role: .destructive) { Task { await remove(c) } } }
                    else {
                        Button("Reportar") { reporting = c }
                        if !staff { Button("Bloquear a \(c.author)", role: .destructive) { Task { await block(c) } } }
                    }
                    if staff {
                        if c.hidden { Button("Volver a mostrar") { Task { await restore(c) } } }
                        else if !c.mine { Button("Ocultar", role: .destructive) { Task { await remove(c) } } }
                    }
                } label: { Image(systemName: "ellipsis").foregroundStyle(Color.muted).frame(width: 28, height: 22) }
            }
            Text(c.body).foregroundStyle(c.hidden ? Color.muted : Color.bodyText)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private func load() async {
        do { thread = try await API.shared.get("/community/posts/\(id)", as: PostThread.self); error = nil }
        catch { self.error = error.localizedDescription }
    }

    private func send() async {
        sending = true; error = nil
        do {
            try await API.shared.post("/community/posts/\(id)/comments", body: ["body": draft.trimmingCharacters(in: .whitespacesAndNewlines)])
            draft = ""
            await load()
            await onChange()
        } catch { self.error = error.localizedDescription }
        sending = false
    }

    private func remove(_ c: Comment) async {
        _ = try? await API.shared.delete("/community/comments/\(c.id)")
        await load(); await onChange()
    }
    private func restore(_ c: Comment) async {
        _ = try? await API.shared.post("/staff/community/comments/\(c.id)/restore", body: [String: String]())
        await load()
    }
    private func report(_ c: Comment, _ reason: String) async {
        _ = try? await API.shared.post("/community/comments/\(c.id)/report", body: ["reason": reason])
        notice = "Gracias. El estudio revisará ese comentario."
    }
    private func block(_ c: Comment) async {
        _ = try? await API.shared.post("/community/users/\(c.userId)/block", body: [String: String]())
        notice = "Ya no verás los comentarios de \(c.author)."
        await load()
    }
    private func deletePost() async {
        _ = try? await API.shared.delete("/community/posts/\(id)")
        await onChange()
        dismiss()
    }
}

struct ComposePost: View {
    var onDone: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var text = ""
    @State private var pinned = false
    @State private var picked: [PhotosPickerItem] = []
    @State private var photos: [UIImage] = []
    @State private var busy = false
    @State private var error: String?

    private struct PostBody: Encodable { let title: String; let body: String; let pinned: Bool; let imageIds: [String] }
    private struct Uploaded: Decodable { let id: String }

    var body: some View {
        Form {
            Section { TextField("Título (opcional)", text: $title) }
            Section("Mensaje") { TextField("Horarios, tips, eventos, logros de la comunidad…", text: $text, axis: .vertical).lineLimit(6...14) }
            Section("Fotos (hasta 4)") {
                if !photos.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(photos.indices, id: \.self) { i in
                                Image(uiImage: photos[i]).resizable().scaledToFill().frame(width: 84, height: 84)
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    .overlay(alignment: .topTrailing) {
                                        Button { photos.remove(at: i); if i < picked.count { picked.remove(at: i) } } label: {
                                            Image(systemName: "xmark.circle.fill").symbolRenderingMode(.palette).foregroundStyle(.white, .black.opacity(0.6))
                                        }
                                        .padding(4)
                                    }
                            }
                        }
                    }
                }
                PhotosPicker(selection: $picked, maxSelectionCount: 4, matching: .images) {
                    Label(photos.isEmpty ? "Agregar fotos" : "Cambiar fotos", systemImage: "photo.on.rectangle")
                }
            }
            Section { Toggle("Fijar arriba", isOn: $pinned) }
            if let error { Section { Text(error).foregroundStyle(Color.danger) } }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .onChange(of: picked) { _, items in Task { await load(items) } }
        .navigationTitle("Nueva publicación")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button(busy ? "Publicando…" : "Publicar") { Task { await publish() } }
                    .disabled(busy || (text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && photos.isEmpty))
            }
        }
    }
}

extension ComposePost {
    private func load(_ items: [PhotosPickerItem]) async {
        var images: [UIImage] = []
        for item in items {
            if let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) { images.append(image) }
        }
        photos = images
    }

    // Photos go up first (shrunk to 1600 px, JPEG), then the post that carries them.
    private func publish() async {
        busy = true; error = nil
        do {
            var ids: [String] = []
            for image in photos {
                let small = image.shrunk(to: 1600)
                guard let jpeg = small.jpegData(compressionQuality: 0.78) else { continue }
                let path = "/community/images?w=\(Int(small.size.width * small.scale))&h=\(Int(small.size.height * small.scale))"
                ids.append(try await API.shared.upload(path, data: jpeg, mime: "image/jpeg", as: Uploaded.self).id)
            }
            try await API.shared.post("/community/posts", body: PostBody(title: title, body: text, pinned: pinned, imageIds: ids))
            await onDone()
            dismiss()
        } catch { self.error = error.localizedDescription }
        busy = false
    }
}

extension UIImage {
    /// The same photo with its longest side at most `side` points (scale 1), upright.
    func shrunk(to side: CGFloat) -> UIImage {
        let ratio = min(1, side / max(size.width, size.height))
        let target = CGSize(width: (size.width * ratio).rounded(), height: (size.height * ratio).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
    }
}

/// A post's photos: one fills the width; several page sideways.
struct PostPhotos: View {
    let ids: [String]
    let height: CGFloat

    var body: some View {
        if ids.count == 1 { photo(ids[0]) }
        else if !ids.isEmpty {
            TabView { ForEach(ids, id: \.self) { photo($0).padding(.horizontal, 1) } }
                .tabViewStyle(.page(indexDisplayMode: .always))
                .frame(height: height)
        }
    }

    private func photo(_ id: String) -> some View {
        AsyncImage(url: URL(string: "api/community/images/\(id)", relativeTo: APIConfig.base)?.absoluteURL) { phase in
            switch phase {
            case .success(let image): image.resizable().scaledToFill()
            case .failure: Color.passMid.overlay(Image(systemName: "photo").foregroundStyle(Color.muted))
            default: Color.passMid.overlay(ProgressView())
            }
        }
        .frame(maxWidth: .infinity).frame(height: height)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityLabel("Foto de la publicación")
    }
}

// Moderation queue: reported comments, oldest first.
struct ReportsView: View {
    @State private var reports: [Report] = []
    @State private var loaded = false

    private struct Resolve: Encodable { let hide: Bool; let ban: Bool }

    var body: some View {
        List {
            if loaded && reports.isEmpty { Text("No hay reportes pendientes.").foregroundStyle(Color.muted) }
            ForEach(reports) { r in
                VStack(alignment: .leading, spacing: 6) {
                    Text("\(r.author) · \(r.reports) reporte\(r.reports == 1 ? "" : "s")\(r.reason.map { " · \($0)" } ?? "")").font(.caption).foregroundStyle(Color.muted)
                    Text(r.body).foregroundStyle(Color.ink)
                    if let t = r.postTitle { Text("En: \(t)").font(.caption).foregroundStyle(Color.muted) }
                    HStack {
                        Button("Dejarlo") { Task { await resolve(r, hide: false, ban: false) } }
                        Spacer()
                        Button("Ocultar") { Task { await resolve(r, hide: true, ban: false) } }
                        Spacer()
                        Button("Ocultar y bloquear", role: .destructive) { Task { await resolve(r, hide: true, ban: true) } }
                    }
                    .buttonStyle(.borderless).font(.subheadline.weight(.semibold))
                }
                .padding(.vertical, 4)
                .listRowBackground(Color.surface)
            }
        }
        .scrollContentBackground(.hidden).background(Color.page)
        .navigationTitle("Reportes")
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        reports = (try? await API.shared.get("/staff/community/reports", as: ReportList.self).reports) ?? []
        loaded = true
    }

    private func resolve(_ r: Report, hide: Bool, ban: Bool) async {
        _ = try? await API.shared.post("/staff/community/comments/\(r.commentId)/resolve", body: Resolve(hide: hide, ban: ban))
        await load()
    }
}

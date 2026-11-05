package mx.com.sloustudio.app.ui.community

import android.graphics.Bitmap
import android.icu.text.DisplayContext
import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.SubcomposeAsyncImage
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.CircleArrowUp
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.Flag
import com.composables.icons.lucide.Heart
import com.composables.icons.lucide.Image
import com.composables.icons.lucide.Images
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MessageCircle
import com.composables.icons.lucide.Pin
import com.composables.icons.lucide.SquarePen
import com.composables.icons.lucide.X
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiConfig
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Comment
import mx.com.sloustudio.app.data.Post
import mx.com.sloustudio.app.data.PostList
import mx.com.sloustudio.app.data.PostThread
import mx.com.sloustudio.app.data.Report
import mx.com.sloustudio.app.data.ReportList
import mx.com.sloustudio.app.platform.Photos
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.Field
import mx.com.sloustudio.app.ui.components.FormScreen
import mx.com.sloustudio.app.ui.components.Logo
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.ToggleRow
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.theme.Slou
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// Comunidad (ios/SLOU/Community.swift): the studio's posts, with likes and
// comments from clients. Staff publish, pin and moderate; any comment can be
// reported and any person blocked. The list, a post and the staff screens are
// a small stack inside the tab; the system Back goes up one level.
//
// The screen scrolls by itself (LazyColumn): host it in a plain container, not
// inside a verticalScroll.

object When {
    private val mx = Locale.forLanguageTag("es-MX")

    /** "ahora", "hace 5 min", "hace 2 días", "12 oct". */
    fun ago(iso: String, now: Instant = Instant.now()): String {
        val d = runCatching { Instant.parse(iso) }.getOrNull() ?: return ""
        val s = Duration.between(d, now).seconds
        if (s < 60) return "ahora"
        if (s < 6 * 86_400) {
            val f = RelativeDateTimeFormatter.getInstance(ULocale.forLocale(mx), null, RelativeDateTimeFormatter.Style.SHORT, DisplayContext.CAPITALIZATION_NONE)
            val (n, unit) = when {
                s < 3_600 -> s / 60 to RelativeDateTimeFormatter.RelativeUnit.MINUTES
                s < 86_400 -> s / 3_600 to RelativeDateTimeFormatter.RelativeUnit.HOURS
                else -> s / 86_400 to RelativeDateTimeFormatter.RelativeUnit.DAYS
            }
            return f.format(n.toDouble(), RelativeDateTimeFormatter.Direction.LAST, unit)
        }
        return d.atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM", mx)).replace(".", "")
    }
}

@Composable
fun CommunityScreen(@Suppress("UNUSED_PARAMETER") model: AppViewModel, staff: Boolean = false, onClose: (() -> Unit)? = null) {
    val scope = rememberCoroutineScope()
    var openPost by rememberSaveable { mutableStateOf<String?>(null) }
    var composing by rememberSaveable { mutableStateOf(false) }
    var reports by rememberSaveable { mutableStateOf(false) }
    var posts by remember { mutableStateOf<List<Post>>(emptyList()) }
    var loaded by remember { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val listState = rememberLazyListState()

    suspend fun load() {
        try { posts = Api.get<PostList>("/community/posts").posts; error = null } catch (e: ApiError) { error = e.message }
        loaded = true
    }

    LaunchedEffect(Unit) { load() }

    val post = openPost
    when {
        composing -> ComposePostScreen(onClose = { composing = false }, onDone = { composing = false; scope.launch { load() } })
        reports -> ReportsScreen(onClose = { reports = false })
        post != null -> PostScreen(post, staff, onClose = { openPost = null; scope.launch { load() } }, onChange = { load() })
        else -> PostListScreen(
            posts, loaded, refreshing, error, staff, listState,
            onRefresh = { scope.launch { refreshing = true; load(); refreshing = false } },
            onOpen = { openPost = it },
            onLike = { updated -> posts = posts.map { if (it.id == updated.id) updated else it } },
            onCompose = { composing = true },
            onReports = { reports = true },
            onClose = onClose,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SlouTopBar(title: String, onBack: (() -> Unit)? = null, actions: @Composable () -> Unit = {}) {
    TopAppBar(
        expandedHeight = 56.dp,
        title = { Text(title, style = MaterialTheme.typography.titleLarge) },
        navigationIcon = { if (onBack != null) IconButton(onClick = onBack) { Icon(Lucide.ArrowLeft, contentDescription = "Atrás") } },
        actions = { actions() },
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = Slou.page, titleContentColor = Slou.ink, navigationIconContentColor = Slou.ink, actionIconContentColor = Slou.ink,
        ),
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PostListScreen(
    posts: List<Post>,
    loaded: Boolean,
    refreshing: Boolean,
    error: String?,
    staff: Boolean,
    listState: LazyListState,
    onRefresh: () -> Unit,
    onOpen: (String) -> Unit,
    onLike: (Post) -> Unit,
    onCompose: () -> Unit,
    onReports: () -> Unit,
    onClose: (() -> Unit)?,
) {
    BackHandler(enabled = onClose != null) { onClose?.invoke() }
    Scaffold(
        containerColor = Slou.page,
        contentWindowInsets = WindowInsets(0),
        topBar = {
            SlouTopBar("Comunidad", onBack = onClose) {
                if (staff) {
                    IconButton(onClick = onReports) { Icon(Lucide.Flag, contentDescription = "Reportes") }
                    IconButton(onClick = onCompose) { Icon(Lucide.SquarePen, contentDescription = "Publicar") }
                }
            }
        },
    ) { padding ->
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh, modifier = Modifier.padding(padding).fillMaxSize()) {
            LazyColumn(
                state = listState,
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                if (!loaded) item { SkeletonList(rows = 3) }
                if (loaded && posts.isEmpty() && error == null) item {
                    Panel(Modifier.riseIn(0)) {
                        Text(
                            if (staff) "Todavía no hay publicaciones. Escribe la primera." else "Pronto verás aquí noticias, tips y eventos del estudio.",
                            color = Slou.bodyText,
                        )
                    }
                }
                itemsIndexed(posts, key = { _, p -> p.id }) { i, p ->
                    PostCard(p, onLike = onLike, onClick = { onOpen(p.id) }, modifier = Modifier.riseIn(i))
                }
                if (error != null) item { ErrorText(error) }
            }
        }
    }
}

@Composable
private fun PostCard(post: Post, onLike: (Post) -> Unit, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(Slou.tileShape)
            .background(Slou.surface)
            .clickable(onClick = onClick)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Logo(height = 14.dp)
            if (post.pinned) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                Icon(Lucide.Pin, contentDescription = null, tint = Slou.brand, modifier = Modifier.size(12.dp))
                Text("Fijada", style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold), color = Slou.brand)
            }
            Spacer(Modifier.weight(1f))
            Text(When.ago(post.createdAt), style = MaterialTheme.typography.bodySmall, color = Slou.muted)
        }
        post.title?.let { Text(it, style = MaterialTheme.typography.titleLarge, color = Slou.ink) }
        if (post.body.isNotEmpty()) Text(post.body, style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText, maxLines = 5, overflow = TextOverflow.Ellipsis)
        PostPhotos(post.images.orEmpty(), 220.dp)
        Row(horizontalArrangement = Arrangement.spacedBy(18.dp), verticalAlignment = Alignment.CenterVertically) {
            LikeButton(post, onLike)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Icon(Lucide.MessageCircle, contentDescription = "Comentarios", tint = Slou.muted, modifier = Modifier.size(18.dp))
                Text("${post.comments ?: 0}", style = MaterialTheme.typography.bodyMedium, color = Slou.muted)
            }
        }
    }
}

/** The heart: answers at once and tells the server after. */
@Composable
private fun LikeButton(post: Post, onChange: (Post) -> Unit) {
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val tint = if (post.liked) Slou.danger else Slou.muted
    Row(
        Modifier
            .clip(CircleShape)
            .clickable(role = Role.Button) {
                val on = !post.liked
                onChange(post.copy(liked = on, likes = post.likes + if (on) 1 else -1))
                haptics.performHapticFeedback(HapticFeedbackType.ContextClick)
                scope.launch { runCatching { Api.post("/community/posts/${post.id}/like", mapOf("on" to on)) } }
            }
            .semantics { contentDescription = if (post.liked) "Ya no me gusta" else "Me gusta" }
            .padding(vertical = 4.dp, horizontal = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Icon(Lucide.Heart, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
        Text("${post.likes}", style = MaterialTheme.typography.bodyMedium, color = tint)
    }
}

/** A post's photos: one fills the width; several page sideways. */
@Composable
private fun PostPhotos(ids: List<String>, height: Dp) {
    if (ids.size == 1) Photo(ids[0], height)
    else if (ids.isNotEmpty()) {
        val pager = rememberPagerState { ids.size }
        Box {
            HorizontalPager(pager, pageSpacing = 8.dp) { Photo(ids[it], height) }
            Row(
                Modifier.align(Alignment.BottomCenter).padding(bottom = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                repeat(ids.size) { i ->
                    Box(
                        Modifier.size(7.dp).background(
                            if (i == pager.currentPage) Color.White else Color.White.copy(alpha = 0.5f), CircleShape,
                        )
                    )
                }
            }
        }
    }
}

@Composable
private fun Photo(id: String, height: Dp) {
    val context = LocalContext.current
    SubcomposeAsyncImage(
        model = "${ApiConfig.base}/api/community/images/$id",
        imageLoader = Photos.loader(context),
        contentDescription = "Foto de la publicación",
        contentScale = ContentScale.Crop,
        loading = { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Slou.muted, strokeWidth = 2.dp, modifier = Modifier.size(22.dp)) } },
        error = { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Icon(Lucide.Image, contentDescription = null, tint = Slou.muted) } },
        modifier = Modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(16.dp)).background(Slou.passMid),
    )
}

// ---------- a post with its comments ----------

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PostScreen(id: String, staff: Boolean, onClose: () -> Unit, onChange: suspend () -> Unit) {
    BackHandler(onBack = onClose)
    val scope = rememberCoroutineScope()
    var thread by remember { mutableStateOf<PostThread?>(null) }
    var draft by rememberSaveable { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var reporting by remember { mutableStateOf<Comment?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }

    suspend fun load() {
        try { thread = Api.get<PostThread>("/community/posts/$id"); error = null } catch (e: ApiError) { error = e.message }
    }
    LaunchedEffect(id) { load() }

    // Like iOS (`try?`): a failed write is not shown; the reload tells the truth.
    fun act(f: suspend () -> Unit) = scope.launch { f() }
    suspend fun quietly(f: suspend () -> Unit) { try { f() } catch (_: ApiError) {} }

    val remove = { c: Comment -> act { quietly { Api.delete("/community/comments/${c.id}") }; load(); onChange() } }
    val restore = { c: Comment -> act { quietly { Api.post("/staff/community/comments/${c.id}/restore", emptyMap<String, String>()) }; load() } }
    val block = { c: Comment ->
        act {
            quietly { Api.post("/community/users/${c.userId}/block", emptyMap<String, String>()) }
            notice = "Ya no verás los comentarios de ${c.author}."
            load()
        }
    }

    Scaffold(
        containerColor = Slou.page,
        contentWindowInsets = WindowInsets(0),
        topBar = {
            SlouTopBar("", onBack = onClose) {
                if (staff) Box {
                    IconButton(onClick = { menu = true }) { Icon(Lucide.EllipsisVertical, contentDescription = "Más opciones") }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = Slou.surface) {
                        DropdownMenuItem(text = { Text("Borrar publicación", color = Slou.danger) }, onClick = {
                            menu = false
                            act { quietly { Api.delete("/community/posts/$id") }; onChange(); onClose() }
                        })
                    }
                }
            }
        },
        bottomBar = {
            Row(
                Modifier.fillMaxWidth().background(Slou.page).imePadding().padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedTextField(
                    value = draft, onValueChange = { draft = it },
                    placeholder = { Text("Escribe un comentario…", color = Slou.muted) },
                    maxLines = 4,
                    shape = Slou.tileShape,
                    colors = fieldColors(),
                    modifier = Modifier.weight(1f),
                )
                IconButton(
                    enabled = draft.isNotBlank() && !sending,
                    onClick = {
                        scope.launch {
                            sending = true; error = null
                            try {
                                Api.post("/community/posts/$id/comments", mapOf("body" to draft.trim()))
                                draft = ""
                                load()
                                onChange()
                            } catch (e: ApiError) { error = e.message }
                            sending = false
                        }
                    },
                ) {
                    Icon(
                        Lucide.CircleArrowUp, contentDescription = "Enviar",
                        tint = if (draft.isNotBlank() && !sending) Slou.ink else Slou.muted, modifier = Modifier.size(30.dp),
                    )
                }
            }
        },
    ) { padding ->
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            val t = thread
            if (t == null && error == null) item { SkeletonList(rows = 3) }
            if (t != null) {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(When.ago(t.post.createdAt), style = MaterialTheme.typography.bodySmall, color = Slou.muted)
                        t.post.title?.let { Text(it, style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold), color = Slou.ink) }
                        if (t.post.body.isNotEmpty()) Text(t.post.body, style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText)
                        PostPhotos(t.post.images.orEmpty(), 320.dp)
                        LikeButton(t.post) { thread = t.copy(post = it) }
                    }
                }
                item { HorizontalDivider(color = Slou.ink.copy(alpha = 0.08f)) }
                item { Tag("Comentarios") }
                if (t.comments.isEmpty()) item { Text("Sé la primera en comentar.", color = Slou.muted) }
                items(t.comments, key = { it.id }) { c ->
                    CommentRow(
                        c, staff,
                        onRemove = { remove(c) }, onRestore = { restore(c) }, onReport = { reporting = c }, onBlock = { block(c) },
                    )
                }
                notice?.let { n -> item { Text(n, style = MaterialTheme.typography.bodySmall, color = Slou.ok) } }
            }
            if (error != null) item { ErrorText(error) }
        }
    }

    reporting?.let { c ->
        AlertDialog(
            onDismissRequest = { reporting = null },
            containerColor = Slou.surface,
            title = { Text("¿Reportar este comentario?", style = MaterialTheme.typography.titleMedium, color = Slou.ink) },
            text = {
                Column {
                    Text("El estudio lo revisa y lo quita si no va con la comunidad.", color = Slou.bodyText)
                    listOf("Ofensivo", "Spam", "Otro").forEach { reason ->
                        TextButton(onClick = {
                            reporting = null
                            act {
                                quietly { Api.post("/community/comments/${c.id}/report", mapOf("reason" to reason)) }
                                notice = "Gracias. El estudio revisará ese comentario."
                            }
                        }, modifier = Modifier.fillMaxWidth()) { Text(reason, color = Slou.ink) }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { reporting = null }) { Text("Cancelar", color = Slou.ink) } },
        )
    }
}

@Composable
private fun CommentRow(c: Comment, staff: Boolean, onRemove: () -> Unit, onRestore: () -> Unit, onReport: () -> Unit, onBlock: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxWidth().background(Slou.surface, Slou.fieldShape).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(c.author, style = MaterialTheme.typography.titleSmall, color = Slou.ink)
            Text(When.ago(c.createdAt), style = MaterialTheme.typography.bodySmall, color = Slou.muted)
            if (c.hidden) Text("Oculto", style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold), color = Slou.danger)
            Spacer(Modifier.weight(1f))
            Box {
                IconButton(onClick = { menu = true }, modifier = Modifier.size(32.dp)) {
                    Icon(Lucide.Ellipsis, contentDescription = "Opciones del comentario", tint = Slou.muted)
                }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = Slou.surface) {
                    @Composable
                    fun entry(text: String, danger: Boolean = false, onClick: () -> Unit) = DropdownMenuItem(
                        text = { Text(text, color = if (danger) Slou.danger else Slou.ink) },
                        onClick = { menu = false; onClick() },
                    )
                    if (c.mine) entry("Borrar mi comentario", danger = true, onClick = onRemove)
                    else {
                        entry("Reportar", onClick = onReport)
                        if (!staff) entry("Bloquear a ${c.author}", danger = true, onClick = onBlock)
                    }
                    if (staff) {
                        if (c.hidden) entry("Volver a mostrar", onClick = onRestore)
                        else if (!c.mine) entry("Ocultar", danger = true, onClick = onRemove)
                    }
                }
            }
        }
        Text(c.body, style = MaterialTheme.typography.bodyLarge, color = if (c.hidden) Slou.muted else Slou.bodyText)
    }
}

@Composable
private fun fieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = Slou.ink,
    unfocusedBorderColor = Slou.ink.copy(alpha = 0.15f),
    cursorColor = Slou.ink,
    focusedContainerColor = Slou.surface,
    unfocusedContainerColor = Slou.surface,
    focusedTextColor = Slou.ink,
    unfocusedTextColor = Slou.ink,
)

// ---------- staff: a new post ----------

@Serializable private data class PostBody(val title: String, val body: String, val pinned: Boolean, val imageIds: List<String>)
@Serializable private data class Uploaded(val id: String)

@Composable
private fun ComposePostScreen(onClose: () -> Unit, onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var title by rememberSaveable { mutableStateOf("") }
    var text by rememberSaveable { mutableStateOf("") }
    var pinned by rememberSaveable { mutableStateOf(false) }
    var photos by remember { mutableStateOf<List<Bitmap>>(emptyList()) }
    var picking by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    // The system photo picker: no storage permission; up to 4, replacing the set like iOS.
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(4)) { uris ->
        if (uris.isNotEmpty()) scope.launch {
            picking = true
            photos = uris.take(4).mapNotNull { runCatching { Photos.shrunk(context, it) }.getOrNull() }
            picking = false
        }
    }

    FormScreen("Nueva publicación", onClose) {
        Panel { Field(title, { title = it }, "Título (opcional)") }
        Panel {
            Tag("Mensaje")
            OutlinedTextField(
                value = text, onValueChange = { text = it },
                placeholder = { Text("Horarios, tips, eventos, logros de la comunidad…", color = Slou.muted) },
                minLines = 6, maxLines = 14,
                shape = Slou.fieldShape,
                colors = fieldColors(),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        Panel {
            Tag("Fotos (hasta 4)")
            if (photos.isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                photos.forEachIndexed { i, b ->
                    Box {
                        Image(
                            b.asImageBitmap(), contentDescription = "Foto ${i + 1}", contentScale = ContentScale.Crop,
                            modifier = Modifier.size(84.dp).clip(RoundedCornerShape(12.dp)),
                        )
                        Box(
                            Modifier
                                .align(Alignment.TopEnd)
                                .padding(4.dp)
                                .size(24.dp)
                                .clip(CircleShape)
                                .background(Color.Black.copy(alpha = 0.6f))
                                .clickable(role = Role.Button) { photos = photos.filterIndexed { j, _ -> j != i } }
                                .semantics { contentDescription = "Quitar foto" },
                            contentAlignment = Alignment.Center,
                        ) { Icon(Lucide.X, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp)) }
                    }
                }
            }
            TextButton(
                enabled = !picking && !busy,
                onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
            ) {
                Icon(Lucide.Images, contentDescription = null, tint = Slou.ink, modifier = Modifier.size(18.dp))
                Spacer(Modifier.size(8.dp))
                Text(if (photos.isEmpty()) "Agregar fotos" else "Cambiar fotos", color = Slou.ink)
            }
        }
        Panel { ToggleRow(pinned, { pinned = it }, "Fijar arriba") }
        ErrorText(error)
        PrimaryButton(
            if (busy) "Publicando…" else "Publicar",
            enabled = !busy && !picking && (text.isNotBlank() || photos.isNotEmpty()),
            onClick = {
                // Photos go up first (shrunk to 1600 px, JPEG), then the post that carries them.
                scope.launch {
                    busy = true; error = null
                    try {
                        val ids = photos.map { b ->
                            val jpeg = withContext(Dispatchers.Default) { Photos.jpeg(b) }
                            Api.upload<Uploaded>("/community/images?w=${b.width}&h=${b.height}", jpeg, "image/jpeg").id
                        }
                        Api.post("/community/posts", PostBody(title, text, pinned, ids))
                        onDone()
                    } catch (e: ApiError) { error = e.message }
                    busy = false
                }
            },
        )
    }
}

// ---------- staff: moderation queue ----------

@Serializable private data class Resolve(val hide: Boolean, val ban: Boolean)

/** Reported comments, oldest first (iOS: ReportsView). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReportsScreen(onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val scope = rememberCoroutineScope()
    var reports by remember { mutableStateOf<List<Report>>(emptyList()) }
    var loaded by remember { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }

    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    suspend fun load() {
        try { reports = Api.get<ReportList>("/staff/community/reports").reports; error = null }
        catch (e: ApiError) { error = e.message }
        loaded = true
    }
    LaunchedEffect(Unit) { load() }

    fun resolve(r: Report, hide: Boolean, ban: Boolean) = scope.launch {
        if (busy) return@launch
        busy = true
        try { Api.post("/staff/community/comments/${r.commentId}/resolve", Resolve(hide, ban)); load() }
        catch (e: ApiError) { error = e.message }
        finally { busy = false }
    }

    Scaffold(
        containerColor = Slou.page,
        contentWindowInsets = WindowInsets(0),
        topBar = { SlouTopBar("Reportes", onBack = onClose) },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refreshing = true; load(); refreshing = false } },
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                if (!loaded) item { SkeletonList(rows = 3) }
                if (loaded && reports.isEmpty() && error == null) item { Text("No hay reportes pendientes.", color = Slou.muted) }
                error?.let { message -> item { Panel {
                    Text(message, color = Slou.danger)
                    PrimaryButton("Reintentar", enabled = !busy, onClick = { scope.launch { load() } })
                } } }
                itemsIndexed(reports, key = { _, r -> r.id }) { i, r ->
                    Panel(Modifier.riseIn(i)) {
                        Text(
                            "${r.author} · ${r.reports} reporte${if (r.reports == 1) "" else "s"}${r.reason?.let { " · $it" } ?: ""}",
                            style = MaterialTheme.typography.bodySmall, color = Slou.muted,
                        )
                        Text(r.body, style = MaterialTheme.typography.bodyLarge, color = Slou.ink)
                        r.postTitle?.let { Text("En: $it", style = MaterialTheme.typography.bodySmall, color = Slou.muted) }
                        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            TextButton(enabled = !busy, onClick = { resolve(r, hide = false, ban = false) }) { Text("Dejarlo", color = Slou.ink) }
                            TextButton(enabled = !busy, onClick = { resolve(r, hide = true, ban = false) }) { Text("Ocultar", color = Slou.ink) }
                            TextButton(enabled = !busy, onClick = { resolve(r, hide = true, ban = true) }) { Text("Ocultar y bloquear", color = Slou.danger) }
                        }
                    }
                }
            }
        }
    }
}

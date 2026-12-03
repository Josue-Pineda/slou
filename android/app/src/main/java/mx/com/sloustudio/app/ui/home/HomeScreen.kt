package mx.com.sloustudio.app.ui.home

import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.composables.icons.lucide.Calendar
import com.composables.icons.lucide.CalendarPlus
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Flame
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MapPin
import com.composables.icons.lucide.MessageCircle
import com.composables.icons.lucide.PersonStanding
import com.composables.icons.lucide.Share2
import com.composables.icons.lucide.ShoppingBag
import com.composables.icons.lucide.Sparkles
import com.composables.icons.lucide.Sun
import com.composables.icons.lucide.Trophy
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.R
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.MyStats
import mx.com.sloustudio.app.data.Post
import mx.com.sloustudio.app.data.Schedule
import mx.com.sloustudio.app.platform.StudioLinks
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.LinkButton
import mx.com.sloustudio.app.ui.components.Logo
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PilatesIcons
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.ProfileAvatar
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.pressable
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.theme.Slou
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// Inicio: what she needs at a glance — her next class, her package, routine shortcut,
// onboarding progress, milestones, weekly goal, and what is new in the community.

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(model: AppViewModel, onBuy: () -> Unit, onRanking: () -> Unit) {
    val context = LocalContext.current
    val uri = LocalUriHandler.current
    var refreshing by remember { mutableStateOf(false) }
    var shareMilestone by remember { mutableStateOf<Int?>(null) }
    val scope = rememberCoroutineScope()
    val latest = model.latestPost
    val stats = model.myStats
    val clientFullName = listOfNotNull(model.me?.user?.firstName, model.me?.user?.lastName).joinToString(" ")

    // A booking or a cancellation changes the week and the numbers.
    LaunchedEffect(model.schedule?.bookings?.size) {
        model.refreshHomeExtras()
    }

    // Celebrate a newly reached milestone at most once per device.
    LaunchedEffect(stats?.justHitMilestone) {
        val hit = stats?.justHitMilestone ?: return@LaunchedEffect
        val prefs = context.getSharedPreferences("milestones", Context.MODE_PRIVATE)
        if (hit > prefs.getInt("last_celebrated", 0)) {
            prefs.edit().putInt("last_celebrated", hit).apply()
            shareMilestone = hit
        }
    }

    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            scope.launch {
                refreshing = true
                model.refresh()
                refreshing = false
            }
        },
        modifier = Modifier.fillMaxSize(),
    ) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(top = 8.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            model.error?.let { message ->
                Panel {
                    ErrorText(message)
                    PrimaryButton("Reintentar", enabled = !refreshing, onClick = {
                        scope.launch {
                            refreshing = true
                            model.refresh()
                            refreshing = false
                        }
                    })
                }
            }

            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Tag(Fmt.long(Fmt.iso(LocalDate.now())))
                    Text(
                        "Hola, ${model.me?.user?.firstName ?: ""}",
                        style = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Bold), color = Slou.ink,
                    )
                }
                model.me?.let { profile ->
                    Box(Modifier.clip(CircleShape)
                        .clickable(role = Role.Button, onClickLabel = "Mi cuenta") { model.tab = "cuenta" }) {
                        ProfileAvatar(profile.user, profile.customPhoto, Modifier.size(48.dp))
                    }
                } ?: Logo(height = 20.dp)
            }

            if (model.schedule == null && model.error == null) {
                SkeletonList(rows = 4)
            } else {
                PackagePanel(model, onBuy, Modifier.riseIn(0))
                NextClassCard(model, Modifier.riseIn(1))

                // Routine suggestion shortcut when she doesn't have an upcoming booking yet.
                val suggestion = model.schedule?.routineSuggestion
                val suggestionClass = suggestion?.let { s ->
                    model.schedule?.classes?.firstOrNull { it.date == s.date && it.time == s.time }
                }
                if (model.nextBooking == null && suggestion != null && suggestionClass != null) {
                    RoutineShortcutCard(suggestion, Modifier.riseIn(2)) {
                        model.pendingClassToBook = suggestionClass
                        model.tab = "reservar"
                        model.showMine = false
                    }
                }

                // Onboarding guide for clients in their first 3 classes.
                stats?.welcomeStage?.let { stage ->
                    WelcomeGuideCard(stage, Modifier.riseIn(2)) {
                        model.tab = "reservar"
                        model.showMine = false
                    }
                }

                // Milestone progress card + share trigger.
                stats?.takeIf { it.total > 0 }?.let { st ->
                    MilestoneProgressCard(
                        stats = st,
                        onBook = { model.tab = "reservar"; model.showMine = false },
                        onShare = { m -> shareMilestone = m },
                        modifier = Modifier.riseIn(2),
                    )
                }

                // Hide streak card for brand-new clients with zero classes and no bookings yet.
                stats?.takeIf { it.total > 0 || model.nextBooking != null }?.let {
                    StreakCard(
                        stats = it,
                        onChangeGoal = { goal -> scope.launch { runCatching { model.updatePreferences(weeklyGoal = goal) } } },
                        modifier = Modifier.riseIn(3),
                    )
                }

                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    QuickAction("Reservar", PilatesIcons.Booking, Modifier.weight(1f), Slou.ink, Slou.surface) { model.tab = "reservar"; model.showMine = false }
                    QuickAction("Comprar", Lucide.ShoppingBag, Modifier.weight(1f), Slou.practice, Slou.ink, onBuy)
                }
                Column(
                    Modifier.fillMaxWidth().background(Slou.surface, Slou.cardShape).padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Image(
                        painterResource(R.drawable.studio), "El estudio SLOU y sus equipos de Reformer",
                        Modifier.fillMaxWidth().height(148.dp).clip(Slou.tileShape), contentScale = ContentScale.Crop,
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("SLOU Studio · Reformer Pilates", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
                        Text(StudioLinks.ADDRESS, style = MaterialTheme.typography.bodySmall, color = Slou.muted)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        LinkButton("Cómo llegar", { uri.openUri(StudioLinks.MAPS_URL) }, icon = Lucide.MapPin)
                        LinkButton("WhatsApp", { uri.openUri(StudioLinks.WHATSAPP_URL) }, icon = Lucide.MessageCircle)
                    }
                }

                VisitRankingCard(onRanking)
                stats?.takeIf { it.total > 0 }?.let { StatsGrid(it, Modifier.riseIn(4)) }

                latest?.let { p -> LatestPost(p, Modifier.riseIn(5)) { model.tab = "comunidad" } }
            }
        }
    }

    shareMilestone?.let { m ->
        MilestoneCelebrationDialog(m, clientFullName) { shareMilestone = null }
    }
}

/** Her next class as the hero of the screen: ink card, time and reservation. */
@Composable
private fun NextClassCard(model: AppViewModel, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val b = model.nextBooking
    val k = b?.let { booking -> model.schedule?.classes?.firstOrNull { it.date == booking.date && it.time == booking.time } }
    Column(
        modifier.fillMaxWidth().background(Slou.ink, Slou.cardShape).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Tag("Tu próxima clase", color = Slou.brand)
        if (b != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    Fmt.time(b.time), color = Slou.surface,
                    style = MaterialTheme.typography.displaySmall.copy(fontSize = 36.sp, lineHeight = 44.sp, letterSpacing = 0.sp),
                )
                Spacer(Modifier.weight(1f))
                Text("Lugar reservado", style = MaterialTheme.typography.labelMedium, color = Slou.surface)
            }
            Text("${k?.name ?: "Pilates"} · ${Fmt.long(b.date)}", style = MaterialTheme.typography.titleMedium, color = Slou.surface)
            k?.teacher?.let { Text("con $it", style = MaterialTheme.typography.bodyLarge, color = Slou.surface.copy(alpha = 0.75f)) }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                CardLink("Ver mis reservas") { model.tab = "reservar"; model.showMine = true }
                LinkButton(
                    "Calendario",
                    { StudioLinks.addClassToCalendar(context, k?.name ?: "Pilates", k?.teacher, b.date, b.time) },
                    color = Slou.surface,
                    icon = Lucide.CalendarPlus,
                )
            }
        } else {
            Text("No tienes clases reservadas.", style = MaterialTheme.typography.titleMedium, color = Slou.surface)
            CardLink("Reservar una clase") { model.tab = "reservar"; model.showMine = false }
        }
    }
}

@Composable
private fun CardLink(text: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    LinkButton(text, onClick, modifier, color = Slou.brand)
}

@Composable
private fun RoutineShortcutCard(suggestion: Schedule.RoutineSuggestion, modifier: Modifier = Modifier, onBook: () -> Unit) {
    Panel(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Lucide.CalendarPlus, contentDescription = null, tint = Slou.ink, modifier = Modifier.size(18.dp))
            Tag(suggestion.reason, color = Slou.ink)
        }
        Text("${suggestion.name} · ${Fmt.time(suggestion.time)}", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
        Text("${Fmt.long(suggestion.date)} · con ${suggestion.teacher}", style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText)
        LinkButton("Reservar este horario", onBook)
    }
}

@Composable
private fun WelcomeGuideCard(stage: MyStats.WelcomeStage, modifier: Modifier = Modifier, onBook: () -> Unit) {
    Panel(modifier) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Lucide.Sparkles, contentDescription = null, tint = Slou.ink, modifier = Modifier.size(18.dp))
            Text("Primeras ${stage.target} clases en SLOU", style = MaterialTheme.typography.titleMedium, color = Slou.ink, modifier = Modifier.weight(1f))
            Tag("${stage.done} de ${stage.target}", color = Slou.ok)
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            repeat(stage.target) { i ->
                Box(
                    Modifier
                        .weight(1f)
                        .height(8.dp)
                        .clip(CircleShape)
                        .background(if (i < stage.done) Slou.ok else Slou.passMid),
                )
            }
        }
        Text(
            "Trae calcetines antiderrapantes y llega 10 minutos antes para ajustar tu Reformer con calma.",
            style = MaterialTheme.typography.bodyMedium,
            color = Slou.bodyText,
        )
        LinkButton("Agendar mi siguiente clase", onBook)
    }
}

@Composable
private fun MilestoneProgressCard(
    stats: MyStats,
    onBook: () -> Unit,
    onShare: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val next = stats.nextMilestone
    val prev = stats.reachedMilestone ?: 0
    Panel(modifier) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Lucide.Trophy, contentDescription = null, tint = Slou.brand, modifier = Modifier.size(20.dp))
            Text(
                "${stats.total} ${if (stats.total == 1) "clase completada" else "clases completadas"}",
                style = MaterialTheme.typography.titleMedium,
                color = Slou.ink,
                modifier = Modifier.weight(1f),
            )
            stats.reachedMilestone?.let { reached ->
                LinkButton("Compartir", { onShare(reached) }, icon = Lucide.Share2, chevron = false)
            }
        }
        if (next != null) {
            val span = (next - prev).coerceAtLeast(1)
            val progress = ((stats.total - prev).toFloat() / span).coerceIn(0f, 1f)
            LinearProgressIndicator(
                progress = { progress },
                color = Slou.ink,
                trackColor = Slou.passMid,
                drawStopIndicator = {},
                modifier = Modifier.fillMaxWidth().height(7.dp).clip(CircleShape),
            )
            val remaining = stats.classesToNextMilestone ?: (next - stats.total)
            Text(
                if (remaining == 1) "${stats.total} de $next clases · ¡Solo 1 clase para tu hito de $next!"
                else "${stats.total} de $next clases · Faltan $remaining para tu hito de $next",
                style = MaterialTheme.typography.bodyMedium,
                color = Slou.bodyText,
            )
            if (remaining <= 3) LinkButton("Reservar mi siguiente clase", onBook)
        }
    }
}

@Composable
private fun QuickAction(title: String, icon: ImageVector, modifier: Modifier, background: Color, foreground: Color, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    Column(
        modifier
            .heightIn(min = 82.dp)
            .pressable(interaction)
            .clip(Slou.tileShape)
            .background(background)
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick)
            .padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
    ) {
        Icon(icon, contentDescription = null, tint = foreground, modifier = Modifier.size(22.dp))
        Text(title, style = MaterialTheme.typography.titleSmall, color = foreground, maxLines = 1)
    }
}

@Composable
private fun PackagePanel(model: AppViewModel, onBuy: () -> Unit, modifier: Modifier = Modifier) {
    val p = model.currentPack
    val urgent = p?.urgency == "expiring" || p?.urgency == "low"
    val bg = if (urgent) Slou.warnBg else Slou.practice
    val accentColor = if (urgent) Slou.warnText else Slou.muted
    Column(modifier.fillMaxWidth().background(bg, Slou.tileShape).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Tag("Tu paquete", color = accentColor)
            if (p?.urgency == "expiring" && p.daysLeft != null) {
                val badge = when (p.daysLeft) {
                    0 -> "Vence hoy"
                    1 -> "Vence en 1 día"
                    else -> "Vence en ${p.daysLeft} días"
                }
                Text(
                    badge,
                    style = MaterialTheme.typography.labelSmall,
                    color = Slou.surface,
                    modifier = Modifier.background(Slou.warnText, CircleShape).padding(horizontal = 10.dp, vertical = 4.dp),
                )
            } else if (p?.urgency == "low") {
                Text(
                    "Última clase",
                    style = MaterialTheme.typography.labelSmall,
                    color = Slou.surface,
                    modifier = Modifier.background(Slou.warnText, CircleShape).padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }
            Spacer(Modifier.weight(1f))
            Icon(PilatesIcons.Packages, contentDescription = null, tint = accentColor, modifier = Modifier.size(24.dp))
        }
        if (p != null) {
            Text(p.name, style = MaterialTheme.typography.titleLarge, color = Slou.ink)
            val credits = p.credits
            val left = p.left
            if (credits != null && left != null && credits > 0) {
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("$left", style = MaterialTheme.typography.displaySmall.copy(fontSize = 34.sp, lineHeight = 40.sp), color = Slou.ink)
                    Text("de $credits clases disponibles", style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText, modifier = Modifier.weight(1f).padding(bottom = 6.dp))
                }
                LinearProgressIndicator(
                    progress = { (left.toFloat() / credits).coerceIn(0f, 1f) },
                    color = if (urgent) Slou.warnText else Slou.brand, trackColor = Slou.surface.copy(alpha = 0.7f), drawStopIndicator = {},
                    modifier = Modifier.fillMaxWidth().height(6.dp).clip(CircleShape),
                )
            } else {
                Text("Clases ilimitadas", style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText)
            }
            when (p.urgency) {
                "expiring" -> {
                    Text(
                        p.expiresOn?.let { "Aprovecha tus clases antes del ${Fmt.long(it).lowercase()}." } ?: "Aprovecha tus clases antes del vencimiento.",
                        style = MaterialTheme.typography.bodyMedium, color = Slou.warnText,
                    )
                    LinkButton("Reservar ahora", { model.tab = "reservar"; model.showMine = false }, color = Slou.warnText)
                }
                "low" -> {
                    Text("Te queda 1 clase disponible en este paquete.", style = MaterialTheme.typography.bodyMedium, color = Slou.warnText)
                    LinkButton("Renovar paquete", onBuy, color = Slou.warnText)
                }
                else -> p.expiresOn?.let { Text("Vence el ${Fmt.long(it).lowercase()}", style = MaterialTheme.typography.bodyMedium, color = Slou.muted) }
            }
        } else {
            Text("No tienes un paquete vigente.", style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText)
            LinkButton("Comprar paquete", onBuy)
        }
    }
}

@Composable
private fun LatestPost(p: Post, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier
            .pressable(interaction)
            .clip(Slou.cardShape)
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick),
    ) {
        Panel {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Tag("Comunidad")
                Spacer(Modifier.weight(1f))
                Icon(Lucide.ChevronRight, contentDescription = null, tint = Slou.muted, modifier = Modifier.size(18.dp))
            }
            p.title?.let { Text(it, style = MaterialTheme.typography.titleMedium, color = Slou.ink) }
            Text(p.body, style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

// ---------- streak, weekly goal and numbers ----------

private val weekLetters = listOf("L", "M", "M", "J", "V", "S", "D")
private val flame = Color(0xFFD2703F)

@Composable
private fun StreakCard(stats: MyStats, onChangeGoal: (Int) -> Unit, modifier: Modifier = Modifier) {
    val title = when {
        stats.returnedAfterBreak -> "Qué gusto tenerte de vuelta"
        stats.streakWeeks == 0 -> "Tu semana en SLOU"
        stats.streakWeeks == 1 -> "1 semana seguida"
        else -> "${stats.streakWeeks} semanas seguidas"
    }
    val subtitle = when {
        stats.returnedAfterBreak -> "Cada clase suma. Retomas tu ritmo esta semana."
        stats.streakWeeks > 0 && !stats.attendedThisWeek -> "Ven esta semana para mantener tu ritmo."
        stats.streakWeeks == 0 -> "Toma una clase esta semana y empieza a sumar."
        stats.bestStreakWeeks > stats.streakWeeks -> "Tu mejor racha: ${stats.bestStreakWeeks} semanas."
        else -> "¡Es tu mejor racha!"
    }
    val today = Fmt.iso(LocalDate.now())
    Panel(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(
                Lucide.Flame, contentDescription = null, modifier = Modifier.size(30.dp),
                tint = if (stats.streakWeeks > 0 || stats.returnedAfterBreak) flame else Slou.muted.copy(alpha = 0.5f),
            )
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold), color = Slou.ink)
                Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText)
            }
        }
        Row(Modifier.fillMaxWidth()) {
            stats.week.forEachIndexed { i, d ->
                val isToday = d.date == today
                val said = "${Fmt.long(d.date)}: ${if (d.attended) "viniste" else if (d.booked) "tienes clase" else "sin clase"}"
                Column(
                    Modifier.weight(1f).clearAndSetSemantics { contentDescription = said },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        weekLetters.getOrElse(i) { "" }, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                        color = if (isToday) Slou.ink else Slou.muted,
                    )
                    Box(Modifier.size(32.dp), contentAlignment = Alignment.Center) {
                        Canvas(Modifier.fillMaxSize()) {
                            drawCircle(if (d.attended) Slou.brand else Slou.passMid)
                            if (d.booked && !d.attended) {
                                val w = 1.5.dp.toPx()
                                drawCircle(
                                    Slou.ink, radius = size.minDimension / 2 - w / 2,
                                    style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()))),
                                )
                            }
                            if (isToday) {
                                val w = 2.dp.toPx()
                                drawCircle(Slou.ink, radius = size.minDimension / 2 - w / 2, center = Offset(size.width / 2, size.height / 2), style = Stroke(w))
                            }
                        }
                        if (d.attended) Icon(Lucide.Check, contentDescription = null, tint = Slou.ink, modifier = Modifier.size(14.dp))
                    }
                }
            }
        }
        // Editable personal weekly goal (1-5 classes/week).
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                "Meta semanal: ${stats.thisWeekCount} de ${stats.weeklyGoal} ${if (stats.weeklyGoal == 1) "clase" else "clases"}",
                style = MaterialTheme.typography.bodySmall,
                color = Slou.muted,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                (1..5).forEach { goal ->
                    val on = stats.weeklyGoal == goal
                    Box(
                        Modifier
                            .clip(CircleShape)
                            .background(if (on) Slou.ink else Slou.passMid)
                            .semantics { selected = on }
                            .clickable(role = Role.RadioButton) { onChangeGoal(goal) }
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text("$goal/sem", style = MaterialTheme.typography.labelSmall, color = if (on) Slou.surface else Slou.ink)
                    }
                }
            }
        }
    }
}

/** The API counts 1 = Monday … 7 = Sunday. */
private fun weekdayName(n: Int): String? =
    if (n in 1..7) listOf("lunes", "martes", "miércoles", "jueves", "viernes", "sábados", "domingos")[n - 1] else null

@Composable
private fun StatsGrid(stats: MyStats, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            StatTile("${stats.total}", if (stats.total == 1) "clase en SLOU" else "clases en SLOU", Lucide.PersonStanding, Modifier.weight(1f))
            StatTile("${stats.thisMonth}", "este mes", Lucide.Calendar, Modifier.weight(1f))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            StatTile("${stats.days}", if (stats.days == 1) "día que has venido" else "días que has venido", Lucide.Sun, Modifier.weight(1f))
            StatTile("${stats.bestStreakWeeks}", "semanas de tu mejor racha", Lucide.Trophy, Modifier.weight(1f))
        }
        if (stats.total > 0) {
            Panel {
                Tag("Tus últimos meses")
                MonthBars(stats.months)
                val facts = listOfNotNull(
                    stats.favoriteWeekday?.let(::weekdayName)?.let { "Vienes más los $it" },
                    stats.favoriteHour?.let { h -> "a las ${if (h % 12 == 0) 12 else h % 12} ${if (h < 12) "am" else "pm"}" },
                ).joinToString(", ")
                if (facts.isNotEmpty()) Text("$facts.", style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText)
                stats.firstClass?.let { Text("Con SLOU desde ${Fmt.monthYear(it)}.", style = MaterialTheme.typography.bodyMedium, color = Slou.muted) }
            }
        }
    }
}

@Composable
private fun StatTile(value: String, label: String, icon: ImageVector, modifier: Modifier = Modifier) {
    Column(
        modifier.background(Slou.surface, Slou.tileShape).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(icon, contentDescription = null, tint = Slou.brand, modifier = Modifier.size(18.dp))
        Text(
            value, color = Slou.ink,
            style = MaterialTheme.typography.headlineMedium.copy(fontSize = 28.sp, letterSpacing = 0.sp, fontFeatureSettings = "tnum"),
        )
        Text(label, style = MaterialTheme.typography.bodySmall, color = Slou.bodyText, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

/** Classes per month, the current one in ink: plain boxes, tallest = 70 dp. */
@Composable
private fun MonthBars(months: List<MyStats.Month>) {
    val top = maxOf(months.maxOfOrNull { it.classes } ?: 1, 1)
    val said = months.joinToString(", ") { "${Fmt.monthShort(it.month)}: ${it.classes}" }
    Row(
        Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = said },
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        months.forEach { m ->
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(if (m.classes > 0) "${m.classes}" else "", style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold), color = Slou.ink)
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(maxOf(4f, m.classes.toFloat() / top * 70f).dp)
                        .background(if (m.month == months.last().month) Slou.ink else Slou.brand, RoundedCornerShape(5.dp))
                )
                Text(Fmt.monthShort(m.month), style = MaterialTheme.typography.labelSmall, color = Slou.muted, maxLines = 1)
            }
        }
    }
}

private val mx = Locale.forLanguageTag("es-MX")

/** "2026-10" → "oct" */
internal fun Fmt.monthShort(ym: String): String =
    day("$ym-15").format(DateTimeFormatter.ofPattern("MMM", mx)).replace(".", "")

/** "2025-10-03" → "octubre de 2025" */
internal fun Fmt.monthYear(iso: String): String =
    day(iso).format(DateTimeFormatter.ofPattern("MMMM 'de' yyyy", mx))

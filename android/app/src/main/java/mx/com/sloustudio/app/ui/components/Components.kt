package mx.com.sloustudio.app.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextAlign
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Lucide
import mx.com.sloustudio.app.R
import mx.com.sloustudio.app.ui.theme.LocalReduceMotion
import mx.com.sloustudio.app.ui.theme.Slou

// The building blocks of every screen, one for one with ios/SLOU/Theme.swift.

/** An unframed page section; dark tools retain their own surface. */
@Composable
fun Panel(modifier: Modifier = Modifier, dark: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier
            .fillMaxWidth()
            .background(if (dark) Slou.ink else Color.Transparent, Slou.cardShape)
            .padding(vertical = 16.dp, horizontal = if (dark) 18.dp else 0.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        content = content,
    )
}

/** A section title over cards: bigger than a list header, ink on the canvas. */
@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(
        text, style = MaterialTheme.typography.titleLarge, color = Slou.ink,
        modifier = modifier.padding(top = 6.dp).semantics { heading() },
    )
}

/** Small label over a value or a group: sentence case, like the web. */
@Composable
fun Tag(text: String, modifier: Modifier = Modifier, color: Color = Slou.muted) {
    Text(text, style = MaterialTheme.typography.labelMedium, color = color, modifier = modifier)
}

/** The SLOU wordmark, from the same vector as the web logo. */
@Composable
fun Logo(height: Dp = 28.dp, color: Color = Slou.ink) {
    Image(
        painterResource(R.drawable.logo), contentDescription = "SLOU",
        colorFilter = ColorFilter.tint(color),
        modifier = Modifier.height(height).aspectRatio(1170.4f / 344.5f),
    )
}

/** The main button: a full-width capsule, ink with cream text, or tan with ink text. */
@Composable
fun PrimaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, tint: Color = Slou.ink, enabled: Boolean = true) {
    val interaction = remember { MutableInteractionSource() }
    Button(
        onClick = onClick,
        enabled = enabled,
        interactionSource = interaction,
        shape = CircleShape,
        colors = ButtonDefaults.buttonColors(
            containerColor = tint,
            contentColor = if (tint == Slou.ink) Slou.surface else Slou.ink,
            disabledContainerColor = tint.copy(alpha = 0.35f),
            disabledContentColor = (if (tint == Slou.ink) Slou.surface else Slou.ink).copy(alpha = 0.7f),
        ),
        modifier = modifier.fillMaxWidth().heightIn(min = 50.dp).pressable(interaction),
    ) { Text(text, style = MaterialTheme.typography.labelLarge) }
}

/** The second choice next to a PrimaryButton: same capsule, ink outline on the canvas. */
@Composable
fun SecondaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val interaction = remember { MutableInteractionSource() }
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        interactionSource = interaction,
        shape = CircleShape,
        border = BorderStroke(1.5.dp, Slou.ink.copy(alpha = if (enabled) 1f else 0.35f)),
        colors = ButtonDefaults.outlinedButtonColors(contentColor = Slou.ink, disabledContentColor = Slou.ink.copy(alpha = 0.5f)),
        modifier = modifier.fillMaxWidth().heightIn(min = 50.dp).pressable(interaction),
    ) { Text(text, style = MaterialTheme.typography.labelLarge) }
}

/**
 * A text action that reads as one: it starts at the content edge (a Material
 * TextButton sits 12 dp in), is 48 dp tall and carries an icon or a chevron.
 */
@Composable
fun LinkButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    color: Color = Slou.ink,
    enabled: Boolean = true,
    icon: ImageVector? = null,
    chevron: Boolean = icon == null,
) {
    val tone = if (enabled) color else color.copy(alpha = 0.5f)
    Row(
        modifier
            .heightIn(min = 48.dp)
            .clip(Slou.fieldShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (icon != null) Icon(icon, contentDescription = null, tint = tone, modifier = Modifier.size(18.dp))
        Text(text, style = MaterialTheme.typography.labelLarge, color = tone, modifier = Modifier.weight(1f, fill = false))
        if (chevron) Icon(Lucide.ChevronRight, contentDescription = null, tint = tone, modifier = Modifier.size(18.dp))
    }
}

/** Nothing to show yet: an icon and one line, centered, instead of a stray grey sentence. */
@Composable
fun EmptyState(icon: ImageVector, text: String, modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(56.dp).background(Slou.ink.copy(alpha = 0.06f), CircleShape), contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = null, tint = Slou.muted, modifier = Modifier.size(26.dp))
        }
        Text(text, style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText, textAlign = TextAlign.Center)
    }
}

/** A tap answers right away: the control gives a little under the finger. */
fun Modifier.pressable(interaction: MutableInteractionSource): Modifier = composed {
    val pressed by interaction.collectIsPressedAsState()
    val still = LocalReduceMotion.current
    val scale by androidx.compose.animation.core.animateFloatAsState(if (pressed && !still) 0.96f else 1f, tween(120), label = "press")
    graphicsLayer { scaleX = scale; scaleY = scale }
}

/**
 * Cards come in one after another: fade and a small rise, `index` steps later
 * (35 ms each, at most 8). Stands still when animations are off.
 */
fun Modifier.riseIn(index: Int = 0): Modifier = composed {
    val still = LocalReduceMotion.current
    val progress = remember { Animatable(if (still) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (!still) progress.animateTo(1f, tween(280, delayMillis = minOf(index, 8) * 35))
    }
    val rise = with(LocalDensity.current) { 8.dp.toPx() }
    graphicsLayer { alpha = progress.value; translationY = (1 - progress.value) * rise }
}

/**
 * Two or three choices as pills: ink for the chosen one, like the web's page
 * tabs. The dark pill slides to the tapped option with a light tick.
 */
@Composable
fun <T> PillSwitch(selection: T, options: List<Pair<T, String>>, onSelect: (T) -> Unit, modifier: Modifier = Modifier) {
    val haptics = LocalHapticFeedback.current
    val still = LocalReduceMotion.current
    val density = LocalDensity.current
    val bounds = remember { mutableStateMapOf<Int, Triple<Float, Float, Float>>() }   // x, width and height of each segment
    val chosen = options.indexOfFirst { it.first == selection }.coerceAtLeast(0)
    val target = bounds[chosen]
    val x by animateDpAsState(with(density) { (target?.first ?: 0f).toDp() }, if (still) tween(0) else tween(250), label = "pill-x")
    val w by animateDpAsState(with(density) { (target?.second ?: 0f).toDp() }, if (still) tween(0) else tween(250), label = "pill-w")
    Box(modifier.horizontalScroll(rememberScrollState()).background(Slou.ink.copy(alpha = 0.06f), CircleShape).padding(3.dp)) {
        if (target != null) Box(Modifier.offset(x = x).width(w).height(with(density) { (target.third).toDp() }).background(Slou.ink, CircleShape))
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            options.forEachIndexed { i, (value, label) ->
                val on = i == chosen
                Box(
                    Modifier
                        .heightIn(min = 48.dp)
                        .clip(CircleShape)
                        .onGloballyPositioned { bounds[i] = Triple(it.positionInParent().x, it.size.width.toFloat(), it.size.height.toFloat()) }
                        .semantics { role = Role.Tab; selected = on }
                        .clickable {
                            if (!on) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                            onSelect(value)
                        }
                        .padding(horizontal = 14.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(label, style = MaterialTheme.typography.titleSmall, textAlign = androidx.compose.ui.text.style.TextAlign.Center, color = if (on) Slou.surface else Slou.ink)
                }
            }
        }
    }
}

/**
 * A grey outline of the content while it loads, instead of a spinner, so the
 * screen does not jump when the data lands. A soft shimmer runs across it.
 */
@Composable
fun SkeletonList(rows: Int = 4, modifier: Modifier = Modifier) {
    val still = LocalReduceMotion.current
    var width by remember { mutableIntStateOf(1) }
    val phase = if (still) 0f else rememberInfiniteTransition(label = "shimmer")
        .animateFloat(-1f, 1.5f, infiniteRepeatable(tween(1400, easing = LinearEasing), RepeatMode.Restart), label = "phase").value
    val shimmer = Brush.linearGradient(
        listOf(Color.Transparent, Color.White.copy(alpha = 0.45f), Color.Transparent),
        start = Offset(phase * width, 0f), end = Offset(phase * width + width * 0.6f, 0f),
    )
    Column(
        modifier.fillMaxWidth().padding(16.dp).onSizeChanged { width = it.width }.semantics { contentDescription = "Cargando" },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        repeat(rows) { i ->
            Box(
                Modifier
                    .then(if (i == rows - 1) Modifier.width(220.dp) else Modifier.fillMaxWidth())
                    .height(if (i == 0) 96.dp else 56.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(Slou.ink.copy(alpha = 0.06f))
                    .background(shimmer)
            )
        }
    }
}

/** A figure with its label: the tiles of Resumen and Estadísticas. */
@Composable
fun MetricTile(label: String, value: String, modifier: Modifier = Modifier, note: String? = null, tone: Color = Slou.ink, dark: Boolean = false, warn: Boolean = false) {
    Column(
        modifier.background(if (dark) Slou.ink else if (warn) Slou.warnBg else Slou.surface, Slou.tileShape).padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Tag(label, color = if (dark) Slou.brand else if (warn) Slou.warnText else Slou.muted)
        Text(value, style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold), color = if (dark) Slou.surface else tone, maxLines = 1, autoSize = TextAutoSize.StepBased(12.sp, 28.sp))
        if (note != null) Text(note, style = MaterialTheme.typography.bodySmall, color = if (dark) Slou.surface else Slou.muted)
    }
}

/** An error line in the brand's red. */
@Composable
fun ErrorText(text: String?, modifier: Modifier = Modifier) {
    if (text != null) Text(text, style = MaterialTheme.typography.bodyMedium, color = Slou.danger, modifier = modifier)
}

@Composable
fun VSpace(height: Dp) = Spacer(Modifier.height(height))

package mx.com.sloustudio.app.ui.theme

import android.provider.Settings
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import mx.com.sloustudio.app.R

// The studio's brand (BRAND.md in the repo), design v2 like the web work area
// (src/theme.css) and the iPhone (ios/SLOU/Theme.swift): a warm canvas with
// white rounded cards on it, ink for emphasis and navigation, tan for "you are
// here". Light only, like the brand: every Material color is set by hand so no
// component falls back to a system tone (on iOS that is what hid the text).
object Slou {
    val page = Color(0xFFEBE4DA)      // the canvas behind the cards
    val ink = Color(0xFF282313)
    val brand = Color(0xFFB79E81)
    val bodyText = Color(0xFF3B3129)
    val muted = Color(0xFF6F6357)     // 4.6:1 on the canvas, 5.7:1 on a card (WCAG AA)
    val surface = Color(0xFFFFFDF9)
    val practice = Color(0xFFE0E8DE)
    val passMid = Color(0xFFF5F0E8)   // wells inside a card
    val warnBg = Color(0xFFF7E7D3)
    val warnText = Color(0xFF6B4320)
    val ok = Color(0xFF3D6B4F)
    val danger = Color(0xFFA5331F)

    // Radii from the web: --r-xl, --r-lg, --r-md.
    val cardShape = RoundedCornerShape(28.dp)
    val tileShape = RoundedCornerShape(20.dp)
    val fieldShape = RoundedCornerShape(14.dp)
}

private val colors = lightColorScheme(
    primary = Slou.ink,
    onPrimary = Slou.surface,
    primaryContainer = Slou.brand,
    onPrimaryContainer = Slou.ink,
    secondary = Slou.brand,
    onSecondary = Slou.ink,
    secondaryContainer = Slou.brand,
    onSecondaryContainer = Slou.ink,
    tertiary = Slou.ok,
    onTertiary = Slou.surface,
    background = Slou.page,
    onBackground = Slou.ink,
    surface = Slou.page,
    onSurface = Slou.ink,
    surfaceVariant = Slou.passMid,
    onSurfaceVariant = Slou.muted,
    surfaceTint = Color.Transparent,
    surfaceBright = Slou.surface,
    surfaceDim = Slou.page,
    surfaceContainerLowest = Slou.surface,
    surfaceContainerLow = Slou.surface,
    surfaceContainer = Slou.surface,
    surfaceContainerHigh = Slou.surface,
    surfaceContainerHighest = Slou.passMid,
    inverseSurface = Slou.ink,
    inverseOnSurface = Slou.surface,
    inversePrimary = Slou.brand,
    error = Slou.danger,
    onError = Slou.surface,
    errorContainer = Slou.warnBg,
    onErrorContainer = Slou.danger,
    outline = Slou.muted,
    outlineVariant = Color(0x14282313),   // ink at 8 %
    scrim = Color(0x66282313),
)

// Manrope, like the web (the iPhone uses the system font). Bundled, so it is
// there offline and on the very first launch.
@OptIn(androidx.compose.ui.text.ExperimentalTextApi::class)
private fun manrope(weight: FontWeight) =
    Font(R.font.manrope, weight, variationSettings = FontVariation.Settings(FontVariation.weight(weight.weight)))

val Manrope = FontFamily(
    manrope(FontWeight.Normal), manrope(FontWeight.Medium), manrope(FontWeight.SemiBold), manrope(FontWeight.Bold),
)

private fun style(size: Int, weight: FontWeight, line: Int, tracking: Double = 0.0) =
    TextStyle(fontFamily = Manrope, fontWeight = weight, fontSize = size.sp, lineHeight = line.sp, letterSpacing = tracking.sp)

private val type = Typography(
    displaySmall = style(34, FontWeight.SemiBold, 40, -0.3),
    headlineLarge = style(30, FontWeight.SemiBold, 36, -0.3),
    headlineMedium = style(26, FontWeight.SemiBold, 32, -0.2),
    headlineSmall = style(22, FontWeight.SemiBold, 28, -0.1),
    titleLarge = style(20, FontWeight.SemiBold, 26),
    titleMedium = style(17, FontWeight.SemiBold, 22),
    titleSmall = style(15, FontWeight.SemiBold, 20),
    bodyLarge = style(17, FontWeight.Normal, 24),
    bodyMedium = style(15, FontWeight.Normal, 21),
    bodySmall = style(13, FontWeight.Normal, 18),
    labelLarge = style(16, FontWeight.SemiBold, 20),
    labelMedium = style(13, FontWeight.SemiBold, 16),   // the web's .tag: sentence case, muted
    labelSmall = style(12, FontWeight.Medium, 16),
)

/** The app's motion, short like the web's (150–280 ms). */
object Motion {
    val snappy = spring<Float>(dampingRatio = Spring.DampingRatioNoBouncy, stiffness = Spring.StiffnessMediumLow)
    fun <T> rise() = tween<T>(280, easing = FastOutSlowInEasing)
}

/** "Quitar animaciones" in the phone's settings: everything that moves stands still. */
val LocalReduceMotion = staticCompositionLocalOf { false }

@Composable
fun SlouTheme(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val still = remember {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
    CompositionLocalProvider(LocalReduceMotion provides still) {
        MaterialTheme(
            colorScheme = colors,
            typography = type,
            shapes = Shapes(
                extraSmall = Slou.fieldShape, small = Slou.fieldShape, medium = Slou.tileShape,
                large = Slou.cardShape, extraLarge = Slou.cardShape,
            ),
            content = content,
        )
    }
}

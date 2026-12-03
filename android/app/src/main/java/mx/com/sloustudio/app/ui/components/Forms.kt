package mx.com.sloustudio.app.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.X
import mx.com.sloustudio.app.data.ApiConfig
import mx.com.sloustudio.app.ui.theme.Slou

// The pieces of a form screen, the Android shape of the iPhone's sheets with
// a Form inside: a title bar with "Cerrar", cards for the groups, brand fields.

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FormScreen(title: String, onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    BackHandler(onBack = onClose)
    Scaffold(
        containerColor = Slou.page,
        topBar = {
            TopAppBar(
                title = { Text(title, style = MaterialTheme.typography.titleLarge) },
                navigationIcon = { IconButton(onClick = onClose) { Icon(Lucide.X, contentDescription = "Cerrar") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Slou.page, titleContentColor = Slou.ink, navigationIconContentColor = Slou.ink),
            )
        },
    ) { padding ->
        Column(
            Modifier
                .fillMaxSize()
                .padding(padding)
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            content = content,
        )
    }
}

@Composable
fun Field(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    keyboard: KeyboardType = KeyboardType.Text,
    capitalize: Boolean = true,
    textStyle: TextStyle = MaterialTheme.typography.bodyLarge,
    onSearch: (() -> Unit)? = null,
    contentType: ContentType? = null,
    imeAction: ImeAction? = null,
    onDone: (() -> Unit)? = null,
) {
    var revealPassword by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    val resolvedIme = imeAction ?: when {
        onSearch != null -> ImeAction.Search
        onDone != null -> ImeAction.Done
        else -> ImeAction.Default
    }
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        singleLine = true,
        trailingIcon = if (keyboard == KeyboardType.Password) { { androidx.compose.material3.TextButton(onClick = { revealPassword = !revealPassword }) { Text(if (revealPassword) "Ocultar" else "Mostrar") } } } else null,
        visualTransformation = if (keyboard == KeyboardType.Password && !revealPassword) androidx.compose.ui.text.input.PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        textStyle = textStyle,
        shape = Slou.fieldShape,
        keyboardOptions = KeyboardOptions(
            keyboardType = keyboard,
            capitalization = if (capitalize && keyboard == KeyboardType.Text) KeyboardCapitalization.Words else KeyboardCapitalization.None,
            autoCorrectEnabled = false,
            imeAction = resolvedIme,
        ),
        keyboardActions = KeyboardActions(
            onSearch = onSearch?.let { search -> { search() } },
            onDone = onDone?.let { done -> { done() } },
        ),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = Slou.ink,
            unfocusedBorderColor = Slou.ink.copy(alpha = 0.15f),
            focusedLabelColor = Slou.ink,
            unfocusedLabelColor = Slou.muted,
            cursorColor = Slou.ink,
            focusedContainerColor = Slou.surface,
            unfocusedContainerColor = Slou.surface,
        ),
        modifier = modifier
            .fillMaxWidth()
            .then(if (contentType != null) Modifier.semantics { this.contentType = contentType } else Modifier),
    )
}

/** A label and a switch, like an iOS Toggle row. */
@Composable
fun ToggleRow(checked: Boolean, onChange: (Boolean) -> Unit, label: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f)) { label() }
        Switch(
            checked = checked, onCheckedChange = onChange,
            colors = SwitchDefaults.colors(
                checkedThumbColor = Slou.surface, checkedTrackColor = Slou.ink,
                uncheckedThumbColor = Slou.muted, uncheckedTrackColor = Slou.passMid, uncheckedBorderColor = Slou.ink.copy(alpha = 0.15f),
            ),
        )
    }
}

@Composable
fun ToggleRow(checked: Boolean, onChange: (Boolean) -> Unit, text: String) =
    ToggleRow(checked, onChange) { Text(text, style = MaterialTheme.typography.bodyLarge, color = Slou.ink) }

/** "Acepto el aviso de privacidad", with the notice one tap away (/privacidad). */
@Composable
fun PrivacyToggle(checked: Boolean, onChange: (Boolean) -> Unit) = ToggleRow(checked, onChange) {
    val text: AnnotatedString = buildAnnotatedString {
        append("Acepto el ")
        withLink(LinkAnnotation.Url(ApiConfig.page("privacidad"), TextLinkStyles(SpanStyle(textDecoration = TextDecoration.Underline)))) {
            append("aviso de privacidad")
        }
    }
    Text(text, style = MaterialTheme.typography.bodyLarge, color = Slou.ink)
}

package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.account.ui.INVITE_DAYS
import ch.brickinventoryapp.account.ui.INVITE_EMAIL_MAX
import ch.brickinventoryapp.account.ui.INVITE_NAME_MAX
import ch.brickinventoryapp.account.ui.InviteField
import ch.brickinventoryapp.account.ui.InviteForm
import ch.brickinventoryapp.account.ui.SharesUiState
import ch.brickinventoryapp.account.ui.missing
import ch.brickinventoryapp.account.ui.viewmodel.SharesActions
import ch.brickinventoryapp.account.ui.viewmodel.SharesViewModel
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.util.mailLanguage
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.BoxRow
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.Section
import ch.brickinventoryapp.ui.components.SegmentChoice
import ch.brickinventoryapp.ui.components.Subpage
import ch.brickinventoryapp.ui.components.announce
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.mainButtonColors
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.running

/** „Freigaben“ from More: invite people without an account and look after their access, as on the web. */
@Composable
internal fun SharesRoute(vm: SharesViewModel, snackbarHostState: SnackbarHostState, onBack: () -> Unit) {
    val state by vm.state.collectAsStateWithLifecycle()
    SharesPage(state, vm, snackbarHostState, onBack)
    StepUpRoute(vm.stepUp.collectAsStateWithLifecycle().value, vm)
}

/** The page without its ViewModel, for previews and tests. */
@Composable
internal fun SharesPage(state: SharesUiState, actions: SharesActions, snackbarHostState: SnackbarHostState, onBack: () -> Unit) =
    Subpage(stringResource(R.string.shares_title), snackbarHostState, onBack) {
        Text(
            stringResource(R.string.shares_subtitle),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        val error = state.fetch as? Load.Failure
        // Offline or refused, the page says why and offers a retry instead of a form that cannot send.
        if (error != null) {
            ErrorHint(error.message.sentence(), actions::load, error.kind, error.action)
            return@Subpage
        }
        if (state.fetch is Load.Loading) LinearProgressIndicator(Modifier.fillMaxWidth().heightIn(min = 4.dp))
        if (!state.loaded) return@Subpage
        InviteSection(state, actions)
        SharesList(state, actions)
    }

/** The mail's language follows the app's where the server offers it, else English (see mailLanguage()). */
@Composable
private fun inviteLanguage(offered: List<String>): String = mailLanguage(LocalConfiguration.current.locales[0].language, offered)

@Composable
private fun InviteSection(state: SharesUiState, actions: SharesActions) {
    val form = state.form
    val open = state.mailReady && !state.invite.running
    val focus = remember { InviteField.entries.associateWith { FocusRequester() } }
    val language = inviteLanguage(state.languages)
    Section(stringResource(R.string.shares_new_title)) {
        Text(stringResource(R.string.shares_intro), style = MaterialTheme.typography.bodyMedium)
        if (!state.mailReady) {
            // Above the fields, as the web's note: the locked form is explained before anyone tries it.
            Text(
                stringResource(R.string.shares_mail_missing),
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.announce(),
            )
        }
        InviteText(
            form.email,
            R.string.shares_email,
            Icons.Outlined.Email,
            problem(form, InviteField.EMAIL),
            open,
            focus.getValue(InviteField.EMAIL),
            KeyboardType.Email,
        ) { actions.edit(form.copy(email = it.take(INVITE_EMAIL_MAX))) }
        InviteText(
            form.inviteeName,
            R.string.shares_invitee_name,
            Icons.Outlined.Person,
            problem(form, InviteField.INVITEE),
            open,
            focus.getValue(InviteField.INVITEE),
        ) { actions.edit(form.copy(inviteeName = it.take(INVITE_NAME_MAX))) }
        InviteText(form.ownerName, R.string.shares_owner_name, Icons.Outlined.Badge, null, open, null) {
            actions.edit(form.copy(ownerName = it.take(INVITE_NAME_MAX)))
        }
        ViewChoice(form, open, focus.getValue(InviteField.VIEWS), actions)
        Text(stringResource(R.string.shares_validity), style = MaterialTheme.typography.titleSmall)
        SegmentChoice(
            INVITE_DAYS.map { it to pluralStringResource(R.plurals.shares_days, it, it) },
            form.validDays,
            { actions.edit(form.copy(validDays = it)) },
            enabled = open,
        )
        state.invite.errorMessage?.let { ErrorMessage(it) }
        Button(
            onClick = {
                form.missing().firstOrNull()?.let { focus.getValue(it).requestFocus() }
                actions.invite(language)
            },
            enabled = open,
            colors = mainButtonColors(),
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        ) {
            Icon(Icons.AutoMirrored.Outlined.Send, null)
            Text(stringResource(R.string.shares_invite), Modifier.padding(start = 8.dp), fontWeight = FontWeight.SemiBold)
        }
    }
}

/** What stands under a field: the server's refusal, else what is missing once „Einladen“ was tapped. */
@Composable
private fun problem(form: InviteForm, field: InviteField): String? {
    form.refused[field]?.let { return it.sentence() }
    if (!form.checked || field !in form.missing()) return null
    return Message.Resource(
        when (field) {
            InviteField.EMAIL -> R.string.shares_email_missing
            InviteField.INVITEE -> R.string.shares_name_missing
            InviteField.VIEWS -> R.string.shares_views_missing
        }
    ).sentence()
}

@Composable
private fun InviteText(
    value: String,
    label: Int,
    symbol: ImageVector,
    problem: String?,
    enabled: Boolean,
    focus: FocusRequester?,
    keyboard: KeyboardType = KeyboardType.Text,
    onValue: (String) -> Unit,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValue,
        label = { Text(stringResource(label)) },
        leadingIcon = { Icon(symbol, null) },
        isError = problem != null,
        supportingText = problem?.let { { Text(it, Modifier.announce()) } },
        enabled = enabled,
        singleLine = true,
        shape = Shapes.field,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard),
        modifier = Modifier.fillMaxWidth().let { m -> focus?.let { m.focusRequester(it) } ?: m },
    )
}

/** The areas a guest may see; vouchers are not among them, the server never shares them. */
@Composable
private fun ViewChoice(form: InviteForm, enabled: Boolean, focus: FocusRequester, actions: SharesActions) {
    Text(stringResource(R.string.shares_views), style = MaterialTheme.typography.titleSmall)
    Column {
        SharedView.entries.forEachIndexed { i, view ->
            BoxRow(
                stringResource(viewName(view)),
                view in form.views,
                { on -> actions.edit(form.copy(views = if (on) form.views + view else form.views - view)) },
                modifier = if (i == 0) Modifier.focusRequester(focus) else Modifier,
                enabled = enabled,
            )
        }
        problem(form, InviteField.VIEWS)?.let { ErrorMessage(it) }
        BoxRow(
            stringResource(R.string.shares_purchase_prices),
            form.pricesShown,
            { actions.edit(form.copy(showPurchasePrices = it)) },
            enabled = enabled && SharedView.FINANCES in form.views,
        )
    }
}

internal fun viewName(view: SharedView): Int = when (view) {
    SharedView.SETS -> R.string.share_view_sets
    SharedView.PARTS -> R.string.share_view_parts
    SharedView.MINIFIGS -> R.string.share_view_minifigs
    SharedView.WANTED -> R.string.share_view_wanted
    SharedView.FINANCES -> R.string.share_view_finances
}

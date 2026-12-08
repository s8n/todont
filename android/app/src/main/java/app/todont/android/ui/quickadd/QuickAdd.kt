package app.todont.android.ui.quickadd

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import app.todont.android.App
import app.todont.android.data.Snapshot
import app.todont.android.data.labelsJson
import app.todont.android.data.recurrenceJson
import app.todont.android.logic.NamedRef
import app.todont.android.logic.QuickAddContext
import app.todont.android.logic.Span
import app.todont.android.logic.parseQuickAdd
import app.todont.android.logic.plainText
import app.todont.android.ui.common.DateSheet
import app.todont.android.ui.common.DueChoice
import app.todont.android.ui.common.LabelsDialog
import app.todont.android.ui.common.Pill
import app.todont.android.ui.common.PriorityDialog
import app.todont.android.ui.common.ProjectPickerSheet
import app.todont.android.ui.common.describeDue
import app.todont.android.ui.main.Sheet
import app.todont.android.ui.theme.TodontColors
import app.todont.android.ui.theme.extra
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Tints the pieces Quick Add recognized, so it is plain what will become a date, a project or a label. */
private class Highlighter(private val spans: List<Span>, private val colors: TodontColors) : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val out = buildAnnotatedString {
            append(text.text)
            for (sp in spans) {
                if (sp.start >= sp.end || sp.end > text.length) continue
                val c = when (sp.kind) {
                    "priority" -> colors.p1
                    "date", "deadline", "reminder", "duration" -> colors.accentText
                    "label" -> colors.link
                    else -> colors.link
                }
                addStyle(SpanStyle(color = c, background = c.copy(alpha = 0.14f)), sp.start, sp.end)
            }
        }
        return TransformedText(out, OffsetMapping.Identity)
    }
}

/**
 * The Quick Add field with its chips. Everything can be typed
 * ("milk tomorrow #shopping list p2 @errand"); the chips show what was
 * understood and let the same things be set by tapping instead.
 */
@Composable
fun QuickAddPanel(
    app: App,
    s: Snapshot,
    today: String,
    defaultProjectId: String?,
    defaultSectionId: String? = null,
    parentId: String? = null,
    initialText: String = "",
    onAdded: (message: String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var field by remember { mutableStateOf(TextFieldValue(initialText, TextRange(initialText.length))) }
    var pickedPlace by remember { mutableStateOf<Pair<String, String?>?>(null) }
    var pickedDue by remember { mutableStateOf<DueChoice?>(null) }
    var pickedPriority by remember { mutableStateOf<Int?>(null) }
    var pickedLabels by remember { mutableStateOf(emptyList<String>()) }
    var dialog by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }

    val parent = parentId?.let { s.task(it) }
    val base = parent?.projectId ?: pickedPlace?.first ?: defaultProjectId?.takeIf { s.project(it) != null } ?: s.inbox?.id
    val ctx = remember(s, today, base) {
        QuickAddContext(
            today = today,
            projects = s.projects.map { NamedRef(it.id, it.name) },
            sections = s.allSections.map { NamedRef(it.id, it.name, it.projectId) },
            users = s.t.users.values.map { NamedRef(it.id, it.name) },
            defaultProjectId = base,
        )
    }
    val parsed = remember(field.text, ctx) { parseQuickAdd(field.text, ctx) }

    // What was typed wins over what was tapped; a subtask always goes where its parent is.
    val projectId = parent?.projectId ?: parsed.projectId ?: base
    val sectionId = when {
        parent != null -> parent.sectionId
        parsed.sectionId != null -> parsed.sectionId
        parsed.projectId != null && parsed.projectId != base -> null
        pickedPlace != null -> pickedPlace?.second
        else -> defaultSectionId
    }
    val due = if (parsed.dueDate != null) DueChoice(parsed.dueDate, parsed.dueTime, parsed.recurrence) else pickedDue
    val priority = parsed.priority ?: pickedPriority
    val labels = (parsed.labels + pickedLabels).distinct()
    val project = s.project(projectId)

    fun submit() {
        val title = parsed.title
        if (title.isBlank() || projectId == null) return
        val extra = buildJsonObject {
            if (priority != null) put("priority", priority)
            if (labels.isNotEmpty()) put("labels", labelsJson(labels))
            if (due?.date != null) {
                put("dueDate", due.date); put("dueTime", due.time); put("recurrence", recurrenceJson(due.recurrence))
            }
            if (parsed.deadline != null) put("deadline", parsed.deadline)
            if (parsed.durationMin != null) put("durationMin", parsed.durationMin)
            // The server drops an assignee who is not in the project; so does the local apply.
            if (parsed.assigneeId != null) put("assigneeId", parsed.assigneeId)
        }
        val reminders = parsed.reminders.map { it.at to it.minutesBefore }
        scope.launch {
            app.actions.addTask(title, projectId, sectionId, parentId, extra, reminders)
            onAdded("Added \"${plainText(title)}\" to ${if (parent != null) "\"${plainText(parent.title)}\"" else project?.name ?: "inbox"}")
        }
        field = TextFieldValue("")
    }

    val colors = extra
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).padding(vertical = 10.dp)) {
                if (field.text.isEmpty()) {
                    Text(
                        if (parent != null) "Subtask name" else "Task name, e.g. milk tomorrow #shopping p2",
                        style = MaterialTheme.typography.bodyLarge, color = extra.muted,
                    )
                }
                BasicTextField(
                    field,
                    {
                        // A hardware Enter arrives as a line break rather than the Done action.
                        if (it.text.contains('\n')) submit() else field = it
                    },
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                    cursorBrush = SolidColor(extra.accentText),
                    visualTransformation = remember(parsed.spans, colors) { Highlighter(parsed.spans.toList(), colors) },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done, capitalization = KeyboardCapitalization.Sentences),
                    keyboardActions = KeyboardActions(onDone = { submit() }),
                    maxLines = 4,
                    modifier = Modifier.fillMaxWidth().focusRequester(focus),
                )
            }
            Spacer(Modifier.width(8.dp))
            FilledIconButton(
                { submit() }, enabled = parsed.title.isNotBlank(),
                colors = IconButtonDefaults.filledIconButtonColors(containerColor = extra.accent, contentColor = extra.onAccent),
            ) { Icon(Icons.AutoMirrored.Outlined.Send, "Add task") }
        }
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (parent == null) {
                Pill((project?.name ?: "Inbox") + (sectionId?.let { id -> s.t.sections[id]?.name }?.let { " / $it" } ?: "")) { dialog = "project" }
            }
            Pill(due?.let { describeDue(it, today) } ?: "Date", selected = due?.date != null) { dialog = "date" }
            Pill(priority?.let { "p$it" } ?: "Priority", selected = priority != null, color = priority?.let { extra.priority(it) }) { dialog = "priority" }
            Pill(if (labels.isEmpty()) "Labels" else labels.joinToString(" ") { "@$it" }, selected = labels.isNotEmpty()) { dialog = "labels" }
        }
    }

    when (dialog) {
        "project" -> ProjectPickerSheet("Add to…", s, { dialog = "" }) { p, sec -> pickedPlace = p to sec; dialog = "" }
        "date" -> DateSheet(due ?: DueChoice(null, null, null), today, { dialog = "" }) { pickedDue = it }
        "priority" -> PriorityDialog(priority, { dialog = "" }) { pickedPriority = it }
        "labels" -> LabelsDialog(s.labelNames, pickedLabels, { dialog = "" }) { pickedLabels = it }
    }
}

/** Quick Add as a sheet inside the app. It stays open after adding, so several tasks can be entered in a row. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun QuickAddSheet(s: Snapshot, today: String, request: Sheet.QuickAdd, onDismiss: () -> Unit) {
    val app = App.of(androidx.compose.ui.platform.LocalContext.current)
    var last by remember { mutableStateOf<String?>(null) }
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), dragHandle = null) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding().padding(top = 8.dp)) {
            QuickAddPanel(app, s, today, request.projectId, request.sectionId, request.parentId) { last = it }
            Text(
                last ?: " ", style = MaterialTheme.typography.bodySmall, color = extra.muted, maxLines = 1,
                modifier = Modifier.padding(horizontal = 16.dp).padding(bottom = 8.dp),
            )
        }
    }
}

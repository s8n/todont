package zone.ave.todont.ui.quickadd

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Sell
import androidx.compose.material.icons.outlined.Tag
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import zone.ave.todont.App
import zone.ave.todont.data.Snapshot
import zone.ave.todont.data.labelsJson
import zone.ave.todont.data.recurrenceJson
import zone.ave.todont.logic.NamedRef
import zone.ave.todont.logic.QuickAddContext
import zone.ave.todont.logic.Span
import zone.ave.todont.logic.orderBetween
import zone.ave.todont.logic.parseQuickAdd
import zone.ave.todont.logic.plainText
import zone.ave.todont.ui.common.AccentButton
import zone.ave.todont.ui.common.AssigneeDialog
import zone.ave.todont.ui.common.Chip
import zone.ave.todont.ui.common.DateSheet
import zone.ave.todont.ui.common.DueChoice
import zone.ave.todont.ui.common.LabelsDialog
import zone.ave.todont.ui.common.PriorityDialog
import zone.ave.todont.ui.common.ProjectPickerSheet
import zone.ave.todont.ui.common.describeDue
import zone.ave.todont.ui.main.Sheet
import zone.ave.todont.ui.theme.TodontColors
import zone.ave.todont.ui.theme.extra
import zone.ave.todont.ui.theme.projectColor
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
 * The add-task view, laid out like the web app's editor: a bold name, a
 * description, a row of chips, and at the foot the project on the left and
 * the add button on the right. The name is read as Quick Add text
 * ("milk tomorrow #shopping list p2 @errand"): what was understood is tinted
 * in the field and shows in the chips, which set the same things by tapping.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun QuickAddPanel(
    app: App,
    s: Snapshot,
    today: String,
    defaultProjectId: String?,
    defaultSectionId: String? = null,
    parentId: String? = null,
    initialText: String = "",
    /** The day the task gets unless the text or the date chip says otherwise. */
    defaultDue: String? = null,
    /** Where among its siblings the first task goes; later ones follow it. Null puts them at the end. */
    sortOrder: Double? = null,
    onAdded: (message: String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var field by remember { mutableStateOf(TextFieldValue(initialText, TextRange(initialText.length))) }
    var description by remember { mutableStateOf("") }
    var pickedPlace by remember { mutableStateOf<Pair<String, String?>?>(null) }
    var pickedDue by remember { mutableStateOf(defaultDue?.let { DueChoice(it, null, null) }) }
    var pickedPriority by remember { mutableStateOf<Int?>(null) }
    var pickedLabels by remember { mutableStateOf(emptyList<String>()) }
    var pickedAssignee by remember { mutableStateOf<String?>(null) }
    var nextOrder by remember { mutableStateOf(sortOrder) }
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
    val shared = projectId != null && s.isShared(projectId)
    val assigneeId = (parsed.assigneeId ?: pickedAssignee)?.takeIf { id -> projectId != null && s.membersOf(projectId).any { it.userId == id } }
    // The preset position only means something in the place it was measured for.
    val placed = nextOrder != null && projectId == (parent?.projectId ?: defaultProjectId) && sectionId == (parent?.sectionId ?: defaultSectionId)

    fun submit() {
        val title = parsed.title
        if (title.isBlank() || projectId == null) return
        val extra = buildJsonObject {
            if (description.isNotBlank()) put("description", description.trim())
            if (priority != null) put("priority", priority)
            if (labels.isNotEmpty()) put("labels", labelsJson(labels))
            if (due?.date != null) {
                put("dueDate", due.date); put("dueTime", due.time); put("recurrence", recurrenceJson(due.recurrence))
            }
            if (parsed.deadline != null) put("deadline", parsed.deadline)
            if (parsed.durationMin != null) put("durationMin", parsed.durationMin)
            // The server drops an assignee who is not in the project; so does the local apply.
            if (assigneeId != null) put("assigneeId", assigneeId)
            if (placed) put("sortOrder", nextOrder)
        }
        val reminders = parsed.reminders.map { it.at to it.minutesBefore }
        if (placed) {
            // The next task typed goes right below this one: halfway to the sibling that follows.
            val at = nextOrder!!
            val siblings = if (parentId != null) s.children[parentId].orEmpty() else s.topLevel(projectId, sectionId)
            nextOrder = orderBetween(at, siblings.map { it.sortOrder }.filter { it > at }.minOrNull())
        }
        scope.launch {
            app.actions.addTask(title, projectId, sectionId, parentId, extra, reminders)
            onAdded("Added \"${plainText(title)}\" to ${if (parent != null) "\"${plainText(parent.title)}\"" else project?.name ?: "inbox"}")
        }
        // Ready for the next one in the same place; a preset day stays, the rest starts over.
        field = TextFieldValue("")
        description = ""
        pickedDue = defaultDue?.let { DueChoice(it, null, null) }
        pickedPriority = null
        pickedLabels = emptyList()
        pickedAssignee = null
    }

    val colors = extra
    val nameStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 18.sp, lineHeight = 25.sp, fontWeight = FontWeight(600))
    val descStyle = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, lineHeight = 21.sp)
    Column(Modifier.fillMaxWidth()) {
        Box(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 18.dp)) {
            if (field.text.isEmpty()) Text(if (parent != null) "Subtask name" else "Task name", style = nameStyle, color = extra.muted)
            BasicTextField(
                field,
                {
                    // A hardware Enter arrives as a line break rather than the Done action.
                    if (it.text.contains('\n')) submit() else field = it
                },
                textStyle = nameStyle.copy(color = MaterialTheme.colorScheme.onSurface),
                cursorBrush = SolidColor(extra.accentText),
                visualTransformation = remember(parsed.spans, colors) { Highlighter(parsed.spans.toList(), colors) },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done, capitalization = KeyboardCapitalization.Sentences),
                keyboardActions = KeyboardActions(onDone = { submit() }),
                maxLines = 4,
                modifier = Modifier.fillMaxWidth().focusRequester(focus),
            )
        }
        Box(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 8.dp)) {
            if (description.isEmpty()) Text("Description", style = descStyle, color = extra.muted)
            BasicTextField(
                description, { description = it },
                textStyle = descStyle.copy(color = MaterialTheme.colorScheme.onSurface),
                cursorBrush = SolidColor(extra.accentText),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                maxLines = 6,
                modifier = Modifier.fillMaxWidth(),
            )
        }
        FlowRow(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip(
                due?.let { describeDue(it, today) } ?: "Date", icon = Icons.Outlined.CalendarToday, selected = due?.date != null,
                color = if (due?.date != null && due.date < today) extra.danger else null,
            ) { dialog = "date" }
            Chip(
                priority?.let { "P$it" } ?: "Priority", icon = Icons.Outlined.Flag, selected = priority != null && priority < 4,
                iconTint = priority?.let { extra.priority(it) },
            ) { dialog = "priority" }
            Chip(if (labels.isEmpty()) "Labels" else labels.joinToString(", "), icon = Icons.Outlined.Sell, selected = labels.isNotEmpty()) { dialog = "labels" }
            if (shared) {
                Chip(assigneeId?.let { s.user(it)?.name ?: "Someone" } ?: "Assign", icon = Icons.Outlined.Person, selected = assigneeId != null) { dialog = "assignee" }
            }
        }
        HorizontalDivider(color = extra.lineSoft)
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 16.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (parent == null) {
                Chip(
                    (project?.name ?: "Inbox") + (sectionId?.let { id -> s.t.sections[id]?.name }?.let { " / $it" } ?: ""),
                    Modifier.weight(1f, fill = false),
                    icon = if (project == null || project.isInbox) Icons.Outlined.Inbox else Icons.Outlined.Tag,
                    iconTint = if (project == null || project.isInbox) extra.muted else projectColor(project.color),
                    quiet = true,
                ) { dialog = "project" }
            } else {
                Text(
                    "In \"${plainText(parent.title)}\"", Modifier.weight(1f, fill = false).padding(start = 8.dp),
                    style = MaterialTheme.typography.bodyMedium, color = extra.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.weight(1f))
            Spacer(Modifier.width(12.dp))
            AccentButton(if (parent != null) "Add subtask" else "Add task", { submit() }, enabled = parsed.title.isNotBlank())
        }
    }

    when (dialog) {
        "project" -> ProjectPickerSheet("Add to…", s, { dialog = "" }) { p, sec -> pickedPlace = p to sec; dialog = "" }
        "date" -> DateSheet(due ?: DueChoice(null, null, null), today, { dialog = "" }) { pickedDue = it }
        "priority" -> PriorityDialog(priority, { dialog = "" }) { pickedPriority = it }
        "labels" -> LabelsDialog(s.labelNames, pickedLabels, { dialog = "" }) { pickedLabels = it }
        "assignee" -> AssigneeDialog(s, projectId, assigneeId, { dialog = "" }) { pickedAssignee = it }
    }
}

/** Quick Add as a sheet inside the app. It stays open after adding, so several tasks can be entered in a row. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun QuickAddSheet(s: Snapshot, today: String, request: Sheet.QuickAdd, onDismiss: () -> Unit) {
    val app = App.of(androidx.compose.ui.platform.LocalContext.current)
    var last by remember { mutableStateOf<String?>(null) }
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), dragHandle = null) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding()) {
            QuickAddPanel(app, s, today, request.projectId, request.sectionId, request.parentId, defaultDue = request.dueDate, sortOrder = request.sortOrder) { last = it }
            if (last != null) {
                Text(
                    last ?: "", style = MaterialTheme.typography.bodySmall, color = extra.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 20.dp).padding(bottom = 10.dp),
                )
            }
        }
    }
}

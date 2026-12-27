package zone.ave.todont.ui.quickadd

import android.widget.Toast
import zone.ave.todont.logic.QuickAddResult
import zone.ave.todont.logic.pastedLines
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
internal class Highlighter(private val spans: List<Span>, private val colors: TodontColors) : VisualTransformation {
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

/** What a task added from Quick Add gets besides its title. */
private class Fields(
    val projectId: String?, val sectionId: String?, val due: DueChoice?, val priority: Int?,
    val labels: List<String>, val assigneeId: String?, val placed: Boolean,
)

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
    /** On every task added here, unless the labels chip takes it off. */
    defaultLabel: String? = null,
    /** Where among its siblings the first task goes; later ones follow it. Null puts them at the end. */
    sortOrder: Double? = null,
    /** `many`: several pasted lines at once. */
    onAdded: (message: String, many: Boolean) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var field by remember { mutableStateOf(TextFieldValue(initialText, TextRange(initialText.length))) }
    var description by remember { mutableStateOf("") }
    var pickedPlace by remember { mutableStateOf<Pair<String, String?>?>(null) }
    // What was tapped; null follows the text, and a choice without a date means none.
    var pickedDue by remember { mutableStateOf<DueChoice?>(null) }
    var pickedPriority by remember { mutableStateOf<Int?>(null) }
    var pickedLabels by remember { mutableStateOf<List<String>?>(null) }
    // Paired, so that nobody can be chosen too.
    var pickedAssignee by remember { mutableStateOf<Pair<String?, Unit>?>(null) }
    // Text that stays in the name because something else was chosen for it.
    var ignore by remember { mutableStateOf(emptyList<String>()) }
    var nextOrder by remember { mutableStateOf(sortOrder) }
    var dialog by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }

    val parent = parentId?.let { s.task(it) }
    val base = parent?.projectId ?: pickedPlace?.first ?: defaultProjectId?.takeIf { s.project(it) != null } ?: s.inbox?.id
    val ctx = remember(s, today, base, ignore) {
        QuickAddContext(
            today = today,
            projects = s.projects.map { NamedRef(it.id, it.name) },
            sections = s.allSections.map { NamedRef(it.id, it.name, it.projectId) },
            users = s.t.users.values.map { NamedRef(it.id, it.name) },
            defaultProjectId = base,
            ignore = ignore,
        )
    }
    val parsed = remember(field.text, ctx) { parseQuickAdd(field.text, ctx) }

    /** What was tapped wins over what was typed, and the words typed for it stay in the name, as on the web. */
    fun forget(vararg kinds: String) {
        ignore = ignore + parsed.spans.filter { it.kind in kinds }.map { field.text.substring(it.start, it.end) }
    }
    /** What a task gets: from the chips, else from its own text, else the presets. */
    fun resolve(p: QuickAddResult): Fields {
        // A subtask always goes where its parent is.
        val inProject = parent?.projectId ?: pickedPlace?.first ?: p.projectId ?: base
        val inSection = when {
            parent != null -> parent.sectionId
            pickedPlace != null -> pickedPlace?.second ?: p.sectionId
            p.sectionId != null -> p.sectionId
            p.projectId != null && p.projectId != base -> null
            else -> defaultSectionId
        }
        return Fields(
            inProject, inSection,
            due = pickedDue ?: p.dueDate?.let { DueChoice(it, p.dueTime, p.recurrence) } ?: defaultDue?.let { DueChoice(it, null, null) },
            priority = pickedPriority ?: p.priority,
            labels = ((pickedLabels ?: listOfNotNull(defaultLabel)) + p.labels).distinct(),
            assigneeId = (if (pickedAssignee != null) pickedAssignee?.first else p.assigneeId)
                ?.takeIf { id -> inProject != null && s.membersOf(inProject).any { it.userId == id } },
            // The preset position only means something in the place it was measured for.
            placed = nextOrder != null && inProject == (parent?.projectId ?: defaultProjectId) && inSection == (parent?.sectionId ?: defaultSectionId),
        )
    }
    val fields = resolve(parsed)
    val projectId = fields.projectId
    val sectionId = fields.sectionId
    val due = fields.due
    val priority = fields.priority
    val labels = fields.labels
    val assigneeId = fields.assigneeId
    val project = s.project(projectId)
    val shared = projectId != null && s.isShared(projectId)

    /** Queue one task from its text; what comes back adds it. */
    fun prepare(p: QuickAddResult, notes: String): (suspend () -> Unit)? {
        val f = resolve(p)
        val into = f.projectId
        if (p.title.isBlank() || into == null) return null
        val more = buildJsonObject {
            if (notes.isNotBlank()) put("description", notes.trim())
            if (f.priority != null) put("priority", f.priority)
            if (f.labels.isNotEmpty()) put("labels", labelsJson(f.labels))
            if (f.due?.date != null) {
                put("dueDate", f.due.date); put("dueTime", f.due.time); put("recurrence", recurrenceJson(f.due.recurrence))
            }
            if (p.deadline != null) put("deadline", p.deadline)
            if (p.durationMin != null) put("durationMin", p.durationMin)
            // The server drops an assignee who is not in the project; so does the local apply.
            if (f.assigneeId != null) put("assigneeId", f.assigneeId)
            if (f.placed) put("sortOrder", nextOrder)
        }
        if (f.placed) {
            // The next task typed goes right below this one: halfway to the sibling that follows.
            val at = nextOrder!!
            val siblings = if (parentId != null) s.children[parentId].orEmpty() else s.topLevel(into, f.sectionId)
            nextOrder = orderBetween(at, siblings.map { it.sortOrder }.filter { it > at }.minOrNull())
        }
        return { app.actions.addTask(p.title, into, f.sectionId, parentId, more, p.reminders.map { it.at to it.minutesBefore }) }
    }

    fun submit() {
        val title = parsed.title
        val add = prepare(parsed, description) ?: return
        val place = if (parent != null) "\"${plainText(parent.title)}\"" else project?.name ?: "inbox"
        scope.launch {
            add()
            onAdded("Added \"${plainText(title)}\" to $place", false)
        }
        // Ready for the next one in the same place; a preset day or label stays, the rest starts over.
        field = TextFieldValue("")
        description = ""
        ignore = emptyList()
        pickedDue = null
        pickedPriority = null
        pickedLabels = null
        pickedAssignee = null
    }

    /** One task per pasted line. What was typed before stays in the field. */
    fun paste(lines: List<String>) {
        val adds = lines.mapNotNull { prepare(parseQuickAdd(it, ctx), "") }
        scope.launch {
            for (add in adds) add()
            onAdded("Added ${adds.size} tasks", true)
        }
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
                    // A hardware Enter arrives as a line break rather than the Done action; pasted lines bring some too.
                    if (it.text.contains('\n')) {
                        val lines = pastedLines(field.text, it.text)
                        when (lines.size) {
                            0 -> submit()
                            1 -> it.text.replace(Regex("\\s*\\n\\s*"), " ").trim().let { one -> field = TextFieldValue(one, TextRange(one.length)) }
                            else -> paste(lines)
                        }
                    } else field = it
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
                due?.takeIf { it.date != null }?.let { describeDue(it, today) } ?: "Date", icon = Icons.Outlined.CalendarToday, selected = due?.date != null,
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
        // SpaceBetween, not a weighted spacer: the project chip is weighted too, and two weights split the row,
        // leaving the chip's unused half as a gap after the button.
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 16.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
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
            Spacer(Modifier.width(12.dp))
            AccentButton(if (parent != null) "Add subtask" else "Add task", { submit() }, enabled = parsed.title.isNotBlank())
        }
    }

    when (dialog) {
        "project" -> ProjectPickerSheet("Add to…", s, { dialog = "" }) { p, sec -> forget("project", "section"); pickedPlace = p to sec; dialog = "" }
        "date" -> DateSheet(due ?: DueChoice(null, null, null), today, { dialog = "" }) { forget("date"); pickedDue = it }
        "priority" -> PriorityDialog(priority, { dialog = "" }) { forget("priority"); pickedPriority = it }
        "labels" -> LabelsDialog(s.labelNames, labels, { dialog = "" }) { forget("label"); pickedLabels = it }
        "assignee" -> AssigneeDialog(s, projectId, assigneeId, { dialog = "" }) { forget("assignee"); pickedAssignee = it to Unit }
    }
}

/** Quick Add as a sheet inside the app. It stays open after adding, so several tasks can be entered in a row. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun QuickAddSheet(s: Snapshot, today: String, request: Sheet.QuickAdd, onDismiss: () -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val app = App.of(context)
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), dragHandle = null) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding()) {
            QuickAddPanel(app, s, today, request.projectId, request.sectionId, request.parentId, defaultDue = request.dueDate, defaultLabel = request.label, sortOrder = request.sortOrder) { message, many ->
                // The field empties when one is added; pasted lines leave no trace on the sheet.
                if (many) Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
            }
        }
    }
}

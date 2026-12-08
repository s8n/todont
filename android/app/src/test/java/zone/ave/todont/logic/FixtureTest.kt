// Replays fixtures/*.json, the golden files generated from the TypeScript in
// packages/shared. Every case must come out exactly as the TypeScript made it.

package zone.ave.todont.logic

import zone.ave.todont.data.J
import zone.ave.todont.data.JCompact
import zone.ave.todont.data.Recurrence
import zone.ave.todont.data.Task
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.ZoneOffset

class FixtureTest {
    private fun load(name: String): JsonObject {
        val dir = System.getProperty("todont.fixtures") ?: "../../fixtures"
        return J.parseToJsonElement(File(dir, "$name.json").readText()).jsonObject
    }

    private fun JsonElement?.strOrNull(): String? = if (this == null || this is JsonNull) null else jsonPrimitive.content

    private fun recJson(r: Recurrence?): JsonElement =
        if (r == null) JsonNull else JCompact.encodeToJsonElement(Recurrence.serializer(), r)

    private fun matchJson(m: DateMatch?): JsonElement =
        if (m == null) JsonNull
        else buildJsonObject {
            put("len", m.len)
            put("date", m.date)
            put("time", m.time)
            put("recurrence", recJson(m.recurrence))
        }

    @Test
    fun nldate() {
        val f = load("nldate")
        val today = f["today"]!!.jsonPrimitive.content
        val cases = f["cases"]!!.jsonArray
        assertTrue(cases.size > 100)
        for (c in cases) {
            val input = c.jsonObject["input"]!!.jsonPrimitive.content
            assertEquals("parseDate(\"$input\")", c.jsonObject["out"], matchJson(parseDate(input, today)))
        }
    }

    private fun refs(a: JsonElement?): List<NamedRef> = (a as? JsonArray ?: JsonArray(emptyList())).map {
        val o = it.jsonObject
        NamedRef(o["id"]!!.jsonPrimitive.content, o["name"]!!.jsonPrimitive.content, o["projectId"].strOrNull())
    }

    @Test
    fun quickadd() {
        val f = load("quickadd")
        val base = f["context"]!!.jsonObject
        val cases = f["cases"]!!.jsonArray
        assertTrue(cases.size > 40)
        for (c in cases) {
            val o = c.jsonObject
            val text = o["text"]!!.jsonPrimitive.content
            val ctxJson = JsonObject(base + ((o["ctx"] as? JsonObject) ?: emptyMap()))
            val ctx = QuickAddContext(
                today = ctxJson["today"]!!.jsonPrimitive.content,
                projects = refs(ctxJson["projects"]),
                sections = refs(ctxJson["sections"]),
                users = refs(ctxJson["users"]),
                defaultProjectId = ctxJson["defaultProjectId"].strOrNull(),
                dates = ctxJson["dates"]?.jsonPrimitive?.boolean ?: true,
                ignore = (ctxJson["ignore"] as? JsonArray)?.map { it.jsonPrimitive.content } ?: emptyList(),
            )
            val r = parseQuickAdd(text, ctx)
            val got = buildJsonObject {
                put("title", r.title)
                put("projectId", r.projectId)
                put("sectionId", r.sectionId)
                put("labels", JsonArray(r.labels.map { JsonPrimitive(it) }))
                put("priority", r.priority)
                put("dueDate", r.dueDate)
                put("dueTime", r.dueTime)
                put("recurrence", recJson(r.recurrence))
                put("deadline", r.deadline)
                put("durationMin", r.durationMin)
                put("assigneeId", r.assigneeId)
                put("reminders", buildJsonArray {
                    for (x in r.reminders) add(buildJsonObject {
                        put("kind", x.kind); put("at", x.at); put("minutesBefore", x.minutesBefore)
                    })
                })
                put("spans", buildJsonArray {
                    for (s in r.spans) add(buildJsonObject { put("start", s.start); put("end", s.end); put("kind", s.kind) })
                })
            }
            assertEquals("parseQuickAdd(\"$text\")", o["out"], got)
        }
    }

    @Test
    fun recurrence() {
        val f = load("recurrence")
        val next = f["next"]!!.jsonArray
        assertTrue(next.size >= 140)
        for (c in next) {
            val o = c.jsonObject
            val rule = J.decodeFromJsonElement(Recurrence.serializer(), o["rule"]!!)
            val got = nextOccurrence(rule, o["due"].strOrNull(), o["today"]!!.jsonPrimitive.content)
            assertEquals("nextOccurrence $o", o["out"].strOrNull(), got)
        }
        for (c in f["first"]!!.jsonArray) {
            val o = c.jsonObject
            val rule = J.decodeFromJsonElement(Recurrence.serializer(), o["rule"]!!)
            assertEquals("firstOccurrence $o", o["out"].strOrNull(), firstOccurrence(rule, o["today"]!!.jsonPrimitive.content))
        }
        val anchor = f["anchor"]!!.jsonArray
        assertTrue(anchor.isNotEmpty())
        for (c in anchor) {
            val o = c.jsonObject
            val rule = J.decodeFromJsonElement(Recurrence.serializer(), o["rule"]!!)
            val want = J.decodeFromJsonElement(Recurrence.serializer(), o["out"]!!)
            assertEquals("anchorRule $o", want, anchorRule(rule, o["due"].strOrNull()))
        }
        for (c in f["formatDue"]!!.jsonArray) {
            val o = c.jsonObject
            val got = formatDue(o["date"]!!.jsonPrimitive.content, o["today"]!!.jsonPrimitive.content, o["time"].strOrNull())
            assertEquals("formatDue $o", o["out"]!!.jsonPrimitive.content, got)
        }
    }

    @Test
    fun filter() {
        val f = load("filter")
        fun names(key: String): Map<String, String> = f[key]!!.jsonObject.mapValues { it.value.jsonPrimitive.content }
        val projects = names("projects")
        val sections = names("sections")
        val users = names("users")
        val shared = f["shared"]!!.jsonArray.map { it.jsonPrimitive.content }.toSet()
        val base = f["base"]!!.jsonObject
        val tasks = f["tasks"]!!.jsonArray.map { J.decodeFromJsonElement(Task.serializer(), JsonObject(base + it.jsonObject)) }
        val ctx = FilterContext(
            today = f["today"]!!.jsonPrimitive.content,
            me = f["me"]!!.jsonPrimitive.content,
            projectName = { projects[it] },
            sectionName = { sections[it] },
            userName = { users[it] },
            isShared = { it in shared },
            dateOf = { Instant.ofEpochMilli(it).atOffset(ZoneOffset.UTC).toLocalDate().toString() },
        )
        val cases = f["cases"]!!.jsonArray
        assertTrue(cases.size > 50)
        for (c in cases) {
            val o = c.jsonObject
            val query = o["query"]!!.jsonPrimitive.content
            assertEquals("filterError(\"$query\")", o["error"].strOrNull(), filterError(query))
            if (o["error"].strOrNull() != null) continue
            val groups = parseFilter(query)
            assertEquals("groups of \"$query\"", o["groups"]!!.jsonArray.map { it.jsonPrimitive.content }, groups.map { it.text })
            val want = o["matches"]!!.jsonArray.map { g -> g.jsonArray.map { it.jsonPrimitive.int } }
            val got = groups.map { g -> tasks.indices.filter { g.test(tasks[it], ctx) } }
            assertEquals("matches of \"$query\"", want, got)
        }
    }

    private fun inlineJson(nodes: List<Inline>): JsonArray = buildJsonArray {
        for (n in nodes) add(
            buildJsonObject {
                when (n) {
                    is Inline.Text -> { put("t", "text"); put("text", n.text) }
                    is Inline.Link -> { put("t", "link"); put("text", n.text); put("url", n.url) }
                    is Inline.Code -> { put("t", "code"); put("text", n.text) }
                    is Inline.Styled -> { put("t", n.t); put("children", inlineJson(n.children)) }
                }
            },
        )
    }

    @Test
    fun links() {
        val f = load("links")
        val titles = f["titles"]!!.jsonObject.mapValues { it.value.strOrNull() }
        val cases = f["cases"]!!.jsonArray
        assertTrue(cases.size >= 13)
        for (c in cases) {
            val o = c.jsonObject
            val text = o["text"]!!.jsonPrimitive.content
            val bare = buildJsonArray {
                for (s in findBareUrls(text)) add(buildJsonObject { put("start", s.start); put("end", s.end); put("url", s.url) })
            }
            assertEquals("findBareUrls(\"$text\")", o["bare"], bare)
            assertEquals("applyLinkTitles(\"$text\")", o["titled"]!!.jsonPrimitive.content, applyLinkTitles(text, titles))
            assertEquals("parseInline(\"$text\")", o["inline"], inlineJson(parseInline(text)))
            assertEquals("plainText(\"$text\")", o["plain"]!!.jsonPrimitive.content, plainText(text))
        }
    }
}

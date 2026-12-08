package app.todont.android.data

/**
 * The ten synced tables in memory, keyed by id. Rows are immutable, so a copy
 * shares them and costs ten map copies; that is cheap enough to take one per
 * edit and treat every published instance as frozen.
 */
class Tables(
    val projects: HashMap<String, Project> = HashMap(),
    val members: HashMap<String, Member> = HashMap(),
    val sections: HashMap<String, Section> = HashMap(),
    val tasks: HashMap<String, Task> = HashMap(),
    val labels: HashMap<String, Label> = HashMap(),
    val filters: HashMap<String, Filter> = HashMap(),
    val comments: HashMap<String, Comment> = HashMap(),
    val reminders: HashMap<String, Reminder> = HashMap(),
    val users: HashMap<String, User> = HashMap(),
    val settings: HashMap<String, Settings> = HashMap(),
) {
    fun copy(): Tables = Tables(
        HashMap(projects), HashMap(members), HashMap(sections), HashMap(tasks), HashMap(labels),
        HashMap(filters), HashMap(comments), HashMap(reminders), HashMap(users), HashMap(settings),
    )

    /** Store rows as the server sent them, tombstones included. */
    fun merge(c: Changes) {
        for (r in c.projects) projects[r.id] = r
        for (r in c.members) members[r.id] = r
        for (r in c.sections) sections[r.id] = r
        for (r in c.tasks) tasks[r.id] = r
        for (r in c.labels) labels[r.id] = r
        for (r in c.filters) filters[r.id] = r
        for (r in c.comments) comments[r.id] = r
        for (r in c.reminders) reminders[r.id] = r
        for (r in c.users) users[r.id] = r
        for (r in c.settings) settings[r.id] = r
    }

    /**
     * Forget a project the user no longer belongs to. The server sends no
     * tombstones for its contents; the lost membership is the only signal.
     */
    fun purgeProject(projectId: String) {
        projects.remove(projectId)
        sections.values.removeAll { it.projectId == projectId }
        val gone = tasks.values.filter { it.projectId == projectId }.map { it.id }.toSet()
        tasks.keys.removeAll(gone)
        comments.values.removeAll { it.projectId == projectId }
        members.values.removeAll { it.projectId == projectId }
        reminders.values.removeAll { it.taskId in gone }
    }
}

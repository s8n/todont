package zone.ave.todont

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import zone.ave.todont.data.ACCENTS

/**
 * The home-screen icon follows the accent color. An app cannot change its
 * icon, but it can have several launcher entries and enable one: the manifest
 * declares an alias of MainActivity per accent, named Icon<Accent>.
 */
object LauncherIcon {
    fun apply(context: Context, accent: String) {
        val chosen = if (accent in ACCENTS) accent else "lamp"
        val pm = context.packageManager
        // The new one goes on before the old one goes off, so there is never a moment without a launcher entry.
        for (name in ACCENTS.keys.sortedBy { it != chosen }) {
            val component = ComponentName(context, "${context.packageName}.Icon${name.replaceFirstChar { it.uppercase() }}")
            val want = if (name == chosen) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
            val now = pm.getComponentEnabledSetting(component)
            // "Default" is what the manifest says: on for lamp, off for the rest.
            val effective = if (now == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT) {
                if (name == "lamp") PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
            } else now
            if (effective != want) runCatching { pm.setComponentEnabledSetting(component, want, PackageManager.DONT_KILL_APP) }
        }
    }
}

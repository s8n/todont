package zone.ave.todont

import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import zone.ave.todont.ui.quickadd.QuickAddPanel
import zone.ave.todont.ui.theme.TodontTheme
import kotlinx.coroutines.launch

/**
 * Quick Add on its own, floating over whatever was on screen. Opened by the
 * widget's add button, the Quick Settings tile, and "share to todont", which
 * fills in the shared text or link.
 */
class QuickAddActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val app = App.of(this)
        if (!app.prefs.signedIn) {
            Toast.makeText(this, "Sign in to todont first", Toast.LENGTH_LONG).show()
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            finish()
            return
        }
        lifecycleScope.launch { app.ensureOpen() }
        val shared = if (intent.action == Intent.ACTION_SEND) {
            listOfNotNull(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getStringExtra(Intent.EXTRA_TEXT))
                .map { it.trim() }.filter { it.isNotEmpty() }.distinct().joinToString(" ").replace(Regex("\\s+"), " ")
        } else ""
        val projectId = intent.getStringExtra(EXTRA_PROJECT_ID)
        setContent {
            val s by app.repo.state.collectAsStateWithLifecycle()
            TodontTheme(s.theme, s.accent, s.animations) {
                Box(
                    Modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, indication = null) { finish() },
                    contentAlignment = Alignment.BottomCenter,
                ) {
                    Surface(
                        Modifier.fillMaxWidth().imePadding().navigationBarsPadding().padding(8.dp)
                            .clickable(remember { MutableInteractionSource() }, indication = null) {},
                        shape = RoundedCornerShape(20.dp),
                        color = MaterialTheme.colorScheme.surfaceContainer,
                        shadowElevation = 8.dp,
                    ) {
                        if (s.userId.isNotEmpty()) {
                            QuickAddPanel(app, s, s.today(), projectId, initialText = shared) { message, _ ->
                                Toast.makeText(this@QuickAddActivity, message, Toast.LENGTH_SHORT).show()
                                finish()
                            }
                        }
                    }
                }
            }
        }
    }

    companion object {
        const val EXTRA_PROJECT_ID = "projectId"
    }
}

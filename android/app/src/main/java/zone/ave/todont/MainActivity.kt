package zone.ave.todont

import android.Manifest
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import zone.ave.todont.notify.Notifier
import zone.ave.todont.ui.main.MainScreen
import zone.ave.todont.ui.onboarding.OnboardingScreen
import zone.ave.todont.ui.theme.TodontTheme
import zone.ave.todont.ui.theme.isDarkTheme

class MainActivity : ComponentActivity() {
    private var openTask by mutableStateOf<String?>(null)
    private var openProject by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val app = App.of(this)
        if (savedInstanceState == null) {
            openTask = intent.getStringExtra(Notifier.EXTRA_TASK_ID)
            openProject = intent.getStringExtra(Notifier.EXTRA_PROJECT_ID)
        }
        setContent {
            val signedIn by app.signedIn.collectAsStateWithLifecycle()
            val s by app.repo.state.collectAsStateWithLifecycle()
            // The status and navigation bar icons follow the app's theme, which need not be the system's.
            val dark = isDarkTheme(s.theme)
            LaunchedEffect(dark) {
                val style = if (dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                enableEdgeToEdge(style, style)
            }
            TodontTheme(s.theme, s.accent, s.animations) {
                if (!signedIn) {
                    OnboardingScreen(app)
                } else {
                    // Reminders are no use without permission to show them; ask once, after sign-in.
                    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
                    LaunchedEffect(Unit) {
                        if (Build.VERSION.SDK_INT >= 33 && !app.prefs.askedNotifications && !Notifier.canNotify(this@MainActivity)) {
                            app.prefs.askedNotifications = true
                            ask.launch(Manifest.permission.POST_NOTIFICATIONS)
                        }
                    }
                    MainScreen(app, openTask, openProject) { openTask = null; openProject = null }
                }
            }
        }
    }

    override fun onStop() {
        super.onStop()
        // The launcher icon follows the accent. Switching it turns off the launcher entry this
        // task was opened from, and Android then closes the task, so it only happens once the
        // app is out of sight.
        if (!isChangingConfigurations) {
            val s = App.of(this).repo.state.value
            if (s.userId.isNotEmpty()) LauncherIcon.apply(applicationContext, s.accent)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra(Notifier.EXTRA_TASK_ID)?.let { openTask = it }
        intent.getStringExtra(Notifier.EXTRA_PROJECT_ID)?.let { openProject = it }
    }
}

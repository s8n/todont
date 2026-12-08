package app.todont.android

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.todont.android.notify.Notifier
import app.todont.android.ui.main.MainScreen
import app.todont.android.ui.onboarding.OnboardingScreen
import app.todont.android.ui.theme.TodontTheme

class MainActivity : ComponentActivity() {
    private var openTask by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val app = App.of(this)
        if (savedInstanceState == null) openTask = intent.getStringExtra(Notifier.EXTRA_TASK_ID)
        setContent {
            val signedIn by app.signedIn.collectAsStateWithLifecycle()
            val s by app.repo.state.collectAsStateWithLifecycle()
            TodontTheme(s.theme) {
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
                    MainScreen(app, openTask) { openTask = null }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra(Notifier.EXTRA_TASK_ID)?.let { openTask = it }
    }
}

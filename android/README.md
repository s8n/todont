# todont for Android

The native Android client for a todont server. Kotlin and Jetpack Compose, one
activity, package `zone.ave.todont`, Android 8.0 (API 26) and later.

It works offline. Every edit is applied on the phone at once and queued; the
queue is sent when the server can be reached. The protocol is described in
`../docs/PROTOCOL.md`.

## Building

You need JDK 17 and the Android SDK with platform `android-37.1` and build
tools 36. Point `ANDROID_HOME` at the SDK, or put `sdk.dir=…` in
`local.properties`.

```
./gradlew assembleDebug        # app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest    # JVM unit tests
```

`compileSdk` is 37.1 because the Compose and androidx versions in
`gradle/libs.versions.toml` do not compile against 36. `targetSdk` is 36, which is what decides how the app
behaves at run time.

Dependency versions are in `gradle/libs.versions.toml`.

### Tests

The unit tests run on the JVM without a device:

- `logic/FixtureTest` replays `../fixtures/*.json` against the Kotlin ports of
  the date parser, Quick Add, recurrence, filters and link handling. The
  fixtures are generated from the TypeScript in `../packages/shared`; if they
  change there, these tests say where the port has fallen behind.
- `data/ApplyTest` covers applying ops locally: cascades, recurring
  completion, restore, duplicate, undo.
- `logic/InsertTest` covers where a new task or section goes when the add
  button is dragged into a list (see "Dragging the add button" below).
- `data/SyncTest` runs the sync algorithm against a fake server: acknowledged
  and refused ops, retries, reset, losing and gaining a project.
- `data/E2eSyncTest` does the same against a real server and then checks
  that a second, empty client pulling from that server ends up with the rows
  the first one predicted. It is skipped unless three environment variables
  are set:

  ```
  TODONT_E2E_URL=http://127.0.0.1:8787 TODONT_E2E_TOKEN=tda_… TODONT_E2E_USER=<user id> \
    ./gradlew testDebugUnitTest --tests '*E2eSyncTest*'
  ```

  It needs a server (for example `wrangler dev` in `../server`), an app
  session token for an account on it, a second account named `sam` to share a
  project with, and it leaves its test projects behind. Use a throwaway
  database.

### Sample data without a server

Debug builds include a receiver that signs the app in to a server that does
not exist and fills it with sample data, for looking at screens:

```
adb shell am broadcast -n zone.ave.todont/.debug.DemoReceiver
```

The app then behaves as if it were offline. Release builds do not contain it.

## Signing a release

Create a keystore once and keep it. The server only lets builds signed with a
certificate it lists use its passkeys, so a build signed with a different key
cannot sign in until its fingerprint is added (see below).

```
keytool -genkeypair -v -keystore ~/todont-release.jks -alias todont \
  -keyalg RSA -keysize 4096 -validity 10000
```

Tell the build about it in `keystore.properties` next to this file (it is in
`.gitignore`):

```
storeFile=/home/you/todont-release.jks
storePassword=…
keyAlias=todont
keyPassword=…
```

The same four values can come from the environment instead, as
`TODONT_STOREFILE`, `TODONT_STOREPASSWORD`, `TODONT_KEYALIAS` and
`TODONT_KEYPASSWORD`. Then:

```
./gradlew assembleRelease      # app/build/outputs/apk/release/app-release.apk
```

Without signing values the release build still runs and produces
`app-release-unsigned.apk`.

## Passkeys: linking the app to your server

Android only lets an app use a domain's passkeys if the domain names the app's
signing certificate in `/.well-known/assetlinks.json`. The todont server
builds that file from its `ANDROID_CERT_SHA256` setting. When that is not
set, the server lists the certificate the project owner's builds are signed
with, so those builds work without any setup; a build signed with your own
key needs the steps below.

1. Get the SHA-256 fingerprint of the certificate you sign with:

   ```
   keytool -list -v -keystore ~/todont-release.jks -alias todont | grep SHA256
   ```

   or, from a built APK:

   ```
   $ANDROID_HOME/build-tools/36.0.0/apksigner verify --print-certs app-release.apk
   ```

   A debug build is signed with `~/.android/debug.keystore` (alias
   `androiddebugkey`, password `android`), which has its own fingerprint.

2. Set it on the server: add it to `vars` in `server/wrangler.deploy.jsonc`
   and run `pnpm todont deploy`. Colons are fine, and several fingerprints can
   be given separated by commas (for example release and debug):

   ```
   "vars": { "ANDROID_CERT_SHA256": "AA:BB:…" }
   ```

3. Check that `https://<your rp id>/.well-known/assetlinks.json` lists the
   fingerprint with `delegate_permission/common.get_login_creds`. Android
   fetches the file from the passkey domain (the `rpId` in `/api/instance`),
   not from whichever address you typed into the app.

If the link is missing, creating or using a passkey fails and the app says
that this build is not linked to the server.

Passkeys on Android 13 and older are provided by Google Play services, so the
app includes `androidx.credentials:credentials-play-services-auth`. That is
the only Google dependency. From Android 14 the system's own Credential
Manager is used. For a build with no Google code at all (passkeys then need
Android 14), set `todont.playServicesPasskeys=false` in `gradle.properties`.

## Reminders: UnifiedPush or local alarms

There are two ways a reminder can reach the phone, and only one is active at a
time.

- **UnifiedPush.** If a UnifiedPush distributor is installed (ntfy, Sunup,
  NextPush and others), the app registers with it and gives the server the
  endpoint and its Web Push keys (`POST /api/push`, kind `unifiedpush`). The
  server then sends each reminder as an encrypted push message, and the app
  shows it.
- **Local alarms.** With no distributor, the app works out the next reminder
  from the reminders and timed tasks stored on the phone (following the
  "Automatic reminder" setting) and sets an exact alarm for it. This needs no
  network.

Push counts as active once the server has accepted the endpoint.
Until then, and whenever the distributor goes away or registration fails, the
app uses local alarms. Settings, Reminders shows which one is active, lets
you pick a distributor when several are installed, and lets you choose local
alarms even though a distributor exists.

A reminder notification has two buttons. Complete completes the task. Snooze
1 hour adds an ordinary reminder an hour from now, which syncs like any other
change, so it works in either mode.

FCM (Google's push service) is not implemented; UnifiedPush was chosen first.
It may be added later as a third option.

### Notifications about what others do

The server also sends push messages of type `event` when another member
comments, assigns, completes, or joins or leaves a project. They are shown on
their own notification channel, "Activity"; tapping one opens the task, or the
project when the event is not about one task. Which kinds are sent is chosen
in Settings, Notifications (`settings.notify`, shared with the web app), and
per project under its menu, Notifications… (the member's `notifyAdded` and
`notifyCompleted`). These only reach the phone in UnifiedPush mode: nothing on
the phone can know what someone else did without a push.

## Look

- **Theme.** System, dark, light or AMOLED (true black). It is the synced
  setting `themeAndroid`, so it follows the account to its other phones; the
  web app has its own (`theme`), which this app ignores.
- **Accent.** `settings.accent`, shared with the web app, recolors buttons,
  the add button and the selected tab. The launcher icon follows it too: the
  manifest has one `<activity-alias>` of `MainActivity` per accent
  (`IconLamp`, `IconOrange`, …), each with its own icon, and `LauncherIcon.kt`
  enables the one that matches whenever the setting changes. Everything else
  (notifications, the widget, Quick Add) starts `MainActivity` itself. The
  icons share `ic_launcher_box` and differ in `ic_launcher_strike_<accent>`;
  a new accent needs a strike, a foreground layer list, a mipmap and an alias.
- **Animations.** `settings.animations` set to false turns off the line drawn
  through a finished task and the wordmark's flourish.
- **Account pictures** are fetched with the session from
  `/api/users/<id>/avatar` and kept in the cache directory under
  `<user>-<avatarAt>`. Settings picks one with the system photo picker, crops
  it to a 256 px square JPEG and uploads it.

## Dragging the add button

In a project shown as a list (the Inbox included), the add button can be
dragged into the list. A line shows where the new task would go; moving the
finger right makes it a subtask of the row above, moving left takes it back
out. Below a section's "Add task" row, below a folded section, and in the
empty space under the list, the line turns into "Add section". Letting go
opens Quick Add (or the section prompt) with that position; letting go back
on the button's own place, or outside the list, does nothing. The decision is
`logic/Insert.kt`, which knows nothing about pixels.

## Local database

Room, version 5. Each version has a real migration (`MIGRATION_1_2` and so on
in `data/Database.kt`) that keeps the outbox. Where a version adds fields, it
also resets the pull position, so the next sync fetches every row again with
the fields the old build did not store. A destructive fallback remains only for a version no
migration knows about, such as a downgrade.

## Code layout

```
app/src/main/java/zone/ave/todont/
  logic/     ports of packages/shared: dates, recurrence, nldate, quickadd, filter, links, tree
  data/      rows (Model), local op apply (Apply), Repository, Actions, Room (Database), Prefs
  sync/      SyncEngine, Api (OkHttp), LiveSocket (/api/live), SyncWorker
  auth/      passkeys through the Credential Manager
  notify/    reminder mode, local alarms, UnifiedPush receiver, notifications
  widget/    home-screen widget (Glance), Quick Settings tile
  ui/        theme, then one package per screen
```

Before changing anything in `data/`:

- Room stores two things: the rows as the server last sent them, and the
  outbox. What the screens show is those rows with the queued ops applied on
  top, rebuilt after every sync. An op the server refuses stops having an effect
  after the next sync; nothing has to be rolled back.
- `Apply.kt` mirrors `server/src/sync/engine.ts` handler by handler. A change
  to the server's op semantics has to be made in both. If it is made in only
  one, `E2eSyncTest` fails.

## Typeface

Atkinson Hyperlegible Next, bundled as variable fonts in `app/src/main/res/font`.
It is licensed under the SIL Open Font License; the text is in `licenses/`.

## What has not been tested

- **Passkeys.** Sign-in, enrollment from an invite or reset link, first-time
  setup, recovery and "add a passkey" are written against the documented API
  but have never run: they need a deployed server on a real domain and an app
  signed with a certificate that server lists.
- **UnifiedPush.** Registration and receiving a push have not been run
  against a distributor. Local alarms, the notification and its buttons have,
  on an emulator.
- **Account pictures, the list of signed-in devices and `event` pushes**
  against a real server. The picture is shown from the cache in the sample
  data; uploading one and the photo picker have not run.
- **The live socket, attachments, members and the activity log** against a
  real server. Sync itself has (`E2eSyncTest`, against `wrangler dev`).
- The release (minified) build compiles; only debug builds were run.

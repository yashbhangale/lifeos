# Personal OS — Flutter (Android)

The LifeOS Flutter app for Android. It runs **on-device**: Google Calendar, Tasks, Docs (journal) and Drive (notes) stay the
source of truth via the Google REST APIs; a local **SQLite** database holds goals,
health metrics, settings, AI chats and a TTL cache. **Health Connect** integration is planned; manual health logging is available. The AI assistant is agentic and uses **your own API key**.

> **Build model.** This project is hand-written file-by-file and compiled by you.
> We build in **phases**, each ending in a gate where you run
> `flutter pub get && flutter analyze` (and `flutter run` where noted) and paste
> any errors back. Don't skip a gate — that's how errors surface early.

---

## Phase status

| Phase | Scope | State |
|------|-------|-------|
| P1 | Scaffold: theme, `date.dart`, SQLite + DAOs, cache, `GoogleClient` shell, secure store, 8-tab shell, sign-in stub | done |
| P2 | Goals, Settings (local), Health aggregation + manual log + charts | done |
| P2b | Health Connect sync | pending |
| P3 | Google OAuth — `flutter_appauth`, code exchange, refresh, disconnect | done |
| **P4** | Calendar, Tasks, Journal, Notes (+ Settings → Sources, first-sign-in provisioning) | **← you are here** |
| P5 | AI assistant | pending |
| P6 | Dashboard | pending |
| P7 | Polish | pending |

Google sign-in is **live as of P3** — the primary button runs the real consent
flow (system browser + PKCE). It needs `--dart-define=GOOGLE_CLIENT_ID=…` (see
_Google Cloud setup_ below); without it the button reports a missing client ID.
The **"Continue with a local account (dev)"** button remains as a no-Google
fallback for the local-only features (Goals, Settings, Health).

**P4 wires the Google features.** Calendar (day view + agenda + inline CRUD),
Tasks (grouped lists + subtasks + due-date rules), Journal (Docs parse +
insert-only append + search) and Notes (Drive text/checklist + trash) now read
and write your real Google data. Sign-in provisions a journal Doc and a notes
folder on first run (idempotent, best-effort). **Settings → Sources** picks which
calendars feed the day view and which Tasks list backs the Tasks tab.

---

## Prerequisites

- Flutter SDK (stable channel) + Android toolchain. Verify with `flutter doctor`.
- An Android device or emulator on **API 26+** (Android 8.0).
- **Several GB of free disk** — the first Gradle/NDK build downloads a lot.

---

## First build (P1) — step by step

I can't write binary files (the Gradle wrapper jar), so we get a correct
`android/` folder by scaffolding a throwaway project with the **exact** org and
project name this code expects, copying its `android/` in, then deleting it.

The identity is fixed: **package / applicationId `com.lifeos.lifeos`**.

```bash
cd /path/to/lifeos

# 1. Scaffold a throwaway just to obtain a matching android/ folder.
flutter create --org com.lifeos --project-name lifeos --platforms=android _scaffold

# 2. Copy its android/ only if the existing platform folder is missing (keep lib/ and pubspec.yaml).
test -d android || cp -r _scaffold/android android

# 3. Delete the throwaway.
rm -rf _scaffold
```

Then apply the two edits below, and build:

```bash
cd /path/to/lifeos
flutter pub get
flutter analyze
flutter run
```

> **Already applied in this repo.** The two native edits below (`minSdk 26` +
> the AppAuth redirect scheme, and the `INTERNET` permission) are committed as of
> **P3** — you don't need to hand-apply them. They're documented here only so you
> can re-add them if you ever re-scaffold `android/` from `flutter create` (which
> would overwrite them).

### Edit 1 — `android/app/build.gradle.kts` (or `build.gradle`)

Set `minSdk` to 26 and (optionally, ahead of P3) the AppAuth redirect scheme.
Recent Flutter generates the **Kotlin DSL** (`build.gradle.kts`):

```kotlin
android {
    defaultConfig {
        applicationId = "com.lifeos.lifeos"
        minSdk = 26                       // was flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        // Needed once flutter_appauth is added in P3; harmless now.
        manifestPlaceholders["appAuthRedirectScheme"] = "com.lifeos.lifeos"
    }
}
```

If your Flutter generated the **Groovy** `build.gradle` instead:

```groovy
android {
    defaultConfig {
        applicationId "com.lifeos.lifeos"
        minSdkVersion 26
        targetSdkVersion flutter.targetSdkVersion
        versionCode flutter.versionCode
        versionName flutter.versionName
        manifestPlaceholders = [appAuthRedirectScheme: "com.lifeos.lifeos"]
    }
}
```

### Edit 2 — `android/app/src/main/AndroidManifest.xml`

Add the INTERNET permission (release builds need it declared in the main
manifest) just inside `<manifest>`, above `<application>`:

```xml
<uses-permission android:name="android.permission.INTERNET"/>
```

Optionally rename the launcher label on the `<application>` tag:
`android:label="Personal OS"`.

> Health Connect permissions are added in **P2b** (together with the `health`
> plugin). The `appAuthRedirectScheme` placeholder + `flutter_appauth` are now in
> as of **P3**; the redirect activity itself ships inside the plugin and is bound
> by that placeholder — no manifest activity to hand-write.

### P1 gate

`flutter run` should launch to the **sign-in screen**. Tap **"Continue with a
local account (dev)"** → you land on the **8-tab shell** (Home, Tasks, Goals,
Journal, Notes, Health, Assistant, Settings), each showing a styled placeholder.
In **Settings → Developer → `date.dart` checks**, every row should be green.

Paste any `flutter analyze` / build output back and we fix it before P2.

---

## Google Cloud setup (needed at P3, do it any time before then)

The app is a **public Android OAuth client** — no client secret; PKCE is used
instead.

1. **Project** — at <https://console.cloud.google.com>, create or select a project.
2. **Enable APIs** — APIs & Services → Library, enable:
   - Google Calendar API
   - Google Tasks API
   - Google Docs API
   - Google Drive API
3. **OAuth consent screen** — User type **External**. Fill app name + support
   email. Add these **scopes**:
   - `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`
   - `.../auth/calendar.readonly`, `.../auth/calendar.events`
   - `.../auth/tasks`
   - `.../auth/documents`
   - `.../auth/drive.file`
   Add your own Google account under **Test users**.
   - ⚠️ While the app is in **Testing**, Google expires the refresh token every
     **7 days** (`invalid_grant` → you'd have to re-login weekly). To avoid that,
     click **Publish app**. "In production / unverified" is fine for personal use
     with these scopes.
4. **Credentials** — Create Credentials → OAuth client ID →
   Application type **Android**:
   - **Package name:** `com.lifeos.lifeos`
   - **SHA-1 fingerprint** of your signing key. For the debug key:
     ```bash
     keytool -list -v -keystore ~/.android/debug.keystore \
       -alias androiddebugkey -storepass android -keypass android
     ```
     Copy the `SHA1:` line. Add your **release** keystore's SHA-1 too when you
     ship a release build.
5. Copy the generated **Client ID** (`…apps.googleusercontent.com`). Android
   clients have **no secret**.

The OAuth **redirect** the app uses (wired in P3) is the custom scheme
`com.lifeos.lifeos:/oauth2redirect`, which matches `applicationId` and the
`appAuthRedirectScheme` set above.

### Running with the client ID (P3+)

The client ID is injected at build time (never committed):

```bash
flutter run --dart-define=GOOGLE_CLIENT_ID=YOUR_ID.apps.googleusercontent.com
```

The dev local-account path needs no client ID, but **Google sign-in won't work
without it** — pass `--dart-define` as above.

---

## Building a release APK

```bash
flutter build apk --release --dart-define=GOOGLE_CLIENT_ID=YOUR_ID.apps.googleusercontent.com
```

Output: `build/app/outputs/flutter-apk/app-release.apk`. A release build is signed
with your release keystore — register that keystore's SHA-1 in the Google Cloud
Android client (step 4) or sign-in will fail.

---

## Project layout

```
lib/
  main.dart            tz init + intl init + open DB + DI + runApp
  app.dart             MaterialApp.router + light/dark theme
  core/
    date.dart          timezone/DST-correct day math (the riskiest port)
    metrics.dart       7 health metrics: units, aliases, canonical, format
    result.dart        Source<T>: ok | error(+needsReconnect) | notConfigured
    ids.dart           uuid v4;   constants.dart  endpoints/scopes/defaults
    theme/             oklch→sRGB tokens, 3-face type, ThemeData
  data/
    db/database.dart   sqflite open/onCreate + PRAGMA foreign_keys
    db/models/*        row models (DateTime ↔ epoch-millis)
    db/daos/*          hand CRUD; health_dao ON CONFLICT upsert
    cache.dart         TTL cache (port of cache.ts)
    secure_store.dart  tokens + AI key (flutter_secure_storage)
    services.dart      DI container
  google/
    oauth.dart         refresh/revoke/id-token parse (PKCE, no secret)
    client.dart        GoogleClient: refresh + single-flight + 401 retry
  features/<area>/     one folder per screen (placeholders until their phase)
  navigation/          go_router + 8-tab shell
```

## Notes / gotchas

- **Timezone is `Settings.timezone`, never the device zone.** All day math goes
  through `core/date.dart`. The Settings → `date.dart` checks screen guards this.
- `DateTime` is stored as **INTEGER epoch-millis (UTC)**; ids are **uuid v4**.
- Secrets (Google tokens, AI key) live in `flutter_secure_storage`, **never** in
  SQLite. The DB only keeps non-secret `expiresAt` / `scope` / AI provider+model.
- No code generation is used anywhere (`build_runner`-free) by design.

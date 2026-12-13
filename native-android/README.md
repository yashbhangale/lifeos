# LifeOS Launcher

A native Kotlin and XML Android home app for Android 8.0 (API 26) and newer. Install the signed APK from [GitHub Releases](https://github.com/yashbhangale/lifeos/releases/latest), open LifeOS, and use **Settings → Default home app** to make it your launcher. The **Apps** tab searches the current Android profile. Touch and hold an app to pin it to **Home** or open its Android app info.

Home opens without a Google account or a network connection. The launcher uses Android's built-in views and refreshes connected Home cards while the dashboard is in use. The Flutter app and its Android project live alongside this project and use a different application ID.

## Home dashboard

- Home groups its cards under **Today**, **Health**, **Device**, and **Widgets**, so you can jump straight to a section. Today shows the clock, battery, and compact Google previews.
- Today’s calendar and outstanding tasks use the calendar and task list selected in their LifeOS screens. Open a card to connect Google the first time.
- The Gmail card shows important and recent inbox messages using sender and subject headers. Enable the Gmail API in the same Cloud project and add `https://www.googleapis.com/auth/gmail.metadata` under **Data Access** before authorizing Gmail.
- **Health details** has **Overview**, **Activity**, **Heart**, and **Sleep** views with a day picker. It shows steps, distance, active and total calories, exercise time and workouts, heart rate and resting heart rate, HRV, oxygen saturation, and sleep stages when those records are available in Health Connect. Use **Data access** to allow reads. The watch's companion app must sync each data type to Health Connect. Manual logs remain available from Health details.
- The Screen time card uses Android Usage access for screen-on time and your most-used apps since local midnight. Tap it to grant LifeOS access in Android Settings.
- In **Edit Home**, choose visible cards, add widgets, and refresh the dashboard. Touch and hold a card title to reorder it within its section or hide it. Touch and hold a widget title to move, resize, or remove it.
- The Keep and Codex cards can open Google Keep and the ChatGPT app. Add Keep’s widget for personal notes and a ChatGPT/Codex widget if the installed app publishes one. Android provides the widget’s contents and handles its actions.

Health and usage summaries and Google previews are kept in memory. LifeOS has no background polling or telemetry.

## Requirements by feature

| Feature | What you need |
| --- | --- |
| Home, Apps, pins, local goals, and manual health logs | Android 8.0 or later |
| Native Google previews and editing | Google Play services, an eligible Google account, and the OAuth setup below |
| Watch data and workout history | Health Connect plus a watch or companion app that syncs the records you want. Android 9–13 requires the Health Connect app. |
| Screen time | Android **Usage access** granted to LifeOS |
| Keep, ChatGPT/Codex, and other widgets | An installed app with an Android home-screen widget provider and Android’s widget-binding approval |
| SSH | A reachable server, a verified SHA-256 host fingerprint, and compatible authentication |

## Build

Install JDK 17 or 21, Android SDK Platform 36, and Build Tools 35.0.0. Point `ANDROID_HOME` at that SDK or add `sdk.dir` to the ignored `local.properties`.

```sh
./gradlew :app:assembleDebug :app:lintDebug
./gradlew -Plifeos.publicBuild=true :app:assembleRelease
```

Debug APKs are in `app/build/outputs/apk/debug/`. The release task produces a shrunk, unsigned APK in `app/build/outputs/apk/release/`. Align it with the SDK's `zipalign`, then sign it with `apksigner` and your own Android signing key. Keep the package name and signing key stable across upgrades. Get the certificate fingerprints for the APK you install with `apksigner verify --print-certs <apk>`.

The public build flag clears all optional lab and SSH defaults from the output. To make an APK for your own lab, leave the flag off and configure the ignored `local.properties` using [the example](local.properties.example). To install your own build alongside the GitHub APK, pass a different ID, for example `-Plifeos.applicationId=org.example.lifeos`. The Kotlin namespace stays `com.lifeos.launcher`.

## Google

For a self-built APK, enable the **Calendar**, **Tasks**, **Docs**, **Drive**, and optionally **Gmail** APIs in your Google Cloud project. Configure the consent screen and add your Google account as a test user if the app is in Testing. Create an **Android** OAuth client using your build's application ID and the installed APK's certificate **SHA-1**. Register separate certificates when you use both debug and release builds. The launcher uses [Google Play services authorization](https://developer.android.com/identity/authorization) and keeps access tokens in memory.

The GitHub APK uses a shared package and signing certificate. Its access to Google depends on the OAuth client and account eligibility for that signing identity. To use your own Google Cloud configuration, build and sign your own APK and register that identity. The Google and Home sections offer web access when native authorization is unavailable.

- **Calendar** shows a daily agenda with selectable calendars and event creation, edits, and deletion.
- **Tasks** supports list selection, due dates, completion, subtasks, edits, and deletion.
- **Journal** opens an existing Google Doc by URL or creates a source. It appends entries with revision checking.
- **Notes** uses Google Docs in a Drive folder, storing notes and checklists as plain text. Use **Open in Google Docs** for formatting. Moving a note to trash is reversible from Drive.

To reuse Flutter's journal, paste its Google Docs link in the Journal source picker. To reuse its notes, use the same Cloud project and select or paste the notes folder link if the launcher's `drive.file` grant can access it. That scope only exposes files the OAuth app is allowed to open. If the existing folder is unavailable, create a launcher notes folder or open the original through Drive. Local goals and health logs live on the phone and have separate storage from Flutter. Assistant access is through your home lab's Open WebUI link.

## Home lab

Use **Lab → Add service** to save a service name and HTTPS URL. Links open in the system browser or a compatible Android app. The public APK opens with an empty service list.

Open the **SSH** tab and tap **Connect** for an interactive remote shell. Type directly at the prompt. Use the key row for **Esc**, **Tab**, **Ctrl**, and arrows. Scroll vertically for terminal history and touch and hold the terminal for copy and paste. The shell stays connected while you switch launcher tabs. Swipe left or right across the page or tap the bottom tabs to move between **Home**, **Apps**, **Google**, **Lab**, and **SSH**.

For ordinary SSH, use password authentication or choose a private key through Android's file picker. Keys and terminal output stay in memory. For the terminal engine and renderer, LifeOS uses the [Termux libraries](https://github.com/termux/termux-app/tree/v0.118.3) with the [upstream licensing terms](https://github.com/termux/termux-app/blob/v0.118.3/LICENSE.md).

Choose **Custom OpenSSH** for password or private-key authentication, including OpenSSH servers reachable over a tailnet. Choose **Custom Tailscale SSH** for servers using Tailscale's built-in SSH. Connect the phone to the tailnet and use **Authorize in Tailscale** when its SSH policy requests an identity check. Personal builds can add prefilled **Local Wi-Fi** and **Tailscale** profiles.

Connect from the same LAN or from a device with access to the private network. Enter the host, port, username, and verified SHA-256 host key fingerprint. On the server, get its preferred OpenSSH ECDSA fingerprint with:

```sh
ssh-keygen -lf /etc/ssh/ssh_host_ecdsa_key.pub
```

The terminal checks the server fingerprint before authenticating. For a personal build you can prefill the fields through the ignored `local.properties`:

```properties
lifeos.LAB_DOMAIN=example.net
lifeos.SSH_HOST=host.example
lifeos.SSH_USER=your-user
lifeos.SSH_FINGERPRINT=SHA256:verified-fingerprint
lifeos.TAILSCALE_SSH_HOST=100.x.y.z
lifeos.TAILSCALE_SSH_FINGERPRINT=SHA256:verified-tailscale-ssh-fingerprint
```

## Extend and reuse

- **App widgets** use the Android `AppWidgetHost` APIs. Any installed provider that exposes a home-screen widget can be selected through **Home → Widgets**.
- **Launcher navigation** lives in [MainActivity](app/src/main/java/com/lifeos/launcher/MainActivity.kt). The [Dashboard](app/src/main/java/com/lifeos/launcher/Dashboard.kt) owns Home card layout and refreshes data while Home is visible.
- **Service integrations** live in [GoogleApi](app/src/main/java/com/lifeos/launcher/GoogleApi.kt), [HealthData](app/src/main/java/com/lifeos/launcher/HealthData.kt), and [SshConnection](app/src/main/java/com/lifeos/launcher/SshConnection.kt). The launcher is an app rather than a published SDK or RPC service.

Launcher code is [GPL-3.0-only](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependencies and upstream sources. Releases contain the signed public APK and SHA-256 checksums.

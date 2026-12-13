# LifeOS

LifeOS has two Android apps for managing personal information and accessing your home lab.

| App | Start here | What it offers |
| --- | --- | --- |
| **LifeOS Launcher** | [Download the signed APK](https://github.com/yashbhangale/lifeos/releases/latest) · [Setup and build guide](native-android/README.md) | A lightweight Kotlin and XML home screen with app search, a segmented dashboard, Android widgets, Health Connect, Google previews, and an interactive SSH terminal. |
| **LifeOS Flutter** | [Flutter setup guide](FLUTTER_GUIDE.md) | Calendar, tasks, goals, journal, notes, health logs, and AI conversations. |

## Install the launcher

1. Download `LifeOS-Launcher-v1.4.0.apk` under **Assets** in the [v1.4.0 release](https://github.com/yashbhangale/lifeos/releases/tag/v1.4.0). The launcher supports Android 8.0 or newer.
2. Open the APK on the device and follow Android’s install prompt. Open LifeOS and use **Settings → Default home app** if you want LifeOS as your launcher.
3. Swipe or use the bottom bar for **Home**, **Apps**, **Google**, **Lab**, and **SSH**. Use **Lab → Add service** to add your own HTTPS links, and **SSH → Connect** to configure your server.

The core launcher works offline. Google, Health Connect, screen time, widgets, and SSH each need their own account, Android permission, app, or network access as described in the [launcher guide](native-android/README.md).

## Work on the Flutter app

The Flutter project is at the repository root. Install Flutter and its Android toolchain, then run:

```sh
flutter doctor
flutter pub get
flutter analyze
flutter run
```

For Google access, configure your Android OAuth client and pass its ID:

```sh
flutter run --dart-define=GOOGLE_CLIENT_ID=YOUR_ID.apps.googleusercontent.com
```

Flutter uses Google Calendar, Tasks, Docs, and Drive directly. Manual health logging and other local features use SQLite. Flutter’s Health Connect integration is pending. The [Flutter guide](FLUTTER_GUIDE.md) covers setup and feature status.

## Repository layout and license

- [`native-android/`](native-android/) contains the standalone Kotlin and XML launcher, Gradle wrapper, and release build instructions.
- [`lib/`](lib/) and [`android/`](android/) contain the Flutter app and its Android host.
- [`linux/`](linux/) contains an existing standalone Flutter scaffold.

The Kotlin launcher is licensed under [GPL-3.0-only](native-android/LICENSE). Its [third-party notices](native-android/THIRD_PARTY_NOTICES.md) cover distributed dependencies. The GPL license file applies to the native launcher directory. The Flutter project retains its existing licensing status.

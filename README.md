# LifeOS

A Flutter app for managing your calendar, tasks, goals, journal, notes, health,
and AI conversations. The Flutter project lives at the repository root and currently targets Android.

Google Calendar, Tasks, Docs, and Drive are accessed directly from the app.
Local data uses SQLite; tokens and AI API keys use secure storage.
No separate backend or Node.js installation is required.

## Get started

Install the Flutter SDK and Android toolchain, then run from this repository:

```bash
flutter doctor
flutter pub get
flutter analyze
flutter run
```

Use an Android device or emulator running Android 8.0 (API 26) or newer.
The local development account supports local features without Google setup.
For Google sign-in, supply your OAuth client ID:

```bash
flutter run --dart-define=GOOGLE_CLIENT_ID=YOUR_ID.apps.googleusercontent.com
```

See [the Flutter guide](FLUTTER_GUIDE.md) for Google configuration, Android
scaffolding prerequisites, build instructions, and implementation status.

## Project layout

- `lib/` — application code, screens, Google integrations, AI, and storage.
- `android/` — Android platform project.
- `linux/` — existing standalone Flutter scaffold; not the LifeOS entry point.
- `pubspec.yaml` — Flutter dependencies.
- `pubspec.lock` — pinned dependency versions.

Health Connect integration is pending; manual health logging is implemented.

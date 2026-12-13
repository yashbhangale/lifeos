# Third-party notices

LifeOS Launcher’s original source is licensed under [GPL-3.0-only](LICENSE). Dependency authors retain the rights and terms for their components.

| Component | Version | Terms and corresponding source |
| --- | --- | --- |
| Termux terminal emulator and renderer | v0.118.3 | [Upstream license and Apache-2.0 exceptions](https://github.com/termux/termux-app/blob/v0.118.3/LICENSE.md). The [upstream source at commit `5b657c6`](https://github.com/termux/termux-app/tree/5b657c6adf4304e5198951ce815fe0205dcac29c) is also available as a source archive on the [LifeOS release page](https://github.com/yashbhangale/lifeos/releases/tag/v1.4.0). |
| mwiede JSch | 2.28.9 | [License](https://github.com/mwiede/jsch/blob/jsch-2.28.9/LICENSE.txt) · [Maven source archive](https://repo.maven.apache.org/maven2/com/github/mwiede/jsch/2.28.9/jsch-2.28.9-sources.jar) |
| AndroidX Health Connect and other AndroidX libraries | Health Connect 1.1.0 | [AndroidX licenses and source](https://github.com/androidx/androidx) · [Health Connect source archive](https://dl.google.com/dl/android/maven2/androidx/health/connect/connect-client/1.1.0/connect-client-1.1.0-sources.jar) |
| Kotlin standard library | 2.1.21 | [Apache-2.0 license and source](https://github.com/JetBrains/kotlin/tree/v2.1.21) |
| Google Play services authorization client | 21.4.0 | [Android SDK terms](https://developer.android.com/studio/terms) · [Artifact metadata](https://dl.google.com/dl/android/maven2/com/google/android/gms/play-services-auth/21.4.0/play-services-auth-21.4.0.pom). The Google Play services runtime is supplied by the Android device. |

LifeOS uses Termux’s terminal emulator and renderer to display an SSH session. It does not include the Termux application or its Linux packages. See [the Gradle configuration](app/build.gradle.kts) for direct dependencies and exact versions.

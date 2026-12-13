import java.util.Properties

plugins {
    id("com.android.application") version "8.9.2"
    id("org.jetbrains.kotlin.android") version "2.1.21"
}

val publicBuild = providers.gradleProperty("lifeos.publicBuild").map(String::toBoolean).orElse(false).get()
val localSettings = Properties().apply {
    if (!publicBuild) rootProject.file("local.properties").takeIf { it.isFile }?.inputStream()?.use(::load)
}

android {
    namespace = "com.lifeos.launcher"
    compileSdk = 36

    defaultConfig {
        applicationId = providers.gradleProperty("lifeos.applicationId").getOrElse("com.lifeos.launcher")
        minSdk = 26
        targetSdk = 34
        versionCode = 7
        versionName = "1.4.1"
        for (name in listOf("LAB_DOMAIN", "SSH_HOST", "SSH_USER", "SSH_FINGERPRINT", "TAILSCALE_SSH_HOST",
            "TAILSCALE_SSH_FINGERPRINT")) {
            val value = localSettings.getProperty("lifeos.$name", "")
                .replace("\\", "\\\\").replace("\"", "\\\"")
            buildConfigField("String", name, "\"$value\"")
        }
    }

    buildFeatures { buildConfig = true }

    packaging.resources.excludes += "META-INF/versions/9/OSGI-INF/MANIFEST.MF"
    // LifeOS uses the renderer and emulator with an SSH PTY, so it never spawns a local Termux PTY.
    packaging.jniLibs.excludes += "**/libtermux.so"

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    implementation("com.google.android.gms:play-services-auth:21.4.0")
    implementation("com.github.mwiede:jsch:2.28.9")
    implementation("androidx.health.connect:connect-client:1.1.0")
    implementation("com.github.termux.termux-app:terminal-emulator:v0.118.3")
    implementation("com.github.termux.termux-app:terminal-view:v0.118.3")
}

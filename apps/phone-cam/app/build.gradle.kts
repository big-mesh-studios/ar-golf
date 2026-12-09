plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
  id("org.jetbrains.kotlin.plugin.compose")
}

android {
  namespace = "dev.argolf.phonecam"
  compileSdk = 35

  defaultConfig {
    applicationId = "dev.argolf.phonecam"
    minSdk = 26
    targetSdk = 35
    versionCode = 1
    versionName = "0.1-spike"
  }

  buildTypes {
    release {
      isMinifyEnabled = false
      proguardFiles(
        getDefaultProguardFile("proguard-android-optimize.txt"),
        "proguard-rules.pro",
      )
    }
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }

  kotlinOptions {
    jvmTarget = "17"
  }

  buildFeatures {
    compose = true
  }

  packaging {
    resources {
      excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
  }
}

dependencies {
  implementation(platform("androidx.compose:compose-bom:2024.12.01"))
  implementation("androidx.activity:activity-compose:1.9.3")
  implementation("androidx.compose.ui:ui")
  implementation("androidx.compose.ui:ui-tooling-preview")
  implementation("androidx.compose.material3:material3")
  implementation("androidx.core:core-ktx:1.15.0")
  implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
  implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

  // WebRTC spike transport. Keep the version aligned with the webrtc-sdk release.
  implementation("io.github.webrtc-sdk:android:150.7871.09")

  // Tiny HTTP server for the one-shot SDP offer/answer exchange.
  implementation("org.nanohttpd:nanohttpd:2.3.1")

  // JPEG fallback stream for PCs where WebRTC ICE cannot complete.
  implementation("org.java-websocket:Java-WebSocket:1.6.0")

  debugImplementation("androidx.compose.ui:ui-tooling")
}

plugins {
    alias(libs.plugins.google.services)
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// Same backend as the web and the iOS app. Debug builds may point elsewhere:
// -Pslou.apiBase=http://localhost:5173 (with `adb reverse tcp:5173 tcp:5173`).
val prodApi = "https://slou-loyalty.slou-loyalty.workers.dev"
val debugApi = (findProperty("slou.apiBase") as String?) ?: prodApi

android {
    namespace = "mx.com.sloustudio.app"
    compileSdk = 37

    defaultConfig {
        applicationId = "mx.com.sloustudio.app"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        debug {
            buildConfigField("String", "API_BASE", "\"$debugApi\"")
        }
        release {
            buildConfigField("String", "API_BASE", "\"$prodApi\"")
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // The contract tests decode the very fixtures the iOS tests use (written by
    // scripts/ios-fixtures.mjs from a running local server): one copy, two apps.
    sourceSets["test"].resources.srcDir("../../ios/SLOUTests/Fixtures")
}

dependencies {
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    implementation(libs.play.integrity)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.graphics)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.navigation.compose)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.okhttp)
    implementation(libs.credentials)
    implementation(libs.credentials.play.services)
    implementation(libs.googleid)
    implementation(libs.code.scanner)
    implementation(libs.zxing.core)
    implementation(libs.lucide)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    implementation(libs.browser)
    implementation(libs.biometric)
    implementation(libs.fragment.ktx)
    implementation(libs.exifinterface)
    debugImplementation(libs.compose.ui.tooling)

    testImplementation(libs.junit)
}

plugins {
    alias(libs.plugins.google.services)
    alias(libs.plugins.firebase.crashlytics)
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// Same backend as the web and the iOS app. Debug builds may point elsewhere:
// -Pslou.apiBase=http://localhost:5173 (with `adb reverse tcp:5173 tcp:5173`).
val prodApi = "https://slou.jpblabs.workers.dev"
val debugApi = (findProperty("slou.apiBase") as String?) ?: prodApi

// Upload credentials stay outside the repository and are supplied only for publishing.
val uploadStore = providers.environmentVariable("SLOU_UPLOAD_STORE_FILE").orNull
val uploadPassword = providers.environmentVariable("SLOU_UPLOAD_STORE_PASSWORD").orNull
val uploadAlias = providers.environmentVariable("SLOU_UPLOAD_KEY_ALIAS").orNull
val uploadKeyPassword = providers.environmentVariable("SLOU_UPLOAD_KEY_PASSWORD").orNull
val uploadCredentials = listOf(uploadStore, uploadPassword, uploadAlias, uploadKeyPassword)
require(uploadCredentials.all { it == null } || uploadCredentials.all { !it.isNullOrBlank() }) {
    "Provide all four SLOU_UPLOAD_* signing variables, or none for an unsigned build."
}

android {
    namespace = "mx.com.sloustudio.app"
    compileSdk = 37

    defaultConfig {
        applicationId = "mx.com.sloustudio.app"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        minSdk = 26
        targetSdk = 37
        versionCode = 16
        versionName = "0.1.15"
    }

    signingConfigs {
        if (uploadStore != null) {
            create("upload") {
                storeFile = file(uploadStore)
                storePassword = uploadPassword
                keyAlias = uploadAlias
                keyPassword = uploadKeyPassword
            }
        }
    }

    buildTypes {
        debug {
            buildConfigField("String", "API_BASE", "\"$debugApi\"")
        }
        release {
            if (uploadStore != null) signingConfig = signingConfigs.getByName("upload")
            buildConfigField("String", "API_BASE", "\"$prodApi\"")
            isMinifyEnabled = true
            isShrinkResources = true
            ndk { debugSymbolLevel = "FULL" }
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
    implementation(libs.firebase.crashlytics)
    implementation(libs.play.integrity)
    implementation(libs.core.splashscreen)
    implementation(libs.profileinstaller)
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
    implementation(libs.lucide)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    implementation(libs.browser)
    implementation(libs.biometric)
    implementation(libs.fragment.ktx)
    implementation(libs.exifinterface)
    debugImplementation(libs.compose.ui.tooling)

    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    androidTestImplementation("androidx.test:runner:1.8.0-alpha03")
    androidTestImplementation("androidx.test.ext:junit:1.4.0-alpha03")
    // Android 17 removed an InputManager API used by the stable Espresso release.
    androidTestImplementation("androidx.test.espresso:espresso-core:3.8.0-alpha03")
    testImplementation(libs.junit)
}

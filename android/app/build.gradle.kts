import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

// Release signing from the gitignored keystore.properties; without it the release stays unsigned.
val keystoreProps = Properties().apply {
    rootProject.file("keystore.properties").takeIf { it.exists() }?.inputStream()?.use(::load)
}

// Version and build number are the root package.json's, which a release raises.
val rootManifest = JsonSlurper().parse(rootProject.file("../package.json")) as Map<*, *>

android {
    namespace = "com.aiyu.tasker"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.aiyu.tasker"
        minSdk = 26
        targetSdk = 36
        versionCode = rootManifest["buildNumber"] as Int
        versionName = rootManifest["version"] as String
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
    }

    signingConfigs {
        keystoreProps.getProperty("storeFile")?.let { file ->
            create("release") {
                storeFile = rootProject.file(file)
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.findByName("release")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug { applicationIdSuffix = ".debug" }
    }

    buildFeatures { compose = true }

    // The server for one person alone. Without `pnpm android:server` before, the app builds as well and does not offer it.
    sourceSets["main"].run {
        jniLibs.srcDir(rootProject.file("../dist/android/jniLibs"))
        assets.srcDir(rootProject.file("../dist/android/assets"))
    }

    androidResources {
        localeFilters += listOf("en", "hi", "es", "pt-rBR", "in", "ar", "fr", "ru", "de", "tr", "ja", "ko", "it", "vi", "th", "zh-rCN", "zh-rTW", "pl", "bn", "ta", "te", "mr", "gu", "kn", "ml", "pa", "ur")
        generateLocaleConfig = true
    }

    // The language is switched in the app, so a bundle must carry every language instead of splitting by the phone's.
    bundle {
        language {
            enableSplit = false
        }
    }

    packaging {
        // Node is a program, not a library: it has to lie on the disk as a file to be started.
        jniLibs.useLegacyPackaging = true
        resources.excludes += listOf("/META-INF/{AL2.0,LGPL2.1}", "/META-INF/*.version", "/META-INF/*.kotlin_module", "DebugProbesKt.bin")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        optIn.addAll(
            "androidx.compose.material3.ExperimentalMaterial3Api",
            "androidx.compose.material3.ExperimentalMaterial3ExpressiveApi",
        )
    }
}

dependencies {
    implementation(project(":engine"))
    implementation(project(":ui"))
    implementation(project(":editor"))
    implementation(project(":ydoc"))
    implementation(project(":feature:onboarding"))
    implementation(project(":feature:plan"))
    implementation(project(":feature:pages"))
    implementation(project(":feature:library"))

    implementation(libs.androidx.lifecycle.runtime)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.process)
    implementation(libs.androidx.core.splashscreen)
    implementation(libs.androidx.work.runtime)

    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)

    implementation(libs.kotlinx.coroutines.android)

    testImplementation(libs.junit)
}

plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
}

// Images, archive, trash, search, settings and sharing.
android {
    namespace = "com.aiyu.tasker.library"
    compileSdk = 37
    defaultConfig { minSdk = 26 }
    buildFeatures { compose = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

// The list of licences, the same file the web app shows.
androidComponents { onVariants { it.sources.assets?.addStaticSourceDirectory(rootDir.resolve("../src/shared/licences").path) } }

kotlin {
    compilerOptions {
        optIn.addAll(
            "androidx.compose.material3.ExperimentalMaterial3Api",
            "androidx.compose.material3.ExperimentalMaterial3ExpressiveApi",
        )
    }
}

dependencies {
    implementation(project(":ui"))
    implementation(project(":editor"))
    implementation(libs.dwell)
    implementation(libs.dwell.feedback)
}

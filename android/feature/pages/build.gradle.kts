plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
}

// Overview, pages and the design book.
android {
    namespace = "com.aiyu.tasker.pages"
    compileSdk = 37
    defaultConfig { minSdk = 26 }
    buildFeatures { compose = true }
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
    // For the equations in the printed design book, drawn as the editor draws them.
    implementation(libs.ratex)
    implementation(project(":ui"))
    implementation(project(":editor"))

    testImplementation(libs.junit)
}

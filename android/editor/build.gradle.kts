plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
}

// The editor for pages and sections: one text field per line, on top of `Edits` in :engine.
android {
    namespace = "com.aiyu.tasker.editor"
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
    implementation(project(":engine"))
    implementation(project(":ui"))
    implementation(libs.androidx.lifecycle.runtime.compose)
    // Draws equations as KaTeX does, which the web client uses. Native, for the processors named in :app.
    implementation(libs.ratex)
    testImplementation(libs.junit)
}

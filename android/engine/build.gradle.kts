plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

// Pure JVM: no Android classes here, so the engine runs under plain JUnit against MockWebServer.
kotlin {
    jvmToolchain(17)
}

dependencies {
    api(libs.okhttp)
    api(libs.kotlinx.coroutines.core)
    api(libs.kotlinx.serialization.json)
    implementation(libs.commonmark)
    implementation(libs.commonmark.tables)
    implementation(libs.commonmark.strikethrough)

    testImplementation(libs.junit)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.kotlinx.coroutines.test)
}

// The same Rust core as on the phone, built for this machine, so JUnit can load it.
val hostTarget = rootProject.file("ydoc/rust")
val cargoHost = tasks.register<Exec>("cargoHost") {
    workingDir = hostTarget
    val out = layout.buildDirectory.dir("rust-host")
    commandLine("cargo", "build", "--release", "--target-dir", out.get().asFile.path)
    inputs.files(fileTree(hostTarget) { include("src/**", "Cargo.toml", "Cargo.lock") })
    outputs.dir(out.map { it.dir("release") })
}
tasks.test {
    dependsOn(cargoHost)
    systemProperty("java.library.path", layout.buildDirectory.dir("rust-host/release").get().asFile.path)
    // Set to run the tests that need a real server: TASKER_TEST_URL=http://localhost:3000
    environment("TASKER_TEST_URL", System.getenv("TASKER_TEST_URL") ?: "")
    outputs.upToDateWhen { System.getenv("TASKER_TEST_URL").isNullOrEmpty() }
}

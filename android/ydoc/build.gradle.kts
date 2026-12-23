plugins {
    alias(libs.plugins.android.library)
}

// Only packages the Rust core (`rust/`, Yjs through `yrs`). Its Kotlin side is `YDoc` in :engine.
android {
    namespace = "com.aiyu.tasker.ydoc"
    compileSdk = 37
    ndkVersion = "28.2.13676358" // release.yml installs the same
    defaultConfig { minSdk = 26 }
}

val phoneAbis = listOf("arm64-v8a", "armeabi-v7a", "x86_64")

abstract class CargoNdk @Inject constructor(private val exec: ExecOperations) : DefaultTask() {
    @get:InputFiles @get:PathSensitive(PathSensitivity.RELATIVE) abstract val sources: ConfigurableFileCollection
    @get:Internal abstract val crate: DirectoryProperty
    @get:Internal abstract val target: DirectoryProperty
    @get:Internal abstract val ndk: DirectoryProperty
    @get:Input abstract val abis: ListProperty<String>
    @get:OutputDirectory abstract val out: DirectoryProperty

    @TaskAction
    fun build() {
        exec.exec {
            workingDir = crate.get().asFile
            environment("ANDROID_NDK_HOME", ndk.get().asFile.path)
            commandLine(
                listOf("cargo", "ndk", "-P", "26") + abis.get().flatMap { listOf("-t", it) } +
                    listOf("-o", out.get().asFile.path, "build", "--release", "--target-dir", target.get().asFile.path),
            )
        }
    }
}

androidComponents {
    val cargo = tasks.register<CargoNdk>("cargoNdk") {
        crate.set(layout.projectDirectory.dir("rust"))
        sources.from(fileTree("rust") { include("src/**", "Cargo.toml", "Cargo.lock") })
        target.set(layout.buildDirectory.dir("rust"))
        ndk.set(sdkComponents.ndkDirectory)
        abis.set(phoneAbis)
    }
    onVariants { it.sources.jniLibs?.addGeneratedSourceDirectory(cargo, CargoNdk::out) }
}

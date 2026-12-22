pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "Tasker"
include(":app")
include(":engine")
include(":ui")
include(":editor")
include(":ydoc")
include(":feature:onboarding")
include(":feature:plan")
include(":feature:pages")
include(":feature:library")

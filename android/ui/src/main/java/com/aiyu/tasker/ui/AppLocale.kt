package com.aiyu.tasker.ui

import android.app.Activity
import android.app.LocaleManager
import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import android.os.Build
import android.os.LocaleList
import java.util.Locale

/**
 * The app's own language. Android 13+ hands it to the system [LocaleManager], which also lists it under
 * Settings > App languages; below that the choice is kept in prefs and applied to each Context through [wrap].
 * The empty tag follows the phone, and a phone language without a translation shows English.
 */
object AppLocale {
    /** Must match the `values-*` folders; the manifest's locale list is generated from those. */
    val tags = listOf(
        "en", "hi", "es", "pt-BR", "id", "ar", "fr", "ru", "de",
        "tr", "ja", "ko", "it", "vi", "th", "zh-CN", "zh-TW", "pl", "bn",
        "ta", "te", "mr", "gu", "kn", "ml", "pa", "ur",
    )

    private const val PREFS = "app_locale"
    private const val KEY = "tag"

    private fun stored(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "").orEmpty()

    /** The chosen tag, or "" while the app follows the phone. */
    fun current(context: Context): String {
        if (Build.VERSION.SDK_INT < 33) return stored(context)
        val applied = context.getSystemService(LocaleManager::class.java).applicationLocales
        if (applied.isEmpty) return ""
        val locale = applied[0]
        fun matches(tag: String, region: Boolean) = Locale.forLanguageTag(tag).let { it.language == locale.language && (!region || it.country == locale.country) }
        return tags.firstOrNull { matches(it, region = true) } ?: tags.firstOrNull { matches(it, region = false) } ?: ""
    }

    fun set(activity: Activity, tag: String) {
        if (Build.VERSION.SDK_INT >= 33) {
            // The system recreates the activity itself.
            activity.getSystemService(LocaleManager::class.java).applicationLocales =
                if (tag.isEmpty()) LocaleList.getEmptyLocaleList() else LocaleList.forLanguageTags(tag)
        } else {
            activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, tag).apply()
            activity.recreate()
        }
    }

    /** [base] in the chosen language. Only does anything below Android 13; from there the system applies it. */
    fun wrap(base: Context): Context {
        if (Build.VERSION.SDK_INT >= 33) return base
        val tag = stored(base)
        // Formatting follows the same language as the text, and returns to the phone's when the choice is cleared.
        val locale = if (tag.isEmpty()) Resources.getSystem().configuration.locales[0] else Locale.forLanguageTag(tag)
        Locale.setDefault(locale)
        if (tag.isEmpty()) return base
        return base.createConfigurationContext(Configuration(base.resources.configuration).apply { setLocales(LocaleList(locale)) })
    }

    /** A language's own name ("Español"), readable whatever language the app is in. */
    fun nativeName(tag: String): String = Locale.forLanguageTag(tag).let { it.getDisplayName(it).replaceFirstChar { c -> c.titlecase(it) } }
}

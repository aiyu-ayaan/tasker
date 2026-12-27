package com.aiyu.tasker.engine.text

import kotlinx.serialization.json.Json

/* Languages of code blocks, as `codeLanguage.ts` of the web client has them. */

/** What the menu offers: the name behind ``` and the name shown. Any other can be typed. */
val CODE_LANGUAGES = listOf(
    "bash" to "Bash", "c" to "C", "cpp" to "C++", "csharp" to "C#", "css" to "CSS", "dockerfile" to "Dockerfile", "go" to "Go",
    "ini" to "INI, TOML", "java" to "Java", "javascript" to "JavaScript", "json" to "JSON", "kotlin" to "Kotlin", "mermaid" to "Mermaid", "php" to "PHP",
    "python" to "Python", "ruby" to "Ruby", "rust" to "Rust", "sql" to "SQL", "swift" to "Swift", "typescript" to "TypeScript",
    "xml" to "HTML, XML", "yaml" to "YAML",
)

private fun sign(pattern: String, vararg options: RegexOption) = Regex(pattern, options.toSet())
private val M = RegexOption.MULTILINE
private val I = RegexOption.IGNORE_CASE

/** Marks that hardly anything else has, the telling ones first: a wrong name is worse than none. */
private val SIGNS = listOf(
    "bash" to sign("""^#!.*\b(ba|z)?sh\b"""),
    "python" to sign("""^#!.*\bpython"""),
    "php" to sign("""^\s*<\?php"""),
    "xml" to sign("""^\s*<(!doctype|!--|/?[a-z][\w:-]*[\s/>])""", I),
    "cpp" to sign("""^\s*#include\s*[<"][\s\S]*(\bstd::|\bclass\b|<iostream>)""", M),
    "c" to sign("""^\s*#include\s*[<"]""", M),
    "go" to sign("""^package \w+[\s\S]*^func\b""", M),
    "rust" to sign("""\bfn \w+\s*[<(][\s\S]*(\blet\b|->|::)|\bfn main\("""),
    "swift" to sign("""^import (Foundation|SwiftUI|UIKit)\b|\bguard let\b""", M),
    "kotlin" to sign("""\bfun (\w+\.)?\w+\s*\(|^\s*(data class|val \w+\s*=)""", M),
    "csharp" to sign("""^using System\b|^namespace [\w.]+""", M),
    "java" to sign("""\bpublic (static |final |abstract )*(class|void|interface|enum)\b"""),
    "dockerfile" to sign("""^FROM \S+[\s\S]*^(RUN|COPY|CMD|WORKDIR|ENTRYPOINT) """, M),
    "sql" to sign("""^\s*(SELECT\b[\s\S]*\bFROM|INSERT INTO|UPDATE \w+\s+SET|DELETE FROM|CREATE TABLE|ALTER TABLE)\b""", I),
    "ruby" to sign("""^\s*(def \w+|class \w+|require ['"])[\s\S]*^\s*end\s*$""", M),
    "python" to sign("""^\s*(def \w+\(.*\).*:\s*$|from [\w.]+ import |import [\w.]+\s*$|class \w+.*:\s*$)""", M),
    "typescript" to sign("""^\s*(export )?(interface|type) \w+.*[={]|\b(const|let|function)\b[\s\S]*:\s*(string|number|boolean)\b""", M),
    "javascript" to sign("""\b(const|let|var) [\w{\[].*=|=>|\bfunction\s*\w*\(|\bconsole\.\w+\(|^import .+ from ['"]""", M),
    "bash" to sign("""^\s*(\$ |sudo |apt(-get)? |pnpm |npm |yarn |git |docker |cd |ls |echo |curl |mkdir |export \w+=)""", M),
    "css" to sign("""^[^\n{}]+\{\s*\n\s*[\w-]+\s*:[^;\n]+;""", M),
    "ini" to sign("""^\[[\w. -]+\]\s*\n\s*[\w.-]+\s*=""", M),
    "yaml" to sign("""^[\w-]+:( [^\n]+)?\n(\s*[\w-]+:( |$)|\s*- )""", M),
)

private val BRACES = Regex("""^\s*[\[{]""")

/** The language a block most likely is in, or "" if nothing tells. Only its beginning is looked at. */
fun guessLanguage(code: String): String {
    if (code.length < 20_000 && BRACES.containsMatchIn(code) && runCatching { Json.parseToJsonElement(code) }.isSuccess) return "json"
    val start = code.take(2000)
    return SIGNS.firstOrNull { it.second.containsMatchIn(start) }?.first.orEmpty()
}

/** A typed name as it can stand behind ``` in Markdown. */
fun fenceName(typed: String): String = typed.replace(Regex("""[`~\s]+"""), "").take(40)

/* -------------------------------------------------------------- Colours */

enum class CodeKind { Comment, Text, Number, Keyword }

data class CodeColour(val from: Int, val to: Int, val kind: CodeKind)

private val ALIASES = mapOf(
    "sh" to "bash", "shell" to "bash", "zsh" to "bash", "h" to "c", "c++" to "cpp", "cc" to "cpp", "cs" to "csharp", "c#" to "csharp",
    "golang" to "go", "toml" to "ini", "js" to "javascript", "jsx" to "javascript", "ts" to "typescript", "tsx" to "typescript",
    "kt" to "kotlin", "py" to "python", "rb" to "ruby", "rs" to "rust", "html" to "xml", "svg" to "xml", "yml" to "yaml", "docker" to "dockerfile",
)

private val KEYWORDS = ("abstract and as async await break case catch class const continue def default defer do echo elif else end enum export extends " +
    "false final finally fn for from fun func function go guard if impl implements import in interface is let match mod mut namespace new nil " +
    "None not null object or override package pass private protected pub public raise readonly return self static struct super switch then this " +
    "throw throws trait True False true try type typeof use using val var void when where while with yield").split(' ').toSet()

private val SQL = ("add all alter and as asc between by case create cross default delete desc distinct drop else end exists foreign from full group " +
    "having in index inner insert into is join key left like limit not null offset on or order outer primary references right select set table " +
    "then union unique update values view when where").split(' ').toSet()

private const val STRING = """"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`"""
private const val SLASHES = """//.*|/\*[\s\S]*?(?:\*/|$)"""
private const val HASH = """(?<![^\s;])#.*"""

private fun commentsOf(language: String) = when (language) {
    "bash", "dockerfile", "ini", "python", "ruby", "yaml" -> HASH
    "php" -> "$SLASHES|$HASH"
    "sql" -> """--.*|/\*[\s\S]*?(?:\*/|$)"""
    "xml" -> """<!--[\s\S]*?(?:-->|$)"""
    "css" -> """/\*[\s\S]*?(?:\*/|$)"""
    "json" -> null
    else -> SLASHES
}

/** What to colour in a block whose fence says [params]; without a name the language is guessed. */
fun codeColours(code: String, params: String): List<CodeColour> {
    if (code.length > 20_000) return emptyList()
    val named = params.substringBefore(' ').lowercase()
    val language = if (named.isEmpty()) guessLanguage(code) else ALIASES[named] ?: named
    if (CODE_LANGUAGES.none { it.first == language }) return emptyList()
    // Rust writes lifetimes with a single quote.
    val strings = if (language == "rust") """"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\\n])'""" else STRING
    val comment = commentsOf(language) ?: "(?!)"
    val words = when (language) { "sql" -> SQL; "css", "json", "xml", "yaml", "ini" -> setOf("true", "false", "null"); else -> KEYWORDS }
    return Regex("($comment)|($strings)|\\b(\\d[\\w.]*)|([A-Za-z_]\\w*)").findAll(code).mapNotNull { m ->
        val kind = when {
            m.groups[1] != null -> CodeKind.Comment
            m.groups[2] != null -> CodeKind.Text
            m.groups[3] != null -> CodeKind.Number
            (if (language == "sql") m.value.lowercase() else m.value) in words -> CodeKind.Keyword
            else -> return@mapNotNull null
        }
        CodeColour(m.range.first, m.range.last + 1, kind)
    }.toList()
}

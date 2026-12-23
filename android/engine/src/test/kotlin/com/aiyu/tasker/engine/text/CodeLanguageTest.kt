package com.aiyu.tasker.engine.text

import org.junit.Assert.assertEquals
import org.junit.Test

class CodeLanguageTest {
    /** Die Fälle von `codeLanguage.test.ts`. */
    private val cases = listOf(
        "python" to "def add(a, b):\n    return a + b\n\nprint(add(1, 2))\n",
        "python" to "import os\nfor f in os.listdir(\".\"):\n    print(f)\n",
        "ruby" to "require 'set'\ndef add(a)\n  a\nend\n",
        "javascript" to "const x = await fetch(\"/api\");\nconsole.log(await x.json());\n",
        "typescript" to "export function add(a: number, b: number): number {\n  return a + b;\n}\n",
        "bash" to "#!/bin/sh\ncd /tmp && ls -la | grep foo\n",
        "bash" to "sudo apt update\npnpm install\n",
        "json" to "{\n  \"a\": 1,\n  \"b\": [true, null]\n}\n",
        "sql" to "SELECT id, name FROM users WHERE age > 3;\n",
        "kotlin" to "fun main() {\n    println(listOf(1, 2))\n}\n",
        "swift" to "import Foundation\nfunc add(_ a: Int) -> Int { a }\n",
        "xml" to "<div class=\"a\">\n  <p>Hi</p>\n</div>\n",
        "php" to "<?php\necho \"x\";\n",
        "css" to ".a {\n  color: red;\n  margin: 0 auto;\n}\n",
        "yaml" to "name: test\nitems:\n  - a\n  - b\n",
        "ini" to "[server]\nport = 80\n",
        "rust" to "fn main() {\n    let mut v = Vec::new();\n}\n",
        "go" to "package main\n\nfunc main() {\n}\n",
        "java" to "public class A {\n  public static void main(String[] args) {}\n}\n",
        "csharp" to "using System;\nclass A {}\n",
        "c" to "#include <stdio.h>\nint main(void) { return 0; }\n",
        "cpp" to "#include <iostream>\nint main() { std::cout << 1; }\n",
        "dockerfile" to "FROM node:24\nRUN pnpm install\n",
        "" to "Remember to call the harbour master about the berth on Friday and bring the forms.",
        "" to "apples\nbananas 3\ncherries\n",
        "" to "Note: call him\n",
    )

    @Test fun guessesTheLanguageOfABlockAndNoneForProse() {
        for ((language, code) in cases) assertEquals(code, language, guessLanguage(code))
    }

    private fun coloured(code: String, params: String) = codeColours(code, params).map { code.substring(it.from, it.to) to it.kind }

    @Test fun coloursCommentsStringsNumbersAndKeywords() {
        assertEquals(
            listOf("const" to CodeKind.Keyword, "\"a // b\"" to CodeKind.Text, "12" to CodeKind.Number, "// x" to CodeKind.Comment),
            coloured("const a1 = \"a // b\" + 12; // x", "js"),
        )
        assertEquals(listOf("def" to CodeKind.Keyword, "pass" to CodeKind.Keyword, "# it's" to CodeKind.Comment), coloured("def f():\n    pass # it's", ""))
        assertEquals(listOf("select" to CodeKind.Keyword, "-- all" to CodeKind.Comment), coloured("select -- all", "SQL"))
        assertEquals(emptyList<Pair<String, CodeKind>>(), coloured("const a = 1", "text"))
        assertEquals(emptyList<Pair<String, CodeKind>>(), coloured("if 1", "brainfuck"))
    }

    @Test fun aTypedNameCanStandBehindTheFence() {
        assertEquals("ObjectiveC", fenceName("  Objective C `\n"))
    }
}

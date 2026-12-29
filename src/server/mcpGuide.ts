/** What an agent has to know about Tasker beyond the descriptions of the tools. Read with the tool `guide`. */
export const GUIDE = {
  overview: `# How Tasker is built

Everything belongs to a **project**. Projects nest (\`parentId\`); a project shows only its own content, not that of its sub-projects. Its \`mode\` says what it is for: \`both\`, \`tasks\` or \`notes\`. Its \`icon\` is one emoji that stands before its name everywhere; give every project and sub-project you create one that fits and that its neighbours do not have. An image can stand there instead, such as an app logo: upload it to that project and set \`iconImageId\` to its id (\`list_images\`, or the id in the returned Markdown) with \`update_item\`; the emoji stays as the fallback, and \`iconImageId: null\` removes the image.

**Work**
- **task**: title, Markdown description, status (open, ready, progress, done), priority (0 none, 1 high, 2 medium, 3 low), labels (\`tags\`), one mark, dependencies (\`deps\`). Tasks nest through \`parentId\`. A task sits in exactly one place: under a parent task, in a milestone, in a group, or loose in the backlog.
- **milestone**: a goal with tasks. It appears in the plan and timeline once it has a release. \`startDate\` and \`endDate\` are YYYY-MM-DD; with \`endAuto\` the end follows the forecast.
- **release**: a version (\`name\` "1.2.0", \`title\`, \`desc\` as the introduction of the changelog) that collects milestones. **stage**: a channel it is published on, ticked off with \`doneAt\`. **heading**: a heading in its changelog. A task's line there is its field \`changelog\`; \`changelogSkip\` leaves it out.
- **group**: a drawer in the backlog. **mark**: an emoji with a name (Bug, Feature), one per task.
- Tasks and milestones share one sequence of numbers. \`$142\` in any text links to number 142.

**Writing**
- **note**: a page in Markdown with an icon. Pages nest to any depth through \`parentId\`, always within one project. Its \`job\` says what it does for its reader: \`links\`, \`todo\`, \`meeting\` or \`journal\`; see \`guide\` with topic "pages" before you write a list of links, a to-do list, meeting notes or a journal.
- **Design book**: tasks with \`doc: true\` are its sections, numbered in up to three levels, with \`maturity\` idee (idea), entwurf (draft), fest (settled) or verworfen (dropped). A task says with \`sectionId\` which section it carries out. **pillar**: a principle that sections serve. **term**: an entry of the glossary. **catalog**: a table of typed columns, shown in a text with \`![[katalog:Name]]\`.

**Rules**
- Unclear and Blocked are never set. A task is unclear while its text has an open question, and blocked while it has a blocked block (see \`guide\` with topic "markdown") or a dependency is not done.
- The status of a parent follows its subtasks.
- Finished work is archived, not deleted. Deleting moves to the trash, from where it can be restored for a while.
- Every object has a \`version\`. Pass the one you read if nobody may have changed it in between; without it the change applies to the current one.
- You can do what the person has allowed this connection, per project: read, create, edit, delete. Never more than they can do themselves. \`my_access\` shows it, \`request_access\` asks for more. Not over MCP, on purpose: sharing, accounts, permissions, server settings and emptying the trash.`,

  markdown: `# Text in Tasker

Descriptions and pages are ordinary Markdown (GFM: tables, task lists, fenced code with a language). These additions are plain text too:

| Write | Shows |
|---|---|
| \`$142\` | link to the task or milestone with that number |
| \`[Title](/s/<page id>)\` | link to a page or project, always with its current title |
| \`[⟳ Title](/s/<page id>)\` alone in its paragraph | the content of that page, synced |
| \`- ? Question\` | an open question: the task counts as unclear |
| indented \`→ answer\` below it | the question is answered |
| \`!> Reason\` | a blocked block: the task counts as blocked |
| \`> [!Decision 28.11.2026] What\` and more \`> \` lines | a decision with its reasons |
| \`> 💡 Text\` | a callout; any emoji works |
| \`- ▸ Title\` with indented content | a closed toggle (\`▾\` open) |
| \`- ▥ Title\` entries of one list | columns side by side |
| \`[TOC]\` alone on a line | table of contents |
| \`$\\\`E=mc^2\\\`$\` or a code block \`math\` | equation |
| a code block \`mermaid\` | a diagram, drawn from Mermaid source: see "Diagrams" below |
| \`[text](color:red)\`, \`[text](color:red-bg)\` | colour: gray, brown, orange, yellow, green, blue, purple, pink, red |
| \`[Label](button:task?title=Call%20Bob)\` | a button that creates a task (also \`page\`, \`todo\`) |
| \`[@Name](person:<user id>)\` | a person; ids from \`people\` |
| \`![Alt](/api/bilder/<id>)\` | an image of the gallery |
| \`[name.pdf](/api/files/<id>.pdf)\` | an uploaded file; video and sound get a player |

The title of a task or page is a field of its own: do not repeat it as a heading in the text. A \`$\` directly before a number is a link, so write amounts as \`5 $\` or in code.

## Diagrams

A code block \`mermaid\` is drawn in pages and descriptions. The tab **Diagrams** of a project collects all diagrams of its pages (not those in tasks); there is no tool or kind of its own: create and change them as a \`note\`.

- **One subject per page**: title the page after what the diagram shows, then the block, then a few sentences of explanation if needed.
- **Folders** are parent pages. For an architecture create a page "Architecture" with \`icon\` "📁" (it shows as a folder even while empty) and put the pages with diagrams below it with \`parentId\`; folders nest. Look with \`list_items\` for a folder that exists before you make one.
- **In another page** show it live with \`[⟳ Title](/s/<page id>)\` alone on a line, or link it with \`[Title](/s/<page id>)\`. Do not copy the source.
- **When the code changes**, change the source on that page, so that one diagram stays true.
- **Which kind**: \`flowchart\` with \`subgraph\` for the parts of a system, \`C4Context\` for its surroundings, \`sequenceDiagram\` for what happens in a request, \`erDiagram\` for the database, \`classDiagram\`, \`stateDiagram-v2\`, \`mindmap\`, \`gantt\`, \`timeline\`, \`journey\`, \`gitGraph\`, \`kanban\`, \`requirementDiagram\`, \`quadrantChart\`, \`pie\`, \`xychart-beta\`, \`sankey-beta\`, \`block-beta\`.
- **So that it draws**: put labels with brackets, colons or slashes in quotes (\`api["API (REST)"]\`), do not use \`end\` as the id of a node, and keep it below about 30 nodes; split larger ones into several pages. Links and scripts inside a diagram do not work.`,

  pages: `# Pages with a job

A text page (\`note\`) can do something for its reader. The field \`job\` says what; the text stays ordinary Markdown and has to be written as below, or the job finds nothing in it. Set it with \`create_item\` or \`update_item\`. A canvas has none.

| \`job\` | How to write the text | What the apps do with it |
|---|---|---|
| \`links\` | one link per entry, nothing else in the entry: \`- [ ] [Title](https://…)\` | a card for each link, unopened ones first, one of them is suggested at each visit; ticked means opened |
| \`todo\` | \`- [ ] open\`, \`- [x] done\` | done entries go below the open ones and can be folded away; the overview says how many are open |
| \`meeting\` | fields as \`Date:\` and \`People:\` at the top, then headings, one of them \`## Action items\` with \`- [ ] …\` below it | one press turns the open action items into tasks of the project |
| \`journal\` | the page itself holds no days: each day is a subpage (\`parentId\`) with the title \`YYYY-MM-DD\` | opens or makes the page of today, and offers what was left open on the last day |
| empty | anything | the app offers a job once the page looks like one |
| \`plain\` | anything | the person said no, or wants an ordinary page: do not change it unless asked |

- **To save a link**, look for a page with \`job: links\` in that project first (\`list_items\` with kind \`note\`) and add it with \`append\` in \`update_item\`. Do not save an address twice. Do not tick links: only the person opens them.
- **To add to a to-do list**, append an entry. Keep the order that is there: the apps sort only what they show, not the text.
- **Action items as tasks**: make a task for each (\`create_many\`), then replace the entry with \`- $142\`, the number of the task. An entry with a number is not offered again.
- **For a journal**, look for the subpage of that day before you make one: there is one per day.
- **To use a page again**, read it and make a new one with the same \`job\` and headings, without what was written in it.`,

  migrate: `# Moving a folder of projects into Tasker

1. Look at the folder first: which directories are projects, which files are documentation, which hold plans or to-dos. Tell the person the structure you intend and ask before creating much.
2. \`list_projects\`: what is there already is not created again.
3. One project per real project, sub-projects for parts that live on their own. \`mode\`: \`notes\` for documentation only, otherwise \`both\`. Give each an \`icon\`.
4. Documentation (README, docs/, ADRs) becomes notes: one page per file, folders as parent pages. Take the first heading as the title and leave it out of the text. Keep the text; do not summarise unless asked.
5. To-dos (TODO files, checklists, roadmaps, issues) become tasks: phases as milestones, sections as parent tasks or groups, lines as tasks, finished ones with status \`done\`. If a version is planned, a release with its milestones.
6. Create with \`create_many\`: up to 100 at once, and later items refer to earlier ones as \`@key\`, so a whole tree takes one call.
7. Relative links between files: create the pages first, then replace the links with \`/s/<id>\` in a second pass (\`update_item\`).
8. Images and files: upload them, then put the returned Markdown into the text. With a shell this is far cheaper than the tool \`upload\`:
   \`curl -H "Authorization: Bearer $TOKEN" -F projectId=<id> -F file=@plan.pdf <server>/api/files\`
   \`curl -H "Authorization: Bearer $TOKEN" -F projekt=<id> -F name=diagram -F bild=@diagram.png <server>/api/bilder\` (PNG or WebP; convert others first)
9. Never copy secrets: no .env files, keys, tokens or passwords. Leave out source code, dependencies and build output; the repository stays their home. Link to it.
10. At the end compare: list what you created against the files you read, and tell the person what you left out.`,
} as const;

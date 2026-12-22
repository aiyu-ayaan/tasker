# Notes and tasks on one screen

## Why

A note and a task can never be seen together. Both use the one `selected`, so opening a page leaves the plan,
and following a task link leaves the page. A task does not say which pages mention it, a page does not list its
tasks, and the sidebar keeps the pages in a box of their own. That is why notes feel like a second app.

## Decisions

1. **The open page and the open task are separate** (`note` and `selected` in the store).
   - Overview: the page fills the view, a task opens in the inspector beside it.
   - Plan, timeline and skill tree: the page opens in the right-hand pane beside the view. There is one pane. A task
     lies on top of the page; closing the task shows the page again.
   - Changing the tab keeps the page: from a page to the plan, both stand side by side.
2. **Links lead both ways**, from the `$142` references that the texts already contain. Nothing new is stored.
   - A page lists its tasks with their status, and a field adds a task to it.
   - The inspector lists the pages that mention a task or milestone and can start one.
   - Rows in the plan show how many pages mention them.
   - A task dragged from the plan onto a page becomes a link in the text.
3. **Sidebar:** the pages stand under their project.
4. **Overview replaces the Notes tab** and comes first: work in progress and next tasks beside the latest pages.
   Its address stays `/<project>/notes`.

## Approaches

- *Two halves with a divider, both always open:* always two narrow columns, a third for the inspector.
- *Notes as rows in the plan:* the plan is ordered by milestones, and pages have no place there.
- *One pane beside every view* (chosen): it exists already as the inspector and works on small screens.

## Limits

- A page is mounted once at a time: two editors for the same page would race.
- With the live server `note.desc` follows a few seconds after the typing, and so do the lists made from it.
- `$20` as an amount of money counts as a reference if there is a task 20, as it does in the text itself.

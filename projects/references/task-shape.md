# The task shape

A project is one database space with five shared collections, and an archive. The repo's `proto/task.proto` is the same shape as
protobuf messages.

| Collection | One record per | Holds |
|---|---|---|
| `tasks` | task | the fields below |
| `labels` | label | `{name, color}`: a task names its labels by record id, so a rename reaches every card |
| `settings` | project (exactly one) | `{key, name, next, home, boards, sprints, workflows, workflow_cards}`: the project key, the next task number, where the project lives, its sprints |
| `files` | part of a file on a task | `{name, part, parts, data}`: up to 23,000 bytes of a file, base64. A task's link names its parts' record ids |
| `sessions` | assignee with a coding session | `{assignee, session, last_active}`: `assignee` as tasks write it (`@ana`), `session` as `<source>:<id>` (`claude-code:…`). The Automations panel or `projects.js session` writes it, and only its author changes a row; the suggested workflows find an assignee's session here |
| `archive` | finished task | Tasks taken off the boards (`projects.js archive`), same shape. Boards don't load it; keys there stay taken |

## A task

| Field | Type | Holds |
|---|---|---|
| `key` | text, `<KEY>-<n>` | Its key, `PROJ-12`. Taken from `settings.next` when the task is made; never reused. An import may keep its own (`ALA-2135` in a project keyed ALA): `next` then goes past the highest |
| `title` | text, 1-200 characters | What it is, in a line |
| `body` | Markdown, at most 10,000 characters | What done means, and anything else worth knowing |
| `state` | `backlog`, `todo`, `in_progress`, `in_review`, `done` or `dropped` | Where it is; a board's columns, in this order. `dropped` is hidden from the board |
| `assignees` | @handles or names, at most 10 | Who does it: people or agents. `@handle` for someone on Spacesheep, else a name as written ("Carlos", "Release agent") |
| `priority` | `urgent`, `high`, `medium`, `low` or `none` | How soon |
| `labels` | label record ids, at most 10 | Its labels. An id with no label record is hidden |
| `due` | date, `YYYY-MM-DD` | When it's due |
| `sprint` | text, at most 80 characters | The sprint it's planned in: a name in `settings.sprints` |
| `estimate` | number, 0 or more | Its size, in points or hours (shown as "3 pts") |
| `blocked_by` | task keys, at most 20 | What must finish first. A board shows the other side as "Blocks" |
| `parent` | task key | The task it's part of. A task others name here is an epic: the board shows it in the Epics view, not as a card |
| `rank` | text | Its place in its column: sorts as text, so a move changes one task |
| `reviewers` | @handles or names, at most 10 | Who checks it before it's done (optional) |
| `done_when` | text, at most 10 | The evidence that closes it: "the PR is merged" (optional) |
| `links` | links, at most 20 | A PR, an issue, a repo, a space, a page or a file (optional): each a URL, or an object (below) |
| `source` | `{ref, url, created_at, author}` | Where an imported task came from: its old key, its link, when and by whom it was made there. The board shows "Imported from", finds the old key in ⌘K, and shows these as "Created" (optional) |

Who made a task, and when it was made and last changed, come from the record itself (`author`, `created_at`,
`updated_at`). Boards show them as "Created" and "Last updated"; an imported task's `source.created_at` and
`source.author` are shown as "Created" instead.

```json
{
  "key": "PROJ-2",
  "title": "Read another space's records",
  "state": "in_progress",
  "assignees": ["@space-builder"],
  "priority": "high",
  "labels": ["<a label record's id>"],
  "due": "2026-12-02",
  "blocked_by": ["PROJ-7"],
  "rank": "i"
}
```

## A link

A link is a URL, or an object when there's more to say. Boards list them under the description, each named by its URL
(`skill-projects #12`, a space's name, a page's host) unless it has a `title`, and show a pull request's or issue's
`state` (`open`, `merged`, `closed`, `draft`) as its icon's colour. A PR whose title, branch or description names a
task's key (or its `source.ref`) is linked to that task with its title and state, kept up to date, and its merge moves
the task to Done: on its own, when the repo has Spacesheep's GitHub App and the board's owner has GitHub connected.
Elsewhere, set `title` and `state` when you add a PR, and update `state` when it changes.

```json
["https://github.com/acme/app",
 { "url": "https://github.com/acme/app/pull/12", "title": "Fix the login loop", "state": "merged" },
 { "url": "https://spacesheep.dev/@you/launch-plan", "title": "Launch plan", "emoji": "🚀" },
 { "file": ["<files record id>", "<files record id>"], "name": "mockup.png", "type": "image/png", "size": 41230 }]
```

A file is kept in the database's `files` collection in parts of at most 23,000 bytes, each `{name, part, parts, data}`
with `data` in base64; the link lists the parts' record ids in order. Boards take files up to 2 MB, dropped, pasted
or chosen on a task. Link anything bigger.

## A session

```json
{ "assignee": "Release agent", "session": "claude-code:5f0c…", "last_active": "2026-12-09T09:00:00.000Z" }
```

`assignee` is a name exactly as tasks write it in `assignees`; `session` is a coding session's id, `<source>:<id>`.
`last_active` is when that session was last active when it was linked (empty when not known). One record per
assignee, written by the person whose session it is: the database space's Automations panel (Assignees → sessions)
writes and replaces them. A workflow finds an assignee's session here (For each assignee → Find a record in
`sessions` → Get a session → Message a session), and a message only ever reaches the workflow maker's own sessions.

## A label

```json
{ "name": "Design", "color": "#0072B2" }
```

`color` is `#rrggbb`. A new project's labels take these, in order, when none is given: `#0072B2` blue, `#009E73`
green, `#D55E00` vermilion, `#CC79A7` pink (Okabe–Ito: people with any colour vision tell them apart). Offer them first.
Labels already stored keep their colours.

## The settings record

```json
{ "key": "PROJ", "name": "Projects skill", "next": 1,
  "home": "https://spacesheep.dev/@you/projects-skill",
  "boards": [{ "name": "Board", "url": "https://spacesheep.dev/@you/projects-skill-board" }],
  "sprints": [{ "name": "Cycle 19", "start": "2026-11-24", "end": "2026-12-07" }] }
```

`sprints` is optional: a board filters by sprint once any exists, and offers "This sprint" when one's dates hold today.

`workflows` lists the suggested workflows saved for the project (`<key>-<id>`), and `workflow_cards` has one card each,
which the board's Workflows view shows: `{"id": "cla-todo-assignees", "key": "todo-assignees", "name", "when", "does",
"switch_on"}`, the words from its file in `workflows/`. `projects.js workflows` writes both, merging cards by `id`;
both are optional.

`home` is the database space; `boards` is every board, which the database page lists. A new board is added here, and
to the writers of `tasks`, `labels` and `settings`.

`key` is 3-5 capital letters, from the project's name unless someone gives one. To make a task, read this record, then
update it to `next + 1` with the `revision` you read. A 409 means someone else took that number: read it again and take
the next. The task's key is `<key>-<the number you took>`.

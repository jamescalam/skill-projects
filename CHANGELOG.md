# Changelog

All notable changes to this skill are documented in this file. Keep each release short: at most 6 lines.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this skill adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The board's Workflows view shows each workflow On or Off, live, with a switch for whoever may switch it (the board's editors) and the count On. When two people grant a board the same workflow, each row names whose it is. On a Spacesheep from before, rows still say saved.
- `projects.js workflows` lets each board switch its project's workflows (a `switch` grant per board, the rest of the access list kept); run it again on a project saved before.

## [1.6.1] - 2026-12-14

### Changed

- The Workflows view reads at a glance: one row per workflow, its trigger and result as two icons (Todo → Assignees, PR merged → Done), grouped by kind, with the sentences folded under each row and one Open Workflows link. A saved row no longer says Off, since the board can't read whether it's On.

## [1.6.0] - 2026-12-14

### Added

- A Workflows view on the board, from a Workflows button in the bar between Command menu and New task (⇧W, `#s=workflows`): the project's saved workflows, each with when → does, when to switch it on and a link to it in Workflows; the nine suggestions and how to save them when none are. Saved ones show as saved Off: the board can't read On/Off yet.
- `projects.js workflows` also writes `workflow_cards` on the settings record, one per saved workflow, merged by id; a project saved before gets its cards on the next run.

### Fixed

- A project built with the MCP tools (a chat connector, Shepherd) now saves the suggested workflows too: both ways of building end with that step, where before only the workflows section named it.

## [1.5.0] - 2026-12-11

### Added

- A `sessions` collection on the database: one record per assignee, `{assignee, session, last_active}`, naming the coding session that works for them. The Automations panel writes it, and workflows read it to message an assignee's session.
- Nine suggested workflows (`workflows/`): Todo and In review message the assignees' and reviewers' sessions, PRs move their tasks, Done tells the tasks it blocked, a bell when a session needs you, a daily digest, a check on stale work, and GitHub issues as new tasks.
- `projects.js workflows <database>` saves them for a project, each checked first and Off; one needing a node Spacesheep doesn't have yet is skipped with why. The ids it saved are kept in the settings record's `workflows`, so running it again skips them and leaves one switched On as it is; `--replace` saves over them, Off again.
- `projects.js session <database> --assignee @you --session <source>:<id>` writes or updates your row in `sessions`, so the workflows can message you about your tasks.

## [1.4.1] - 2026-12-04

### Changed

- A PR that names a task's key is linked to it and closes it on merge by itself, where the repo has Spacesheep's GitHub App: no rule to save.

## [1.4.0] - 2026-12-04

### Added

- Links under a task's description: pull requests, issues, repos, spaces, pages and files, one row each, the first 3 until Show more. A PR's state colours its icon. Add by +, paste or drop; files up to 2 MB go in the new `files` collection. A task holds 20; what doesn't fit is named under Links and not added, even when someone else filled the last place during an upload.
- The description reads as text with addresses shown by name; a click edits it.

### Changed

- The fold is Epic, Estimate, Blocked by, Blocks and Reviewers as values, not boxes; blocked-by tasks are picked from a menu. The sprint moved to the top strip as its number.

## [1.3.2] - 2026-12-03

### Fixed

- The task panel is back to the chosen layout: epic first in the fold under the description, with no row of its own. The fold opens when any field in it is set, and fits a phone.

## [1.3.1] - 2026-12-03

### Fixed

- The task panel shows a task's epic in its own row; it was hidden in the closed fold. The fold (sprint, blocked by, reviewers) opens when one of them is set.

## [1.3.0] - 2026-12-02

### Added

- Boards filter by epic, assignee, label, priority and estimate: click any detail on a card or row. The filter lives in the address (`#f=`, `#task=`, `#s=`), so a link opens the board just so.
- The project home shows counts by status and by epic; each count, epic and task opens the board at it.

### Changed

- Solid icons and colour tokens throughout: amber means only Blocked, red only Urgent, and new labels take colour-blind-safe colours.
- Board cards, the list and epics show details as icons whose names slide out on hover; status shows once per column or group.
- The task panel lies over the board, with one toolbar of icon buttons (S, P, A, D, E, L) that open icon + text menus.
- Agents set `blocked_by` whenever a task waits on another.

## [1.2.0] - 2026-11-27

### Added

- Imports keep their own keys (`ALA-2135`), authors and dates; new tasks count on from there.
- Sprints and estimates on tasks, and a This sprint filter on the board.
- Assignees and reviewers by name as well as by @handle.
- `--team` puts a project in a team; `archive` moves finished tasks off the boards.
- `check` lists broken parents, blockers, labels and repeated keys.

### Fixed

- `add` read only the first 200 tasks.

## [1.1.0] - 2026-11-27

### Added

- Epics, with an Epics view, an epic filter and an Epic field on each task.
- `--show public` opens the boards to everyone, read only; the database stays private.

### Fixed

- The database page counted only the first 200 tasks.

## [1.0.0] - 2026-11-23

### Added

- `projects.js new` builds a project in about a second: database, labels, tasks and boards.
- `add` adds tasks later, and two agents adding at once never share a key.
- Boards show changes live and open at once on what the reader saw last.
- The database page lists the boards, where things stand and the last changes.

[unreleased]: https://github.com/jamescalam/skill-projects/compare/v1.6.1...HEAD
[1.6.1]: https://github.com/jamescalam/skill-projects/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/jamescalam/skill-projects/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/jamescalam/skill-projects/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/jamescalam/skill-projects/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/jamescalam/skill-projects/compare/v1.3.2...v1.4.0
[1.3.2]: https://github.com/jamescalam/skill-projects/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/jamescalam/skill-projects/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/jamescalam/skill-projects/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/jamescalam/skill-projects/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/jamescalam/skill-projects/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/jamescalam/skill-projects/releases/tag/v1.0.0

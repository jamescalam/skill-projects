# Changelog

All notable changes to this skill are documented in this file. Keep each release short: at most 6 lines.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this skill adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Boards filter by epic, assignee, label, priority and estimate, kept in the address (`#f=`, `#task=`, `#s=`) so a link opens them just so.

### Changed

- Solid icons and colour tokens for states, priorities and people; the task panel lies over the board instead of squashing it.
- Board cards: priority, key and who on top, then the title, then icon-only details. Click any detail to filter by it; Blocked by and Blocking go to the task. People's colours are slate and olive instead of amber and red, so amber means only Blocked and red only Urgent.
- The list groups tasks by status, its details as icons you click to filter; epics lead with their colour, split by status, and filter the tasks below.
- Agents set `blocked_by` whenever a task waits on another, so the board shows where work is stuck.
- The project home shows counts by status and by epic, and every count, epic and task opens the board at it.
- New labels without a colour take colour-blind-safe Okabe–Ito colours; stored labels keep theirs.
- The task panel: one toolbar of solid icon buttons (S, P, A, D, E, L), each opening an icon + text menu with a filter and number keys; a line saying it all, then the description; epic, sprint, blocked by and reviewers folded. A right-click on a card's detail opens the same menu.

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

[unreleased]: https://github.com/jamescalam/skill-projects/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/jamescalam/skill-projects/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/jamescalam/skill-projects/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/jamescalam/skill-projects/releases/tag/v1.0.0

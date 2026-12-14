#!/usr/bin/env node
// Every command the Projects skill runs, so a person allows this one script instead of a dozen calls.
// It talks to Spacesheep through the spacesheep CLI's MCP bridge (`spacesheep mcp`, one process for the
// whole run, its calls side by side), so a whole project is three round trips, not twenty. It runs only
// the CLI, with fixed arguments; if the CLI isn't installed, npx downloads it from npm. It reads only the
// files named on its command line and the skill's own templates and workflows, and writes nothing on this machine.
//
//   node projects.js new "<project name>" [--key PROJ] [--boards "Board, Design review"]
//                         [--labels "Design:#4f46e5, Bug:#b91c1c"] [--tasks tasks.json]
//                         [--visibility private|members|signed_in|public] [--people "a@b.c, @handle"]
//                         [--show signed_in|public] [--team "<team>" [--team-access view|edit]]
//                         [--archive done]
//       The database space, its settings and labels, the tasks in tasks.json, and each board, every
//       board allowed to write, all shared alike. --show opens the boards alone to everyone, read only:
//       the database stays as --visibility has it. --team puts every space in that team. --archive done
//       files done and dropped tasks in the archive, which boards don't load. Prints the links as JSON.
//   node projects.js add <database: @owner/slug or link> --tasks tasks.json [--archive done]
//       More tasks: takes their keys in one guarded claim, then makes them side by side.
//   node projects.js archive <database> [--before YYYY-MM-DD]
//       Moves done and dropped tasks (last changed before that day, if given) out of the boards, into the archive.
//   node projects.js check <database>
//       What's in it, and anything that points at nothing: counts per state, unknown parents, blockers and labels,
//       repeated keys, a counter behind the keys, boards that can't write. Prints JSON; exits 1 when something's wrong.
//   node projects.js workflows <database> [--only todo-assignees,daily-digest] [--team <team>] [--replace]
//       Saves the suggested workflows (workflows/*.json) for this project, every trigger Off, as <key>-<id>: each
//       checked first, and one that fails left unsaved with why. The ids saved are kept in the settings record's
//       `workflows`, and running it again skips them (`already_saved`), so a workflow someone switched On or edited
//       stays as it is. --replace saves over them too: those are then Off, with the template's graph. Each saved one
//       also gets a card in `workflow_cards` ({id, key, name, when, does, switch_on}), which the board's Workflows tab
//       shows: one saved before this wrote cards gets its card on the next run.
//   node projects.js session <database> --assignee @you --session claude-code:<id>
//       Writes your row in `sessions` (or updates it, with last_active now), so the suggested workflows can message
//       the session working as that assignee. Run it when you take a task.
//
// tasks.json is a list of tasks (or {"tasks": [...], "sprints": [...]}) in the task shape (references/task-shape.md),
// with conveniences: `labels` may name labels ("Design") as well as give record ids, and `blocked_by` / `parent` may
// name another task in this list by its title (or its place, 1 = the first) as well as by key. Leave `rank` out. A task
// may keep a key of its own (`"key": "ALA-2135"` when the project's key is ALA, or `"number": 2135`); the rest take the
// next free numbers, and the counter goes past the highest.

"use strict";
const fs = require("fs");
const path = require("path");
const { spawn, execSync } = require("child_process");

const TEMPLATES = path.join(__dirname, "..", "templates");
const STATES = ["backlog", "todo", "in_progress", "in_review", "done", "dropped"];
const PRIORITIES = ["urgent", "high", "medium", "low", "none"];
// A label given without a colour takes the next of these: Okabe–Ito, told apart with any colour vision.
const PALETTE = ["#0072B2", "#009E73", "#D55E00", "#CC79A7"];
const t0 = Date.now();
const ms = () => Date.now() - t0;
const log = (line) => process.stderr.write(`[${(ms() / 1000).toFixed(2)}s] ${line}\n`);
const die = (why) => { process.stderr.write(`projects.js: ${why}\n`); process.exit(2); };
const BODY_MAX = 10000;

// --- Arguments ---
const argv = process.argv.slice(2);
const cmd = argv.shift();
const flags = {}, rest = [];
const SWITCHES = new Set(["replace"]); // flags that take no value
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--") && SWITCHES.has(a.slice(2))) flags[a.slice(2)] = true;
  else if (a.startsWith("--")) { const k = a.slice(2); const v = argv[i + 1]; if (v === undefined || v.startsWith("--")) die(`--${k} needs a value`); flags[k] = v; i++; }
  else rest.push(a);
}
const list = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);

// --- The CLI's MCP bridge: one process, calls side by side ---
function findCli() {
  if (process.env.PROJECTS_CLI) return [process.env.PROJECTS_CLI];
  // npx's own copy, from its cache when it has one (0.2 s, not 0.8 s asking npm): the bridge rarely changes.
  for (const find of ["command -v spacesheep", "npx --prefer-offline -y -p spacesheep@latest -c 'command -v spacesheep'"]) {
    try { const bin = execSync(find, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 120000, killSignal: "SIGKILL" }).trim(); if (bin) return [bin]; } catch {}
  }
  return ["npx", "-y", "spacesheep@latest"];
}
function bridge() {
  const cli = findCli();
  const p = spawn(cli[0], [...cli.slice(1), "mcp"], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "", n = 0, err = "";
  const waits = new Map();
  p.stderr.on("data", (d) => { err += d; });
  p.stdout.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) >= 0;) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      const w = waits.get(m.id); if (w) { waits.delete(m.id); w(m); }
    }
  });
  p.on("exit", () => { for (const w of waits.values()) w({ error: { message: err.trim().split("\n").pop() || "the spacesheep CLI stopped" } }); waits.clear(); });
  const rpc = (method, params) => new Promise((ok) => { const id = ++n; waits.set(id, ok); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  // Spacesheep's MCP server keeps no session, so calls go straight out: an initialize first would cost a whole round
  // trip. A server that asks for one refuses the call before running it, so then it's made and the call sent again.
  let ready = null;
  const initialize = () => ready || (ready = rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "projects-skill", version: "1" } })
    .then((m) => { if (m.error) throw new Error(m.error.message); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n"); }));
  async function call(name, args) {
    const t = Date.now();
    try { return await callOnce(name, args); } finally { if (process.env.PROJECTS_TRACE) log(`  ${name} ${args.collection || ""} ${Date.now() - t} ms`); }
  }
  async function callOnce(name, args) {
    if (ready) await ready;
    let m = await rpc("tools/call", { name, arguments: args });
    if (m.error && /initiali[sz]|session/i.test(m.error.message || "")) { await initialize(); m = await rpc("tools/call", { name, arguments: args }); }
    if (m.error) throw new Error(`${name}: ${m.error.message}`);
    const r = m.result || {};
    const text = (r.content || []).map((c) => c.text || "").join("\n");
    if (r.isError) { const e = new Error(`${name}: ${text.slice(0, 400)}`); e.text = text; throw e; }
    if (r.structuredContent) return r.structuredContent;
    try { return JSON.parse(text); } catch { return { text }; }
  }
  return { call, close: () => p.stdin.end() };
}

// --- Shapes ---
const AL = "0123456789abcdefghijklmnopqrstuvwxyz";
function between(a, b) { // the board's own rank rule: text that sorts between two, never ending in 0
  a = a || ""; let out = "";
  for (let i = 0; ; i++) {
    let ca = i < a.length ? AL.indexOf(a[i]) : 0, cb = b != null && i < b.length ? AL.indexOf(b[i]) : 36;
    if (ca < 0) ca = 0; if (cb < 0) cb = 36;
    if (cb - ca > 1) return out + AL[(ca + cb) >> 1];
    out += AL[ca]; if (cb - ca === 1) b = null;
    if (i > 40) return out + "i";
  }
}
function keyFrom(name) { // initials, topped up from the last word: Crumb launch → CLA, Bakery → BAK
  const words = String(name).toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").split(/\s+/).filter((w) => /^[A-Z]/.test(w));
  if (!words.length) return "TASK";
  let k = words.map((w) => w[0]).join("").slice(0, 5);
  const last = words[words.length - 1].slice(1);
  for (let i = 0; k.length < 3 && i < last.length; i++) k += last[i];
  return k.padEnd(3, "X");
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fill = (file, vars) => fs.readFileSync(path.join(TEMPLATES, file), "utf8").replace(/\{\{([A-Z]+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
let sprintsIn = [];
function readTasks(file) {
  if (!file) return [];
  let j; try { j = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { die(`can't read ${file}: ${e.message}`); }
  const tasks = Array.isArray(j) ? j : j && j.tasks;
  if (!Array.isArray(tasks)) die(`${file} holds no list of tasks`);
  tasks.forEach((t, i) => {
    if (!t || typeof t !== "object" || !String(t.title || "").trim()) die(`task ${i + 1} in ${file} has no title`);
    if (t.state && !STATES.includes(t.state)) die(`task ${i + 1}: state "${t.state}" isn't one of ${STATES.join(", ")}`);
    if (t.priority && !PRIORITIES.includes(t.priority)) die(`task ${i + 1}: priority "${t.priority}" isn't one of ${PRIORITIES.join(", ")}`);
    if (t.estimate != null && !(Number(t.estimate) >= 0)) die(`task ${i + 1}: estimate "${t.estimate}" isn't a number`);
    if (t.source != null && typeof t.source !== "object") die(`task ${i + 1}: source is {ref, url, created_at, author}`);
  });
  sprintsIn = Array.isArray(j && j.sprints) ? j.sprints.filter((x) => x && String(x.name || "").trim()).map((x) => ({ name: String(x.name).trim().slice(0, 80), ...(/^\d{4}-\d{2}-\d{2}$/.test(x.start) ? { start: x.start } : {}), ...(/^\d{4}-\d{2}-\d{2}$/.test(x.end) ? { end: x.end } : {}) })) : [];
  return tasks;
}
function parseLabels(v) {
  return list(v).map((s, i) => { const m = /^(.*?)(?::\s*(#[0-9a-fA-F]{6}))?$/.exec(s); return { name: m[1].trim(), color: (m[2] || PALETTE[i % PALETTE.length]).toLowerCase() }; }).filter((l) => l.name);
}
// The tasks as records: their own keys kept, the rest numbered from `first`, skipping keys in `taken`; ranks in order
// per column, labels and links resolved. Answers the records, the next free number and the keys whose body was cut.
function taskRecords(tasks, key, first, labelIds, lastRank = {}, taken = new Set()) {
  const own = tasks.map((t, i) => {
    const k = t.key != null ? String(t.key).trim().toUpperCase() : t.number != null ? `${key}-${t.number}` : null;
    if (k == null) return null;
    const m = /^([A-Z][A-Z0-9]{2,4})-([1-9]\d{0,8})$/.exec(k);
    if (!m) die(`task ${i + 1}: key "${t.key ?? t.number}" isn't <KEY>-<number>`);
    if (m[1] !== key) die(`task ${i + 1}: key ${k} isn't this project's (${key}). Use --key ${m[1]} to keep those keys, or put the old one in "source": {"ref": "${k}"}`);
    return k;
  });
  const seen = new Set(taken);
  own.forEach((k, i) => { if (k && seen.has(k)) die(`task ${i + 1}: key ${k} is taken${taken.has(k) ? " in this project" : " twice in this list"}`); if (k) seen.add(k); });
  // New tasks count on from the highest key the list keeps, so an import's new work reads as newer.
  let n = Math.max(first, ...own.filter(Boolean).map((k) => Number(k.slice(key.length + 1)) + 1));
  const keys = own.map((k) => { if (k) return k; while (seen.has(`${key}-${n}`)) n++; seen.add(`${key}-${n}`); return `${key}-${n++}`; });
  const next = Math.max(first, ...[...seen].filter((k) => k.startsWith(key + "-")).map((k) => Number(k.slice(key.length + 1)) + 1));
  // Another task in this list by its title (what a writer remembers), or by its place (1 = the first); else a key.
  const byTitle = new Map(tasks.map((t, i) => [String(t.title).trim().toLowerCase(), i]));
  const keyAt = (ref) => {
    const r = String(ref).trim(), i = byTitle.get(r.toLowerCase());
    if (i !== undefined) return keys[i];
    if (/^\d+$/.test(r)) return tasks[Number(r) - 1] ? keys[Number(r) - 1] : null;
    return /^[A-Za-z][A-Za-z0-9]{2,4}-\d+$/.test(r) ? r.toUpperCase() : null;
  };
  const who = (v) => (Array.isArray(v) ? v.map((h) => String(h).trim().slice(0, 80)).filter(Boolean).slice(0, 10) : undefined);
  const cut = [];
  const records = tasks.map((t, i) => {
    const d = { ...t, key: keys[i], title: String(t.title).trim().slice(0, 200), state: t.state || "todo" };
    delete d.rank; delete d.number;
    d.rank = lastRank[d.state] = between(lastRank[d.state] || "", null);
    if (t.body != null && String(t.body).length > BODY_MAX) { d.body = String(t.body).slice(0, BODY_MAX); cut.push(keys[i]); }
    if (Array.isArray(t.labels)) d.labels = t.labels.map((l) => labelIds[String(l).toLowerCase()] || l).filter((l) => Object.values(labelIds).includes(l)).slice(0, 10);
    if (Array.isArray(t.blocked_by)) d.blocked_by = t.blocked_by.map(keyAt).filter(Boolean).slice(0, 20);
    if (t.parent != null) { const p = keyAt(t.parent); if (p) d.parent = p; else delete d.parent; }
    // People and agents: an @handle for someone on Spacesheep, else their name as written (an agent, someone without an account).
    if (t.assignees != null) d.assignees = who(t.assignees);
    if (t.reviewers != null) d.reviewers = who(t.reviewers);
    if (t.estimate != null) d.estimate = Number(t.estimate);
    if (t.sprint != null) d.sprint = String(t.sprint).trim().slice(0, 80);
    if (t.source) d.source = Object.fromEntries(["ref", "url", "created_at", "author"].filter((f) => t.source[f] != null).map((f) => [f, String(t.source[f]).slice(0, 300)]));
    return d;
  });
  return { records, next, cut };
}
// The sprints the settings record lists: those the file gives, then any a task names.
function sprintList(had, records) {
  const out = [...(had || [])];
  for (const x of [...sprintsIn, ...records.filter((d) => d.sprint).map((d) => ({ name: d.sprint }))]) {
    const at = out.findIndex((o) => o.name === x.name);
    if (at < 0) out.push(x); else if (x.start || x.end) out[at] = { ...out[at], ...x };
  }
  return out.slice(0, 50);
}
const archived = (d) => flags.archive === "done" && (d.state === "done" || d.state === "dropped");
const all = (xs) => Promise.all(xs);
// Record writes go 24 at a time. Spacesheep takes 120 record writes a minute from one person; one it refused for that
// was never written, so it is sent again after the wait it names. Any other failure is not retried: it may have landed.
let slots = 24, slowed = false;
const queue = [];
async function write(fn) {
  if (slots <= 0) await new Promise((ok) => queue.push(ok)); else slots--;
  try {
    for (let tries = 0; ; tries++) {
      try { return await fn(); }
      catch (e) {
        if (tries >= 6 || !/rate_limited|too many|429/i.test(e.message)) throw e;
        if (!slowed) { slowed = true; log("Spacesheep's limit of 120 record writes a minute: waiting, then going on"); }
        await new Promise((ok) => setTimeout(ok, 31000));
      }
    }
  } finally { const next = queue.shift(); if (next) next(); else slots++; }
}

// Every record of a collection, 200 a page.
async function listAll(ss, space, collection) {
  const out = [];
  for (let after = ""; ;) {
    const r = await ss.call("list_records", { space, collection, limit: 200, ...(after ? { after } : {}) });
    out.push(...(r.records || []));
    after = r.page && r.page.next;
    if (!after || out.length >= 4000) return out;
  }
}
const dbArg = (v) => {
  const where = String(v || "").replace(/^https?:\/\/[^/]+\//, "").replace(/\/+$/, "");
  if (!/^@?[a-z0-9-]+\/[a-z0-9-]+$/.test(where)) die(`${cmd} needs the database as @owner/slug or its link`);
  return where.startsWith("@") ? where : "@" + where;
};

// The address create_space gives a title when it's free (shared/slug.ts), so the boards can name the database
// before it exists.
function slugify(title) {
  return String(title).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "untitled";
}

async function newProject() {
  const name = rest[0] && rest[0].trim();
  if (!name) die('new needs the project\'s name: projects.js new "<name>"');
  const key = (flags.key || keyFrom(name)).toUpperCase();
  if (!/^[A-Z][A-Z0-9]{2,4}$/.test(key)) die(`--key ${key}: 3-5 capital letters or digits, starting with a letter`);
  const boards = list(flags.boards || "Board");
  const labels = parseLabels(flags.labels);
  const tasks = readTasks(flags.tasks);
  const share = { ...(flags.visibility ? { visibility: flags.visibility } : {}), ...(flags.people ? { people: list(flags.people) } : {}),
    ...(flags.team ? { team: flags.team, team_access: flags["team-access"] || "view" } : {}) };
  if (flags["team-access"] && !["view", "edit"].includes(flags["team-access"])) die("--team-access: view or edit");
  if (flags["team-access"] && !flags.team) die("--team-access needs --team");
  if (flags.archive && flags.archive !== "done") die("--archive: done (done and dropped tasks go to the archive)");
  const planAll = taskRecords(tasks, key, 1, {});
  if (flags.show && !["signed_in", "public"].includes(flags.show)) die("--show: signed_in or public");
  const shareBoard = flags.show ? { ...share, visibility: flags.show } : share;
  const ss = bridge();
  const slug = slugify(name);
  const boardTitle = (b) => (b === "Board" ? `${name} · Board` : `${name} · ${b}`);
  const boardFile = (src, b) => [{ path: "index.html", content: fill("board.html", { SOURCE: src, TITLE: esc(b === "Board" ? name : b) }) }];

  // Everything starts as soon as what it needs exists, so the build takes its longest chain, not the sum:
  //   the database ─┬─ labels ─ tasks
  //                 ├─ settings (with the boards) ─┐
  //   who you are ─ boards (naming the database at the address it asked for) ─┴─ boards allowed to write
  // A database that got another address (the name was taken) has its boards re-published to name it.
  const dbP = ss.call("create_space", { title: name, slug, emoji: "🗂️", description: `${name}: the project's tasks`, label: "Project database", ...share,
    files: [{ path: "index.html", content: fill("database.html", { NAME: esc(name), KEY: key }) }] }).then((r) => { log(`database ${r.space.name}`); return r.space; });
  // Your @handle, from your profile (its text says "Username: @you"); without it the boards wait for the database.
  const meP = ss.call("get_account", {}).then((r) => { const m = /Username:\s*@([a-z0-9-]+)/i.exec(r.text || ""); return m ? m[1].toLowerCase() : (r.username || null); }, () => null);
  const planned = meP.then((h) => (h ? `@${String(h).replace(/^@/, "")}/${slug}` : null));
  const boardsP = Promise.all([planned, planned.then((src) => (src ? null : dbP))]).then(([src, db]) => {
    const source = src || db.name;
    return all(boards.map((b) => ss.call("create_space", { title: boardTitle(b), emoji: "📋", description: `${b}: ${name}'s tasks, live`, label: "Board", ...shareBoard, files: boardFile(source, b) })
      .then((r) => r.space))).then((spaces) => ({ spaces, source }));
  }).then(async ({ spaces, source }) => {
    const db = await dbP;
    if (source !== db.name) { log(`${source} was taken: the boards now name ${db.name}`); await all(spaces.map((sp, i) => ss.call("create_version", { space_id: sp.id, label: "Board", files: boardFile(db.name, boards[i]) }))); }
    log(`${spaces.length} board(s)`);
    return spaces;
  });
  const labelsP = dbP.then((db) => all(labels.map((l) => write(() => ss.call("create_record", { space_id: db.id, collection: "labels", data: l })).then((r) => r.record))));
  // A task with no labels goes as soon as the database exists; one with labels once they do.
  const make = (db, d) => write(() => ss.call("create_record", { space_id: db.id, collection: archived(d) ? "archive" : "tasks", data: d }));
  const labelled = tasks.map((t) => Array.isArray(t.labels) && t.labels.length > 0);
  const plainP = dbP.then((db) => all(planAll.records.filter((d, i) => !labelled[i]).map((d) => make(db, d))));
  const labelledP = Promise.all([dbP, labelsP]).then(([db, labelRecs]) => {
    const labelIds = {}; labelRecs.forEach((r) => { labelIds[String(r.data.name).toLowerCase()] = r.id; });
    return all(taskRecords(tasks, key, 1, labelIds).records.filter((d, i) => labelled[i]).map((d) => make(db, d)));
  });
  const tasksP = Promise.all([plainP, labelledP]).then(([a, b]) => log(`${labels.length} label(s), ${a.length + b.length} task(s)`));
  const sprints = sprintList([], planAll.records);
  const restP = Promise.all([dbP, boardsP]).then(([db, spaces]) => all([
    write(() => ss.call("create_record", { space_id: db.id, collection: "settings", data: { key, name, next: planAll.next, home: db.url, boards: spaces.map((sp, i) => ({ name: boards[i], url: sp.url })), ...(sprints.length ? { sprints } : {}) } })),
    all(["tasks", "labels", "settings", "files"].map((c) => ss.call("update_collection", { space_id: db.id, collection: c, writers_ids: spaces.map((sp) => sp.id), ...(flags.show ? { readers_ids: spaces.map((sp) => sp.id) } : {}) }))),
  ]).then(() => log("settings, boards allowed to write")));
  const [db, spaces] = await Promise.all([dbP, boardsP, tasksP, restP]);
  ss.close();
  process.stdout.write(JSON.stringify({ project: name, key, database: { name: db.name, url: db.url }, boards: spaces.map((sp, i) => ({ name: boards[i], url: sp.url })), labels: labels.length, tasks: tasks.length,
    archived: planAll.records.filter(archived).length, ...(planAll.cut.length ? { bodies_cut_at_10000: planAll.cut } : {}), ms: ms() }, null, 2) + "\n");
}

async function addTasks() {
  const space = dbArg(rest[0]);
  const tasks = readTasks(flags.tasks);
  if (!tasks.length) die("add needs --tasks with at least one task");
  if (flags.archive && flags.archive !== "done") die("--archive: done");
  const ss = bridge();
  const [settingsList, labelList, taskList, archiveList] = await all(["settings", "labels", "tasks", "archive"].map((c) => listAll(ss, space, c).catch((e) => (c === "archive" ? [] : Promise.reject(e)))));
  let s = settingsList[0];
  if (!s) die(`${space} has no settings record: is it a Projects database?`);
  const key = String(s.data.key);
  const taken = new Set([...taskList, ...archiveList].map((r) => String(r.data.key || "")).filter(Boolean));
  const labelIds = {}; labelList.forEach((r) => { labelIds[String(r.data.name).toLowerCase()] = r.id; });
  const lastRank = {}; taskList.forEach((r) => { const st = r.data.state || "backlog", rk = String(r.data.rank || ""); if (rk > (lastRank[st] || "")) lastRank[st] = rk; });
  // Take the keys in one guarded claim: a conflict means someone else took some; read again and claim after them.
  let plan;
  for (let tries = 0; ; tries++) {
    plan = taskRecords(tasks, key, Math.max(1, Math.floor(Number(s.data.next)) || 1), labelIds, { ...lastRank }, taken);
    const sprints = sprintList(s.data.sprints, plan.records);
    try { await ss.call("update_record", { space, collection: "settings", record: s.id, revision: s.revision, data: { ...s.data, next: plan.next, ...(sprints.length ? { sprints } : {}) } }); break; }
    catch (e) { if (tries > 5 || !/conflict|409|revision/i.test(e.message)) throw e; s = await ss.call("get_record", { space, collection: "settings", record: s.id }).then((r) => r.record); }
  }
  const made = await all(plan.records.map((d) => write(() => ss.call("create_record", { space, collection: archived(d) ? "archive" : "tasks", data: d }))));
  ss.close();
  process.stdout.write(JSON.stringify({ added: made.map((m) => m.record && m.record.data.key), ...(plan.cut.length ? { bodies_cut_at_10000: plan.cut } : {}), ms: ms() }, null, 2) + "\n");
}

async function archiveTasks() {
  const space = dbArg(rest[0]);
  if (flags.before && !/^\d{4}-\d{2}-\d{2}$/.test(flags.before)) die("--before: YYYY-MM-DD");
  const ss = bridge();
  const due = (await listAll(ss, space, "tasks")).filter((r) => ["done", "dropped"].includes(r.data.state) && (!flags.before || String(r.updated_at || "") < flags.before));
  // Copied first, then taken off the boards: a run cut short leaves a task in both, never in neither.
  const moved = await all(due.map((r) => write(async () => {
    const src = r.data.source || {};
    await ss.call("create_record", { space, collection: "archive", data: { ...r.data, source: { ...src, created_at: src.created_at || r.created_at, ...(src.author || !r.author ? {} : { author: r.author.handle ? "@" + String(r.author.handle).replace(/^@/, "") : r.author.name || "" }) } } });
    await ss.call("delete_record", { space, collection: "tasks", record: r.id });
    return r.data.key;
  })));
  ss.close();
  process.stdout.write(JSON.stringify({ archived: moved.length, keys: moved, ms: ms() }, null, 2) + "\n");
}

async function checkProject() {
  const space = dbArg(rest[0]);
  const ss = bridge();
  const [settingsList, labelList, taskList, archiveList, cols] = await all([
    ...["settings", "labels", "tasks", "archive"].map((c) => listAll(ss, space, c).catch((e) => (c === "archive" ? [] : Promise.reject(e)))),
    ss.call("list_collections", { space }).catch(() => null)]);
  ss.close();
  const s = settingsList[0] && settingsList[0].data;
  const problems = [];
  if (!s) problems.push("no settings record: not a Projects database, or its settings were deleted");
  if (settingsList.length > 1) problems.push(`${settingsList.length} settings records: boards read only the first`);
  const keys = new Map(), labelIds = new Set(labelList.map((r) => r.id));
  for (const r of [...taskList, ...archiveList]) { const k = String(r.data.key || ""); if (k) keys.set(k, (keys.get(k) || 0) + 1); }
  const live = new Set(taskList.map((r) => String(r.data.key || "")));
  const say = (what, list) => { if (list.length) problems.push(`${what}: ${list.slice(0, 12).join(", ")}${list.length > 12 ? ` and ${list.length - 12} more` : ""}`); };
  say("keys used twice", [...keys].filter(([, n]) => n > 1).map(([k]) => k));
  say("tasks with no key", taskList.filter((r) => !r.data.key).map((r) => r.id));
  say("parent is no task", taskList.filter((r) => r.data.parent && !keys.has(r.data.parent)).map((r) => `${r.data.key} → ${r.data.parent}`));
  say("parent is archived (the board can't show the epic)", taskList.filter((r) => r.data.parent && keys.has(r.data.parent) && !live.has(r.data.parent)).map((r) => `${r.data.key} → ${r.data.parent}`));
  say("blocked by no task", taskList.flatMap((r) => (r.data.blocked_by || []).filter((k) => !keys.has(k)).map((k) => `${r.data.key} → ${k}`)));
  say("label no longer exists", taskList.flatMap((r) => (r.data.labels || []).filter((l) => !labelIds.has(l)).map((l) => `${r.data.key} → ${l}`)));
  if (s) {
    const high = Math.max(0, ...[...keys.keys()].filter((k) => k.startsWith(s.key + "-")).map((k) => Number(k.slice(String(s.key).length + 1))));
    if (!(Number(s.next) > high)) problems.push(`settings.next is ${s.next} but ${s.key}-${high} exists: the next new task would repeat a key`);
  }
  const boards = (s && s.boards || []).length, byId = Object.fromEntries(((cols && cols.collections) || []).map((c) => [c.id || c.name, c]));
  const writers = byId.tasks && Array.isArray(byId.tasks.writers) ? byId.tasks.writers.length : null;
  for (const c of ["tasks", "labels", "settings", "files"]) { const w = byId[c] && byId[c].writers; if (Array.isArray(w) && w.length < boards) problems.push(`${boards} boards but ${w.length} may write ${c}: add the others with update_collection`); }
  if (cols && !byId.files) problems.push("no files collection, so boards can't keep files: republish the database page from templates/database.html, then let every board write files");
  const places = new Map(); taskList.forEach((r) => { const p = `${r.data.state || "backlog"} ${r.data.rank || ""}`; places.set(p, [...(places.get(p) || []), r.data.key]); });
  say("tasks sharing one place in a column (drag one to fix)", [...places.values()].filter((k) => k.length > 1).map((k) => k.join(" = ")));
  const states = {}; taskList.forEach((r) => { const st = r.data.state || "backlog"; states[st] = (states[st] || 0) + 1; });
  if (taskList.length > 1800) problems.push(`${taskList.length} tasks: a collection holds 2,000. Run archive for finished ones`);
  process.stdout.write(JSON.stringify({ project: s && s.name, key: s && s.key, tasks: taskList.length, states, archived: archiveList.length, labels: labelList.length,
    boards, writers, sprints: (s && s.sprints || []).length, ok: !problems.length, problems,
    not_checked: "how the boards look: a screenshot can't sign a board in, so open one to see it" }, null, 2) + "\n");
  if (problems.length) process.exitCode = 1;
}

// The suggested workflows (workflows/*.json), saved for one project, each trigger Off. A file's graph names the
// project by placeholders: $SPACE (spaces/<the database's id>, and $SPACE/collections/<name>), $BOARD (its first
// board's link, else the database's) and $PROJECT (its name). Each is checked first: one that fails (a node this
// Spacesheep doesn't have yet) is left unsaved and listed with why, and the rest are saved.
const WORKFLOWS = path.join(__dirname, "..", "workflows");
async function saveWorkflows() {
  const space = dbArg(rest[0]);
  const only = list(flags.only);
  const ss = bridge();
  const [sp, settingsList] = await all([ss.call("get_space", { space }), listAll(ss, space, "settings")]);
  let rec = settingsList[0];
  const s = rec && rec.data;
  if (!s) die(`${space} has no settings record: is it a Projects database?`);
  // Workflows can't be read back through this door, so the ids saved before are kept in settings: a save without `on`
  // writes the trigger Off, and saving over one would switch Off what someone switched On and drop their edits.
  const had = new Set(Array.isArray(s.workflows) ? s.workflows : []);
  const id = (sp.space || sp).id, name = String(s.name || s.key), board = (s.boards && s.boards[0] && s.boards[0].url) || s.home || (sp.space || sp).url;
  const team = flags.team ? { team: flags.team } : {};
  const vars = { SPACE: `spaces/${id}`, BOARD: board, PROJECT: name };
  // Filled in the parsed JSON's strings, so a name with quotes or backslashes can't break the graph.
  const fillIn = (v) => (typeof v === "string" ? v.replace(/\$(SPACE|BOARD|PROJECT)\b/g, (m, k) => vars[k])
    : Array.isArray(v) ? v.map(fillIn) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillIn(x)])) : v);
  const files = fs.readdirSync(WORKFLOWS).filter((f) => f.endsWith(".json")).sort();
  const every = files.map((f) => JSON.parse(fs.readFileSync(path.join(WORKFLOWS, f), "utf8")));
  const unknown = only.filter((o) => !every.some((w) => w.id === o));
  if (unknown.length) die(`--only: no workflow ${unknown.join(", ")} (there are ${every.map((w) => w.id).join(", ")})`);
  const wfs = every.filter((w) => !only.length || only.includes(w.id));
  // Checked side by side; saved one at a time (Workflows turns away saves sent together), since a save keeps a
  // graph with errors in it: only a clean check is saved.
  // A file's `needs` names node inputs it can't do without ({"spacesheep.record.list": ["contains"]}): a check passes
  // a value the node doesn't take, and the node then ignores it, so a List without `contains` would list every task.
  const types = [...new Set(wfs.flatMap((w) => Object.keys(w.needs || {})))];
  const inputs = Object.fromEntries(await all(types.map(async (t) => {
    const r = await ss.call("list_node_types", { query: t, ...team }).catch(() => ({}));
    const found = (r.node_types || []).find((n) => n.type === t);
    return [t, new Set(found ? found.inputs.map((i) => i.name) : [])];
  })));
  const missing = (w) => Object.entries(w.needs || {}).flatMap(([t, names]) => names.filter((n) => !inputs[t].has(n)).map((n) => `${t} has no input ${n} here yet`));
  const checked = await all(wfs.map(async (w) => {
    const graph = fillIn(w.graph), wid = `${String(s.key).toLowerCase()}-${w.id}`;
    const out = { workflow: wid, name: `${name}: ${w.name}`, when: w.when, does: w.does, switch_on: w.switch_on };
    if (had.has(wid) && !flags.replace) return { ...out, saved: false, already_saved: true };
    if (missing(w).length) return { ...out, saved: false, why: missing(w) };
    try {
      const errors = ((await ss.call("check_workflow", { graph, ...team })).problems || []).filter((p) => p.severity === "error");
      return errors.length ? { ...out, saved: false, why: errors.map((p) => p.message).slice(0, 4) } : { ...out, graph };
    } catch (e) { return { ...out, saved: false, why: [e.message.slice(0, 300)] }; }
  }));
  const results = [];
  for (const { graph, ...out } of checked) {
    if (!graph) { results.push(out); continue; }
    for (let tries = 0; ; tries++) {
      try {
        await ss.call("save_workflow", { workflow: out.workflow, name: out.name, graph, ...team });
        results.push({ ...out, saved: true, ...(had.has(out.workflow) ? { replaced: true, now: "Off" } : {}) }); break;
      }
      catch (e) {
        if (tries < 3 && /unavailable|try again/i.test(e.message)) { await new Promise((ok) => setTimeout(ok, 2000 * (tries + 1))); continue; }
        results.push({ ...out, saved: false, why: [e.message.slice(0, 300)] }); break;
      }
    }
  }
  // Each board may read and switch its project's workflows (PROJ-186): a `switch` grant to every board, so the board's
  // Workflows view shows each one On or Off and its editors switch it there. The rest of the access list is kept.
  const boardUrls = (Array.isArray(s.boards) ? s.boards : []).map((b) => b && String(b.url || "")).filter(Boolean);
  const isBoard = (g) => g.space && boardUrls.some((u) => (g.space.id && u.includes(g.space.id)) || (g.space.name && u.includes(g.space.name)));
  const word = (a) => ({ 1: "read", 2: "switch", 3: "write" })[a] || String(a).toLowerCase().replace(/^workflow_access_/, "");
  for (const r of boardUrls.length ? results.filter((x) => x.saved || x.already_saved) : []) {
    try {
      const got = await ss.call("get_workflow", { workflow: r.workflow, ...team });
      const had = ((got.workflow || got).access || []).map((g) => { const k = ["person", "team", "space"].find((x) => g[x]); return k && { [k]: { id: g[k].id }, access: word(g.access), board: isBoard(g) && word(g.access) }; }).filter(Boolean);
      if (boardUrls.every((u) => had.some((g) => g.board === "switch" && (u.includes(g.space.id) || (g.space.name && u.includes(g.space.name)))))) { r.board_switch = true; continue; }
      const access = [...had.filter((g) => !g.board).map(({ board, ...g }) => g), ...boardUrls.map((u) => ({ space: { name: u }, access: "switch" }))];
      await ss.call("share_workflow", { workflow: r.workflow, access, ...team });
      r.board_switch = true;
    } catch (e) { r.board_switch = false; r.board_why = e.message.slice(0, 200); }
  }
  // Keep what was saved in settings, guarded by its revision: a board claiming a task number at once is read again.
  // `workflow_cards` is what the board's Workflows tab shows, one per saved workflow, merged by id: a card saved now
  // takes the file's words, one saved before gets a card only if it has none, and a card nobody here wrote stays.
  const fresh = results.filter((r) => r.saved && !had.has(r.workflow)).map((r) => r.workflow);
  const byKey = Object.fromEntries(every.map((w) => [`${String(s.key).toLowerCase()}-${w.id}`, w]));
  const cardOf = (wid) => { const w = byKey[wid]; return { id: wid, key: w.id, name: w.name, when: w.when, does: w.does, switch_on: w.switch_on }; };
  const savedNow = results.filter((r) => r.saved).map((r) => r.workflow), before = results.filter((r) => r.already_saved).map((r) => r.workflow);
  for (let tries = 0; ; tries++) {
    const ids = Array.isArray(rec.data.workflows) ? rec.data.workflows : [];
    const workflows = [...new Set([...ids, ...fresh])];
    const old = Array.isArray(rec.data.workflow_cards) ? rec.data.workflow_cards : [];
    const cards = old.map((c) => (c && savedNow.includes(c.id) ? cardOf(c.id) : c));
    for (const wid of [...savedNow, ...before]) if (!cards.some((c) => c && c.id === wid)) cards.push(cardOf(wid));
    if (workflows.length === ids.length && JSON.stringify(cards) === JSON.stringify(old)) break;
    try { await ss.call("update_record", { space, collection: "settings", record: rec.id, revision: rec.revision, data: { ...rec.data, workflows, workflow_cards: cards } }); break; }
    catch (e) { if (tries > 5 || !/conflict|409|revision/i.test(e.message)) throw e; rec = await ss.call("get_record", { space, collection: "settings", record: rec.id }).then((r) => r.record); }
  }
  ss.close();
  const ids = (f) => results.filter(f).map((r) => r.workflow);
  process.stdout.write(JSON.stringify({ project: name, saved: ids((r) => r.saved).length, off: true,
    already_saved: ids((r) => r.already_saved), replaced_now_off: ids((r) => r.replaced), workflows: results, ms: ms() }, null, 2) + "\n");
  if (results.some((r) => !r.saved && !r.already_saved)) process.exitCode = 1;
}

// An assignee's row in `sessions`: the session the suggested workflows message about that assignee's tasks. Each row
// is its author's to change, so one already written for this assignee is updated, else a new one is made.
async function writeSession() {
  const space = dbArg(rest[0]);
  const assignee = String(flags.assignee || "").trim(), session = String(flags.session || "").trim();
  if (!assignee || !/^[a-z0-9_-]+:\S+$/i.test(session)) die("session needs --assignee (as tasks write it: @ana) and --session <source>:<id> (claude-code:…)");
  const ss = bridge();
  const rows = await listAll(ss, space, "sessions");
  const row = rows.find((r) => r.data && r.data.assignee === assignee);
  const data = { ...(row ? row.data : {}), assignee, session, last_active: new Date().toISOString() };
  const r = row ? await ss.call("update_record", { space, collection: "sessions", record: row.id, revision: row.revision, data })
    : await ss.call("create_record", { space, collection: "sessions", data });
  ss.close();
  process.stdout.write(JSON.stringify({ assignee, session, record: (r.record || r).id || (row && row.id), updated: !!row, ms: ms() }, null, 2) + "\n");
}

const run = { new: newProject, add: addTasks, archive: archiveTasks, check: checkProject, workflows: saveWorkflows, session: writeSession }[cmd];
if (!run) die("commands: new, add, archive, check, workflows, session (see the top of this file)");
run().catch((e) => { process.stderr.write(`projects.js ${cmd}: ${e.message}\n`); process.exit(1); });

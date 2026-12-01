#!/usr/bin/env node
'use strict';
// The decision-log gate. The decision log (.agents/skills/show-me-your-work)
// is a ## Decisions table in each goal, plan and task file, written by the
// agent as it decides. Advice alone gets skipped on a busy turn, so this
// makes it mandatory. The runtime calls it at three moments:
//
//   UserPromptSubmit   a new request starts: forget the last one
//   PostToolUse        after an edit: note the code files changed, the log
//                      files created, and the decision rows added
//   Stop               the reply is about to end:
//     - code changed and no decision row was added       -> sent back
//     - a goal, plan or task file was created this reply
//       and its ## Decisions table is still empty         -> sent back
//     - rows marked "agent" were added                   -> shown to the
//       developer, so the choices made without them are never silent
//
// It cannot write the rows itself: only the agent knows what it decided and
// why. It makes sure the agent never skips them.
//
// Where a row may go:
//   .agents/goals/G<n>/goal.md, plan-<n>.md, tasks/T<n>.md   a goal is open
//   .agents/decisions.md                                     work with no goal
//
// An edit made through the shell (sed -i, a heredoc) is not seen: only the
// runtime's own edit tools and Codex patches are. It sends a reply back once,
// then lets it through with a warning, so it cannot loop. Node and the
// standard library only.

const fs = require('fs');
const os = require('os');
const path = require('path');

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch (e) { return ''; }
}

const has = (d, f) => { try { return fs.existsSync(path.join(d, f)); } catch (e) { return false; } };
const isLeo = (d) => has(d, '.agents') && has(d, 'AGENTS.md');

// Same rule as check-evidence.js: the project, even after a cd.
function projectRoot(cwd) {
  const env = process.env.CLAUDE_PROJECT_DIR;
  if (env && isLeo(env)) return path.resolve(env);
  let git = null;
  let d = path.resolve(cwd || process.cwd());
  for (;;) {
    if (isLeo(d)) return d;
    if (!git && has(d, '.git')) git = d;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return git || path.resolve(cwd || process.cwd());
}

function rel(p, root) {
  const r = path.relative(root, path.resolve(root, String(p || '')));
  return r.replace(/\\/g, '/');
}

// A decision-log file, relative to the root: goal.md, plan-<n>.md or
// tasks/T<n>.md under a goal, or .agents/decisions.md.
const LOG = /^\.agents\/(goals\/G\d+\/(goal\.md|plan-\d+\.md|tasks\/T\d+\.md)|decisions\.md)$/;
// Files that are the work's own paperwork, not code: never count as a change.
const PAPER = /^\.agents\/goals\//;

const ROW = /^\|\s*\d+\s*\|/;
const rowsIn = (text) => String(text || '').split(/\r?\n/).filter((l) => ROW.test(l));
const byAgent = (row) => {
  const cells = row.split('|').map((c) => c.trim()).filter(Boolean);
  const who = (cells[cells.length - 1] || '').toLowerCase();
  return /\bagent\b/.test(who) && !/developer/.test(who);
};

// The rows under ## Decisions in a file on disk.
function tableRows(file) {
  let s;
  try { s = fs.readFileSync(file, 'utf8'); } catch (e) { return null; }
  const i = s.search(/^## Decisions\s*$/m);
  if (i < 0) return [];
  const rest = s.slice(i).split(/\r?\n/).slice(1);
  const end = rest.findIndex((l) => /^## /.test(l));
  return rowsIn((end < 0 ? rest : rest.slice(0, end)).join('\n'));
}

// What one tool call wrote: [{file, added, created}].
function writes(tool, ti, tr) {
  ti = ti || {};
  const f = ti.file_path || ti.notebook_path;
  switch (tool) {
    case 'Edit': return [{ file: f, added: ti.new_string }];
    case 'MultiEdit': return [{ file: f, added: (ti.edits || []).map((e) => e.new_string).join('\n') }];
    case 'Write': return [{ file: f, added: ti.content, created: !(tr && tr.type === 'update') }];
    case 'NotebookEdit': return [{ file: f, added: ti.new_source }];
  }
  // Codex edits with a patch passed through its shell tool.
  const c = typeof ti.command === 'string' ? ti.command : (Array.isArray(ti.command) ? ti.command.join(' ') : '');
  if (/\*\*\* Begin Patch/.test(c)) {
    const out = [];
    let cur = null;
    for (const l of c.split('\n')) {
      const m = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(l);
      if (m) { cur = { file: m[2].trim(), added: '', created: m[1] === 'Add' }; out.push(cur); continue; }
      if (cur && l[0] === '+' && !/^\+\+\+/.test(l)) cur.added += l.slice(1) + '\n';
    }
    return out;
  }
  return [];
}

function stateFile(session) {
  return path.join(os.tmpdir(), 'leo-decisions-' + String(session || 'none').replace(/[^\w.-]/g, '_') + '.json');
}
const load = (s) => { try { return JSON.parse(fs.readFileSync(s, 'utf8')); } catch (e) { return { code: [], created: [], rows: 0, agent: [], blocks: 0 }; } };
const save = (s, t) => { try { fs.writeFileSync(s, JSON.stringify(t)); } catch (e) { /* best effort */ } };
const drop = (s) => { try { fs.unlinkSync(s); } catch (e) { /* gone */ } };

function openGoal(root) {
  let best = 0;
  try {
    for (const d of fs.readdirSync(path.join(root, '.agents', 'goals'))) {
      const m = /^G(\d+)$/.exec(d);
      if (m && +m[1] > best) best = +m[1];
    }
  } catch (e) { /* none */ }
  return best ? 'G' + best : null;
}

const TABLE = '| # | When | Decision | Why | Evidence | Result | Decided by |\n|---|------|----------|-----|----------|--------|------------|';

function main() {
  let input;
  try { input = JSON.parse(readStdin() || '{}'); } catch (e) { return 0; }
  const ev = input.hook_event_name || (input.tool_name ? 'PostToolUse' : '');
  const root = projectRoot(input.cwd);
  if (!has(root, '.agents')) return 0;
  const sf = stateFile(input.session_id);

  if (ev === 'UserPromptSubmit') { drop(sf); return 0; }

  if (ev === 'PostToolUse') {
    const t = load(sf);
    for (const w of writes(input.tool_name, input.tool_input, input.tool_response)) {
      if (!w.file) continue;
      const r = rel(w.file, root);
      if (r.startsWith('..')) continue;
      if (LOG.test(r)) {
        const rows = rowsIn(w.added).filter((l) => !/^\|\s*#\s*\|/.test(l));
        t.rows += rows.length;
        for (const row of rows) if (byAgent(row)) t.agent.push(r.replace(/^\.agents\/goals\//, '') + ' ' + row.trim());
        if (w.created && r !== '.agents/decisions.md' && !t.created.includes(r)) t.created.push(r);
      } else if (!PAPER.test(r) && !t.code.includes(r)) {
        t.code.push(r);
      }
    }
    save(sf, t);
    return 0;
  }

  if (ev !== 'Stop') return 0;
  const t = load(sf);
  const problems = [];
  const goal = openGoal(root);
  const where = goal
    ? 'the ## Decisions table of the task you worked on (.agents/goals/' + goal + '/tasks/T<n>.md), or its plan or goal.md'
    : '.agents/decisions.md (no goal is open: create the file with the table below if it is not there)';

  if (t.code.length && !t.rows) {
    const list = t.code.slice(0, 5).join(', ') + (t.code.length > 5 ? ', …' : '');
    problems.push('This reply changed ' + list + ' and wrote no decision row. Add one row per decision you made in ' + where + '.');
  }
  for (const f of t.created) {
    const rows = tableRows(path.join(root, f));
    if (rows && !rows.length) problems.push(f + ' was created with an empty ## Decisions table. Log the decisions that shaped it.');
  }

  const notice = t.agent.length
    ? 'Decided without you this reply (' + t.agent.length + '): ' + t.agent.slice(0, 6).map((r) => r.replace(/\s+/g, ' ')).join(' ‖ ') + (t.agent.length > 6 ? ' ‖ …' : '')
    : '';

  if (!problems.length) {
    drop(sf);
    if (notice) process.stdout.write(JSON.stringify({ systemMessage: notice }) + '\n');
    return 0;
  }
  // Its own count, not stop_hook_active: that flag is also set when the
  // evidence hook sent the reply back, and this check would then never run.
  if (t.blocks >= 1) {
    drop(sf);
    process.stdout.write(JSON.stringify({
      systemMessage: 'decision log: still missing. ' + problems.join(' ') + (notice ? ' | ' + notice : '')
    }) + '\n');
    return 0;
  }
  t.blocks = (t.blocks || 0) + 1;
  save(sf, t);
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: 'decision log: ' + problems.join(' ') + '\n' +
      'Columns:\n' + TABLE + '\n' +
      'One row per fork you took: an approach, a thing you rejected, a value you picked, a revert. ' +
      'Decided by: developer (with where they said it) or **agent** (they did not see it). Append only. ' +
      'Write the rows now. Do not repeat the reply: the developer has already read it. ' +
      '(.agents/skills/show-me-your-work/SKILL.md)'
  }) + '\n');
  return 0;
}

if (require.main === module) process.exitCode = main();
module.exports = { writes, tableRows, LOG };

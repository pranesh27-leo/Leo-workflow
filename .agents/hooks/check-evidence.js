#!/usr/bin/env node
'use strict';
// The evidence gate. Claude Code and Codex both run this when the agent is
// about to finish a reply (the Stop hook), and both send it the reply as
// last_assistant_message.
//
// AGENTS.md tells the agent to cite file:line for every claim about the code.
// That is advice, and advice is what fails on a busy turn. This checks the
// parts of it a program can check, and sends the reply back if one fails:
//
//   1. every cited path:line names a file that exists, at a line inside it
//   2. a quote right after a citation is really on those lines
//   3. a claim marked verified quotes its line
//
// It cannot check that a claim is TRUE. It checks that the evidence the
// claim points at is real, which is what a fabricated explanation lacks.
//
// It does NOT send a reply back for naming a file without a line. "Built with
// make_image.py" is not a claim about what the code does, and blocking it made
// the agent send a second reply that only added a citation nobody needed.
//
// Node and the standard library only: no shell, no subprocess per file. On
// Windows that is the difference between instant and minutes.

const fs = require('fs');
const os = require('os');
const path = require('path');

// After this many blocks in a row on one session, let the reply through.
// Codex sends stop_hook_active; Claude Code's payload may not, and a gate
// that can block forever is worse than no gate.
const MAX_BLOCKS = 2;

const EXT = 'js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|kt|kts|swift|c|h|cc|cpp|hpp|cs|php|' +
  'scala|sh|bash|zsh|ps1|lua|dart|ex|exs|erl|clj|vue|svelte|sql|json|jsonc|toml|yaml|yml|' +
  'ini|cfg|conf|xml|html|css|scss|md|mdx|txt|gradle|tf|proto|graphql|env|lock|overlay|dts|dtsi|ld|cmake|mk';
// A path, then :LINE or :START-END. Separators are / or \\ (Windows), and
// the path may be absolute (/x, C:\\x, ~/x). The look-behind keeps URLs (://)
// and emails out; the extension list keeps host:port out.
const PATH = '((?:[A-Za-z]:[\\\\/]|~[\\\\/]|[\\\\/])?(?:[\\w.-]+[\\\\/])*[\\w.-]+\\.(?:' + EXT + '))';
const EDGE = '(?<![\\w:@.\\\\/-])';
const CITE = new RegExp(EDGE + PATH + ':(\\d+)(?:-(\\d+))?\\b', 'g');
const CITE_ONE = new RegExp(EDGE + PATH + ':\\d+');

// Directories never worth searching for a cited file.
const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'target', '.next']);
const WALK_LIMIT = 400000;

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch (e) { return ''; }
}

function isFile(f) {
  try { return fs.statSync(f).isFile(); } catch (e) { return false; }
}

// The nearest directory above dir holding .git: the sub-repository the
// shell is in, which may be below the project.
const has = (d, f) => { try { return fs.existsSync(path.join(d, f)); } catch (e) { return false; } };

// The project this session works on. The shell's directory moves (cd into a
// sub-repository), so cwd alone is not enough. In order:
//   1. CLAUDE_PROJECT_DIR, which Claude Code sets for every hook
//   2. the nearest directory above cwd with AGENTS.md and .agents/ (where
//      leo is). Both, because other tools make a bare ~/.agents too
//   3. the nearest directory above cwd with .git in it
//   4. cwd
const isLeo = (d) => has(d, '.agents') && has(d, 'AGENTS.md');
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

function gitRoot(dir) {
  let d = dir;
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}

// The agent's scratch directory for this session, where Claude Code keeps
// the files the agent writes for itself: <tmp>/claude-<uid>/<project>/<session>/
// on macOS and Linux, <tmp>/claude/<project>/<session>/ elsewhere. <tmp> is
// /tmp, not os.tmpdir(): on macOS that is $TMPDIR under /var/folders, which
// Claude Code does not use. CLAUDE_CODE_TMPDIR moves it.
function scratch(session) {
  const out = [];
  if (!session) return out;
  const tmps = [process.env.CLAUDE_CODE_TMPDIR, '/tmp', os.tmpdir()].filter(Boolean);
  const names = ['claude', ...(process.getuid ? ['claude-' + process.getuid()] : [])];
  for (const t of new Set(tmps)) {
    for (const n of names) {
      const base = path.join(t, n);
      let projects;
      try { projects = fs.readdirSync(base); } catch (e) { continue; }
      for (const p of projects) {
        const d = path.join(base, p, String(session));
        if (fs.existsSync(d) && !out.includes(d)) out.push(d);
      }
    }
  }
  return out;
}

// Every file under the given directories, once, bounded. Only built when a
// cited path does not resolve directly: agents cite relative to a
// sub-project, or by file name alone, as often as from the root.
let index = null;
function walk(dirs) {
  if (index) return index;
  index = [];
  const stack = dirs.slice();
  const seen = new Set();
  while (stack.length && index.length < WALK_LIMIT) {
    const d = stack.pop();
    if (seen.has(d)) continue;
    seen.add(d);
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) stack.push(f); }
      else if (e.isFile()) index.push(f);
    }
  }
  return index;
}

// Every file the citation could mean. More than one is fine: two copies of
// a file are common (a fork beside the original), and the citation is good
// if it is good in any of them.
function resolve(raw, ctx) {
  let p = raw.replace(/\\/g, '/');
  if (p.startsWith('~/')) p = path.join(os.homedir(), p.slice(2));
  if (path.isAbsolute(p) || /^[A-Za-z]:\//.test(p)) return isFile(p) ? [p] : [];
  for (const base of ctx.bases) {
    const f = path.resolve(base, p);
    if (isFile(f)) return [f];
  }
  if (p.startsWith('../')) return [];
  const tail = path.sep + path.normalize(p);
  return walk(ctx.walkRoots).filter((f) => f.endsWith(tail));
}

function linesOf(file) {
  const s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (s === '') return [];
  const l = s.split('\n');
  if (s.endsWith('\n')) l.pop();
  return l;
}

// A quote right after a citation: `path:12` `the code`. Only a separator may
// sit between them, so "`a.js:2` calls `foo`" is a claim, not a quote.
const QUOTE = /^\s*(?:[—:,-]\s*)?`([^`\n]{3,})`/;
const squash = (t) => t.replace(/\s+/g, ' ').trim();

// The quote has to be on the cited lines, give or take two: line numbers
// drift by a line or two between reading a file and writing the reply.
function quoteFound(lines, a, b, q) {
  const lo = Math.max(0, a - 3), hi = Math.min(lines.length, (b || a) + 2);
  return squash(lines.slice(lo, hi).join(' ')).includes(squash(q));
}

// Code blocks are output and examples, not claims: skip them.
function prose(msg) {
  return msg.replace(/```[\s\S]*?```/g, '');
}

function check(msg, cwd, session) {
  const root = projectRoot(cwd);
  const git = gitRoot(cwd);
  const bases = [...new Set([cwd, git, root, git && path.dirname(git), path.dirname(root)].filter(Boolean))];
  const inside = (d, top) => d === top || d.startsWith(top.endsWith(path.sep) ? top : top + path.sep);
  // No project found and the shell is at ~ or / : searching that is
  // hundreds of thousands of files (10 s on an SSD) for one bad citation.
  const wide = (d) => d === os.homedir() || d === path.parse(d).root;
  const roots = [root, ...(git && !inside(git, root) ? [git] : [])].filter((d) => !wide(d));
  const ctx = { bases, walkRoots: [...roots, ...scratch(session)] };
  const text = prose(msg);
  const problems = [];

  for (const m of text.matchAll(CITE)) {
    const [ref, p, a, b] = m;
    const files = resolve(p, ctx);
    if (!files.length) {
      problems.push(ref + ': no such file, looked in ' + root.replace(/\\/g, '/') +
        '. If it is elsewhere, cite it by its full path');
      continue;
    }
    // The text after the citation. A citation written as code, `a.js:2`,
    // ends with the backtick that closes it: drop that, or it reads as the
    // start of a quote and the words up to the next backtick become one.
    let after = text.slice(m.index + ref.length);
    if (text[m.index - 1] === '`' && after[0] === '`') after = after.slice(1);
    const q = QUOTE.exec(after);
    const hi = Math.max(+a, b ? +b : 0);

    let n = 0, inRange = false, quoted = !q;
    for (const f of files) {
      let lines;
      try { lines = linesOf(f); } catch (e) { continue; }
      n = Math.max(n, lines.length);
      if (+a < 1 || hi > lines.length) continue;
      inRange = true;
      if (q && quoteFound(lines, +a, b ? +b : 0, q[1])) { quoted = true; break; }
    }
    if (!inRange) { problems.push(ref + ': ' + p + ' has only ' + n + ' lines'); continue; }
    if (!quoted) { problems.push(ref + ': the quoted `' + q[1] + '` is not on those lines'); continue; }

    // A real line is not yet a relevant line: `src/app.js:2` exists whatever
    // claim it is put beside. "verified" means the lines show it, so a
    // verified claim quotes them, and the check above then proves the quote
    // is really there. The claim is the text up to the next citation or the
    // end of the line, and for the first citation on a line, the text before
    // it too: "verified: retries 3 times `src/net.js:12`".
    const start = text.lastIndexOf('\n', m.index) + 1;
    const before = text.slice(start, m.index);
    const claim = after.split('\n')[0].split(CITE_ONE)[0] + (CITE_ONE.test(before) ? '' : ' ' + before);
    if (!q && /\bverified\b/i.test(claim)) {
      problems.push(ref + ': marked verified but quotes nothing. Put a short piece of the line right after the citation: ' +
        p + ':' + a + ' `<code on that line>` · verified. Or label it inferred or unknown, with the reason');
    }
  }
  return problems;
}

function counter(session) {
  return path.join(os.tmpdir(), 'leo-evidence-' + String(session).replace(/[^\w.-]/g, '_'));
}

function main() {
  let input;
  try { input = JSON.parse(readStdin() || '{}'); } catch (e) { return 0; }
  const msg = input.last_assistant_message;
  if (typeof msg !== 'string' || !msg) return 0;

  const cwd = input.cwd || process.cwd();
  const state = counter(input.session_id || 'none');
  const problems = check(msg, cwd, input.session_id);

  if (!problems.length) {
    try { fs.unlinkSync(state); } catch (e) { /* none */ }
    return 0;
  }
  let n = 0;
  try { n = +fs.readFileSync(state, 'utf8') || 0; } catch (e) { /* first */ }
  // stop_hook_active: Codex says this reply is already the retry. Same rule
  // as running out of tries: let it through, and say so.
  if (input.stop_hook_active || n >= MAX_BLOCKS) {
    // A reply that failed the check and was let go must not look the same
    // as one that passed.
    try { fs.unlinkSync(state); } catch (e) { /* none */ }
    process.stdout.write(JSON.stringify({
      systemMessage: 'evidence check gave up. These citations are still wrong: ' + problems.join(' | ')
    }) + '\n');
    return 0;
  }
  fs.writeFileSync(state, String(n + 1));

  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: 'evidence: a citation in this reply does not match the code.\n- ' +
      problems.join('\n- ') +
      '\nFix each one: open the file and cite the real line, or say plainly that it is unknown. ' +
      'Do not repeat the reply: the developer has already read it. ' +
      'Send only the fixed points, one short line each. ' +
      '(.agents/skills/evidence/SKILL.md)'
  }) + '\n');
  return 0;
}

process.exitCode = main();

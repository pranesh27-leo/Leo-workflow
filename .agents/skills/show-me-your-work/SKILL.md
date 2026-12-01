---
name: show-me-your-work
description: The decision log. Every goal, plan and task file keeps a ## Decisions table, one row per decision - what was chosen, why, the evidence, the result, and who decided. Decisions the agent made without the developer are marked so the developer reads them first. Use whenever a goal is open.
---

# Show me your work

The diff shows what changed. It does not show why, or which of those choices
the developer never saw. This log does. One row per decision, written when
the decision is made, in the file it belongs to.

**It is mandatory, and nobody asks for it.** Write the rows on your own, in
every mode, on every change. `.agents/hooks/check-decisions.js` checks at
the end of each reply:

- code changed and no row was added: the reply is sent back
- a goal, plan or task file was created with an empty `## Decisions`: sent back
- rows marked **agent**: shown to the developer, every reply, so no choice
  made without them is silent

The hook sees edits made with the edit tools and Codex patches. An edit
made through the shell (`sed -i`, a heredoc) is not seen, so it does not
excuse a missing row.

<!-- Adapted for leo from pstack's show-me-your-work (cursor/plugins, MIT,
     Lauren Tan). Upstream keeps one TSV file per run; leo keeps a table in
     each goal, plan and task file, adds the "Decided by" column, and drops the
     transcript audit and the cross-model review, which need Cursor. -->

## Where each decision goes

| file | its decisions |
|---|---|
| `.agents/goals/G<n>/goal.md` | scope: what is in and out, what Done when means, what the grill settled |
| `.agents/goals/G<n>/plan-<n>.md` | how the work is split: the tasks, their order, a plan you rejected, a task moved to later |
| `.agents/goals/G<n>/tasks/T<n>.md` | how the task is built: the approach, what you rejected, a value you picked, a fix you reverted |
| `.agents/decisions.md` | work done with no goal (the developer said no to "Create a goal for this?"). Copy `.agents/templates/decisions.md` |

A decision that changes more than one level goes in the highest one, and the
lower file points to it: `see goal.md #3`.

## The table

Every goal, plan and task template ends with this table. Fill it in, row by
row:

| # | When | Decision | Why | Evidence | Result | Decided by |
|---|------|----------|-----|----------|--------|------------|
| 1 | 2026-12-01 10:02 | Retry 3 times, then stop | The API rate-limits after 5 calls a minute | `src/net.js:12` | tests pass | developer — grill Q2 |
| 2 | 2026-12-01 10:20 | Wait 100, 200, 400 ms between tries | Nothing in the repo or the grill gave a number | - | open | **agent** |
| 3 | 2026-12-01 11:05 | Supersedes #2: wait 250 ms flat | The vendor docs say 250 ms (`docs/api.md:40`) | `docs/api.md:40` | tests pass | developer — "use their number" |

- **When**: date and time, local.
- **Decision**: what was chosen, one line, plain words.
- **Why**: the reason, plain words. A principle that drove it is said
  plainly, not as a tag.
- **Evidence**: a pointer, not prose: `path:LINE`, a test name, a command,
  a commit. `-` when there is none, and then say so in Why.
- **Result**: what came of it: `tests pass`, `reverted`, `open`,
  `moved to later`. Fill it in when you know it. `open` until then.
- **Decided by**: `developer` when they chose it, with where (`grill Q2`, or
  their words in quotes). **`agent`** when you chose it and they did not
  see it before it was built. Bold it.

## The agent rows

An `agent` row is a decision the developer has not seen. They are the rows
the developer reads first, because nobody but you looked at them.

- Write it at the moment you decide, before the code, not after.
- A choice that changes behavior the developer would notice (a value, a
  dependency, a new file, a skipped case) is not yours to make. Ask, and
  log their answer as a `developer` row.
- When the developer later says yes to an `agent` row, add a new row that
  supersedes it, `Decided by: developer`. Do not edit the old row.

## What to log, and what not

Log a fork: two ways were open and you took one. Log a value you picked, a
thing you rejected, a pivot, a revert, a task moved to later, a gap you had
to fill. Every `▶ Working on` line (`AGENTS.md`) is at least one row: its
`Approach` is the decision and its `Rejected` is the why.

Skip what had only one way to go. "Imported the module the code already
uses" is not a decision.

## Rules

- **Append only.** A wrong call gets a new row that supersedes it, by number.
  Never edit or delete a row.
- **Plain words.** Write each row the way you would tell a teammate what you
  did (`.agents/skills/unslop/SKILL.md`).
- **The log tells the truth.** Before the review, read the rows against the
  diff. A choice in the diff with no row is a gap: add the row now, marked
  `agent`. A row whose evidence does not show what it claims gets a row that
  corrects it.

## At the review

Every `agent` row across the goal, plan and task files goes at the top of
the review, under `## Read this first`, with its file and number. The
developer says yes or no to each before the green signal.

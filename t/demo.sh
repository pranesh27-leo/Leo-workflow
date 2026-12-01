#!/usr/bin/env bash
# The demo. Each scene is one of the problems an agent causes, sent through
# the real hook with the JSON payload Claude Code and Codex really send. No
# model is involved: the agent's lines below are written out, so the demo is
# the same every run and shows the harness, not luck.
#
#   bash t/demo.sh
#
# Scenes 2, 3 and 4 show what the loop asks the agent to write. No hook checks
# those, and the scene says so.

set -u
HOME_DIR=$(cd -P "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d "${TMPDIR:-/tmp}/leo-demo.XXXXXX")
TMP=$(cd "$TMP" && pwd -P)
trap 'rm -rf "$TMP"' EXIT
P="$TMP/shop-api"; mkdir -p "$P" && cd "$P"

# A small project to work in.
git init -q 2>/dev/null || mkdir -p .git
node "$HOME_DIR/bin/leo.js" init >/dev/null 2>&1
mkdir -p src
printf '{\n  "name": "shop-api",\n  "dependencies": { "express": "^4.19.0" }\n}\n' > package.json
cat > src/client.js <<'EOF'
const MAX_RETRIES = 3;

async function get(url) {
  for (let i = 0; i < MAX_RETRIES; i++) {
    const res = await fetch(url);
    if (res.ok) return res.json();
  }
  throw new Error('gave up after ' + MAX_RETRIES + ' tries: ' + url);
}

module.exports = { get };
EOF
H="$P/.agents/hooks"

# ------------------------------------------------------------- helpers
bold=$(printf '\033[1m'); red=$(printf '\033[31m'); grn=$(printf '\033[32m'); dim=$(printf '\033[2m'); off=$(printf '\033[0m')
[ -t 1 ] || { bold=; red=; grn=; dim=; off=; }

scene() { printf '\n%s━━ %s%s\n%s%s%s\n' "$bold" "$1" "$off" "$dim" "$2" "$off"; }
show()  { printf '%s\n' "$1" | fold -s -w 68 | sed "s/^/$2/"; }
reason() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{if(!s.trim())return;const j=JSON.parse(s);process.stdout.write((j.hookSpecificOutput&&j.hookSpecificOutput.permissionDecisionReason)||j.reason||"")})'; }

says() {  # the agent's reply -> the evidence hook's verdict
  printf '\n  %sagent says%s  %s\n' "$bold" "$off" "$1"
  out=$(node -e 'process.stdout.write(JSON.stringify({hook_event_name:"Stop",cwd:process.argv[1],session_id:"ev"+Math.random(),last_assistant_message:process.argv[2]}))' "$P" "$1" | node "$H/check-evidence.js" | reason)
  if [ -n "$out" ]; then
    printf '  %s✗ sent back%s\n' "$red" "$off"
    show "$(printf '%s' "$out" | sed -n '2,/^Open the files/p' | grep '^- ' | sed 's/^- //')" '              '
  else
    printf '  %s✓ passes%s\n' "$grn" "$off"
  fi
}

printf '%sleo %s, the demo%s\n' "$bold" "$(cat "$HOME_DIR/VERSION")" "$off"
printf '%sA project with src/client.js and express. Every verdict below\ncomes from the hook in .agents/hooks/, fed the payload the runtime sends.%s\n' "$dim" "$off"

# =====================================================================
scene '1. Hallucination: it explains code that is not there' \
  'check-evidence.js, at the end of every reply'
says 'Retries back off exponentially, in `src/retry.js:14`.'
says 'Retries stop after 5 tries: `src/client.js:1` `const MAX_RETRIES = 5;` (verified)'
says 'Retries stop after 3 tries at `src/client.js:1` (verified).'
says 'Retries stop after 3 tries: `src/client.js:1` `const MAX_RETRIES = 3;` (verified). There is no backoff: unknown whether the caller adds one.'

# =====================================================================
scene '2. Which choices did it make without asking?' \
  'the Decisions table in each goal, plan and task. check-decisions.js sends back a change with no row'
cat <<'EOF'

  .agents/goals/G1/tasks/T2.md, written as each decision was made:

  | # | Decision                  | Why                          | Evidence           | Decided by          |
  | 1 | stop retrying on a 4xx    | a 4xx will not heal          | src/client.js:7    | developer — grill Q1 |
  | 2 | wait 100, 200, 400 ms     | nothing gave a number        | -                  | agent               |
  | 3 | add src/sleep.js          | no sleep helper in the repo  | -                  | agent               |

  The two agent rows are the ones nobody looked at. The review puts
  them first, the hook shows them at the end of the reply, and the
  developer says yes or no to each.
EOF

# =====================================================================
scene '3. Why did it write it this way?' \
  'AGENTS.md and the manifest. Advice the agent follows: no hook checks this one'
cat <<'EOF'

  Before any code, under the start line:
    ▶ Working on: T2 — back off between retries
      Approach: sleep 2^i × 100 ms between tries, give up on 4xx
      Rejected: a retry library: one new dependency for 3 lines
      Copying:  nothing: this shape is mine

  After the build, one row per hunk, with where its shape came from:
    | Hunk             | Why                  | Source   |
    | src/client.js:7  | a 4xx will not heal  | grill    |
    | src/client.js:8  | wait 100, 200, 400ms | default  |
    | src/sleep.js:1   | a sleep helper       | default  |

  "default" is the honest answer to "why this way?": nobody asked for it
  and no code here showed it. The 100 ms is a guess, and nobody asked for
  a new file. Those are the two rows you read.
EOF

# =====================================================================
scene '4. Do you understand it, before you say yes?' \
  'review.md, before the green signal. Advice: the developer can answer skip'
cat <<'EOF'

  Read this first:  src/client.js:8, then src/sleep.js:1
  Your understanding:
    Q1  A 404: how many requests does get() send?
        you:  1        code: 1, the 4xx break (src/client.js:7)        ✓
    Q2  A 503 three times: how long does get() wait in total?
        you:  300 ms   code: 700 ms. It also waits after the last try
                       (src/client.js:8, inside the loop)              ✗
        → a wrong answer finds the bug nobody reviewed: 400 ms wasted.
          It goes in Findings before "Is this the result you wanted?"
EOF

printf '\n%sWhat is enforced, and what is advice:%s\n' "$bold" "$off"
cat <<'EOF'
  enforced by the runtime   1 evidence · 2 the decision log
  advice the agent follows  3 decision lines + Source
                            4 the questions
                            no commit, no install, no secrets: standing
                            orders you can lift for one request
EOF

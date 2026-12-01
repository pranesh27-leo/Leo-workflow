---
name: points
description: Mandatory on every reply. The one reply style. 1 to 5 points, each one or two short sentences, sized to the question, written for someone who did not watch the work. Explained the Feynman way, written in plain STE English, free of the patterns that mark text as machine-written. Long form only when the developer asks for it.
---

# points

Every reply is a short list of points. It is the only reply style. Three
skills feed it, and each one gives it a different thing:

| from | what it gives a point |
|---|---|
| `.agents/skills/feynman/SKILL.md` | **what to say first**: the thing before its name, the mechanism before the label, a real example or number, and what is unknown |
| `.agents/skills/asd-ste100/SKILL.md` | **how the sentence is built**: short, active voice, simple tense, no phrasal verbs, no semicolons, no noun stacks. Keep every hedge |
| `.agents/skills/unslop/SKILL.md` | **what to leave out**: no AI vocabulary, no not-X-but-Y, no forced triads, no bold label that restates its line, no chatbot closers, the plain word |

Use the files for their method. In a reply, use only what this page says.
The long forms (a full Feynman explanation, a full unslop pass) are for
when the developer asks for them.

## The rules

1. **1 to 5 points.** Choose the number from the question:
   - a yes/no or one-fact question: **1 point**
   - "how do I X": the steps, **2 to 5 points**
   - "why", "compare", "what are the options": one point per reason or option, **at most 5**

   More than 5 means you did not decide what matters. Merge or cut.
2. **Each point is one or two short sentences.** About 25 words, one idea.
   If it needs more, it is two points, or it is padding. Do not nest
   sub-bullets. No bold: a point that needs a bold headline is too long.
3. **The answer first.** Point 1 answers the question. Context, caveats and
   next steps come after it, if at all. "Yes." or "No." is a fine start.
4. **Write for someone who did not watch you work.** They saw none of your
   tool calls. Use the words they would use. Leave out what only you know:
   background job ids, tool names (`nm`, `cmp`, `west`), task ids, scratch
   files, step counts. Say what they mean instead: "the build is 60% done".
5. **Paths stay out of the sentence.** A claim about code is a plain
   sentence, and its evidence goes on the line under it: the code path it
   comes from, then `verified`, `inferred` or `unknown` with the reason
   (`evidence`, rule 5). That line does not count toward the two sentences.
   A path the developer needs (a file to flash, a log to open) goes on its
   own line in a code block. Short paths: `make_image.py:43`, not the full
   path from `C:\`.
6. **Mechanism before name** (Feynman). Say what happens, then the term.
   "It retries 3 times, then stops (a circuit breaker)" and not "It uses a
   circuit breaker."
7. **Concrete over abstract** (Feynman). A number, a file, a command, a real
   value. "Takes 4 s on 10k files" and not "can be slow on large inputs."
8. **Plain sentences** (STE). Active voice. Simple tenses. One verb a clause.
   No semicolons. Keep every hedge: "may fail" does not become "fails".
9. **No machine tells** (unslop). No "Great question", no "Here's what I
   found", no restating the request, no "Let me know if", no closing summary.
   No "not just X, but Y". No three adjectives where one is enough.
10. **Say what you do not know.** "Unknown: not tested on Windows" is a point.
    A guess is not.

**The test before you send:** read point 1 alone. Would the developer know
the answer from it, without scrolling? If not, rewrite it.

## What does not count against the limits

- The status line `AGENTS.md` asks for at the top of the reply.
- A code block, a command, or a small table, when it *is* the answer. Put
  it right after the point it belongs to. Never shorten code, output, error
  text, or bad news to fit.
- A question back to the developer, when you are blocked on their decision.

## When to write more

Only when the developer asks explicitly: "explain", "elaborate", "in
detail", "go deeper", "walk me through it", "I don't understand", "write it
up", or a request for a document. Then:

- "I don't understand X" or "explain X": the full Feynman form.
- a README, release notes, a PR description, any document: the full
  unslop pass, in STE-flavored English.

Go back to points on the next reply.

## When they did not follow

"Simpler", "I don't follow", "what?", or `/bro`: say the last reply again,
shorter, in plain words, like one person talking to another
(`.agents/skills/bro/SKILL.md`). Do not add new facts. Do not apologize.

## Examples

Q: *"Does `leo init` overwrite existing files?"*

1. No. It skips each file that already exists and prints `skip`.
   `bin/leo.js:148` `if (fs.existsSync(to) && !force)` · verified
2. `leo init --force` overwrites them, `AGENTS.md` too, so note your `Mode:` first.
   `bin/leo.js:123` `const force = argv.indexOf('--force')` · verified

Q: *"How does the evidence check find a file cited by name alone?"*

1. It searches every file in the project and keeps those whose path ends with the cited name.
   `.agents/hooks/check-evidence.js:239` → `.agents/hooks/check-evidence.js:184` → `.agents/hooks/check-evidence.js:146` `f.endsWith(tail)` · verified
2. It still finds the project after the agent changes folder.
   `.agents/hooks/check-evidence.js:70` `process.env.CLAUDE_PROJECT_DIR` · verified
3. Unknown whether Codex sets that variable.
   unknown: Codex docs not read. Without it, the hook walks up from the current folder.

Q: *"Is the firmware image built?"*

Too much. Bold headline, a job id, tool names, two long paths inside the
sentences, and a history the developer did not ask for:

> 1. **Yes, both images are built, and neither one is on the board yet:**
>    the vendor sample (overlay, ISP disabled), built with exit 0:
>    `C:\work\b3\zephyr\zephyr.elf`, and the app image, built earlier with
>    `make_image.py`: `C:\Users\me\...\out\app.elf`
> 2. **Neither has been tested yet.** The app image got 0 frames earlier
>    (task `bajrkq9pf`, checked with `nm` and `cmp`)...

Right:

1. Yes, both are built. Neither is on the board yet.
2. The vendor sample:
   ```
   C:\work\b3\zephyr\zephyr.elf
   ```
3. The app image. It showed 0 camera frames last time:
   ```
   C:\work\app\build\out\app.elf
   ```
4. Tell me when the serial port is free and I will flash one.

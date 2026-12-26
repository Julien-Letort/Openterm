# Coordinator

A scheduled Claude Code task that takes approved issues one at a time, from the change to its review, merge and
deployment. Each run is a new session that does **one step**: write, fix or review. So the run that reviews a change is
never the one that wrote it. Merging to `main` deploys to production.

| File | Role |
|---|---|
| `coordinator.py` | The rules: what the next step is, what may be merged. It also merges, labels and reports. Tested in CI |
| `RUN.md` | What each run does |
| `AUTHOR.md`, `REVIEWER.md` | How to write or fix a change, and how to review it |

Changes to this folder are always merged by a person. They apply from the next run.

## Everyday use

| To | Do this |
|---|---|
| Approve an issue | Add `ready`. Bugs go first, then the oldest |
| Stop one issue or pull request | Add `hold` to it, and remove it to continue |
| **Pause everything** | Add `hold` to the "Coordinator status" issue. No merge happens and nothing starts. A run already under way finishes its step |
| Answer a question | Comment on the issue concerned, not on the pull request. Any comment from a maintainer there counts as the answer |
| Give up on an issue | Close it, and its pull request |
| See where things are | Read the "Coordinator status" issue, or run `python3 coordinator/coordinator.py status` |

An issue with a "To decide" section waits: answer it, and rename the section "Decisions". An issue that says
"depends on #10" waits until #10 is closed. Issues written by people outside the project are never picked up: rewrite
them as your own, because their author could change the text after your approval.

## What it merges

Only its own pull requests (branch `claude/issue-N`, never a fork), and only when all of this is true:

- the issue is open, `ready`, and nothing is on `hold`
- `tests`, `interface` and `conteneur` pass, and no other check failed
- a separate run reviewed the latest commit and has no open findings, and no maintainer requested changes
- the branch is up to date with `main`, and `main` is protected
- the previous deployment succeeded

A person merges anything that touches workflows, `deploy/`, `coordinator/`, the `Dockerfile`, Claude settings, secrets,
sign-in or legal text.

A run that dies is retried once after 3 hours. After that, or after 3 reviews with findings, it asks on the issue. If
a deployment fails, it stops and asks. It never rolls back by itself: see "Roll back production" in the main README.

**Limit.** The runs that write, review and merge all act under the GitHub name of the person who runs them.
GitHub cannot tell them apart, so it is their instructions that keep the reviewer independent.

## Start

1. **Repository owner:** protect `main` in Settings → Rules → Rulesets. Require a pull request with **0** approvals
   and the status checks `tests`, `interface` and `conteneur`, with branches up to date before merging. Until then the
   coordinator refuses to merge.
2. Try the roll back described in the main README once.
3. Create the labels `ready`, `in-progress`, `hold` and `coordinator`.
4. **One** maintainer creates a scheduled task in Claude Code, and adds this repository to it on the task's page. Each
   run is a new session. An issue takes at least three runs, so the schedule sets the pace. Create it **without connectors**: the coordinator reads public text and must not reach personal accounts.
   Turn off paid extra usage in the Claude account's settings. Prompt:

   > Read coordinator/RUN.md on the main branch and follow it.

5. Approve one small bug, and follow it to production before approving more.

## Stop, or hand over

Disable the scheduled task. Work in progress stays on GitHub, so the other maintainer can create the same task on
their account and it continues from there. Never have two tasks active at once: both would pick up the same issue.

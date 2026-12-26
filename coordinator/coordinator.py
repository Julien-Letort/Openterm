"""The coordinator's rules: which issue comes next, and whether a pull request may be merged.

These rules are code, not instructions to Claude, so that no text on GitHub can talk its way past them.
Anything unexpected (an API error, an unreadable list) stops the command: nothing is merged by default.

    python3 coordinator/coordinator.py status       what is in progress, and what waits
    python3 coordinator/coordinator.py gate 42      why pull request 42 may not be merged yet
    python3 coordinator/coordinator.py merge 42     the same checks, then the merge
"""

import json
import re
import subprocess
import sys

REPO = "Julien-Letort/Openterm"
OWNER = REPO.split("/")[0]

READY, IN_PROGRESS, HOLD, STATUS = "ready", "in-progress", "hold", "coordinator"

# Anyone can write on a public repository: only these people's text counts.
TRUSTED = {"OWNER", "MEMBER", "COLLABORATOR"}

CHECKS = {"tests", "interface", "conteneur"}
CHECKS_REQUIRED_ON_MAIN = {"tests", "conteneur"}

# Always merged by a person. The Dockerfile is included because it starts the password-protected server.
PERSON_PATHS = re.compile(
    r"^(\.github|\.claude|deploy|coordinator)/"
    r"|^(Dockerfile|\.dockerignore|backend/serve\.py)$"
    r"|(^|/)(CLAUDE\.md|\.mcp\.json|LICENSE[^/]*|\.env[^/]*)$"
    r"|auth|login|log-in|signin|sign-in|password|secret|credential"
    r"|terms|privacy|legal|conditions|confidentialit|mentions",
    re.IGNORECASE)

# Same list as "paths" in .github/workflows/deploy.yml (a test compares them).
DEPLOYED_PATHS = ("backend/", "frontend/", "Dockerfile", ".dockerignore", ".github/workflows/deploy.yml")

REVIEW = re.compile(r"<!-- coordinator-review commit=([0-9a-f]{40}) verdict=(pass|changes|person) -->")
BRANCH = re.compile(r"claude/issue-(\d+)")
TO_DECIDE = re.compile(r"^#+\s*to decide\b", re.IGNORECASE | re.MULTILINE)
DEPENDS_ON = re.compile(r"\b(?:depends on|blocked by)\s+((?:#\d+(?:\s*(?:,|and)\s*)?)+)", re.IGNORECASE)


def api(path, method="GET", **fields):
    command = ["gh", "api", "-X", method, f"repos/{REPO}/{path}"]
    for name, value in fields.items():
        command += ["-f", f"{name}={value}"]
    done = subprocess.run(command, capture_output=True, text=True)
    if done.returncode:
        sys.exit(f"GitHub refused {method} {path}: {done.stderr.strip() or done.stdout.strip()}")
    return json.loads(done.stdout) if done.stdout.strip() else None


def pages(path, key=None):
    items, page = [], 1
    while True:
        answer = api(f"{path}{'&' if '?' in path else '?'}per_page=100&page={page}")
        batch = answer[key] if key else answer
        items += batch
        if len(batch) < 100:
            return items
        page += 1


def labels(item):
    return {label["name"] for label in item["labels"]}


def trusted(item):
    return item["author_association"] in TRUSTED


def issues_with(label):
    return [i for i in pages(f"issues?state=open&labels={label}") if "pull_request" not in i]


# --- Choosing an issue ---

def paused():
    return any(HOLD in labels(i) for i in issues_with(STATUS) if trusted(i))


def why_not_start(issue):
    reasons = []
    if not trusted(issue):
        reasons.append("written by someone outside the project: a maintainer should rewrite it as their own issue")
    if HOLD in labels(issue):
        reasons.append("on hold")
    body = issue["body"] or ""
    if TO_DECIDE.search(body):
        reasons.append('has a "To decide" section: a maintainer should answer it and rename it "Decisions"')
    for mention in DEPENDS_ON.findall(body):
        for number in re.findall(r"\d+", mention):
            if api(f"issues/{number}")["state"] == "open":
                reasons.append(f"depends on #{number}, still open")
    return reasons


def queue():
    """Approved issues, bugs first and then the oldest, each with what prevents starting it."""
    waiting = [i for i in issues_with(READY) if IN_PROGRESS not in labels(i)]
    waiting.sort(key=lambda i: ("bug" not in labels(i), i["number"]))
    return [(i, why_not_start(i)) for i in waiting]


# --- Merging ---

def deployment_problem():
    """What is wrong with the last deployment of main, or None when production is up to date."""
    head = api("commits/main")
    files = head.get("files") or []
    names = [f["filename"] for f in files] + [f.get("previous_filename", "") for f in files]
    deployed = len(files) >= 300 or any(n.startswith(DEPLOYED_PATHS) for n in names)
    runs = api("actions/workflows/deploy.yml/runs?branch=main&per_page=1")["workflow_runs"]
    if deployed and (not runs or runs[0]["head_sha"] != head["sha"]):
        return "the deployment of the last commit on main has not started"
    if runs and runs[0]["status"] != "completed":
        return "a deployment is still running"
    if runs and runs[0]["conclusion"] != "success":
        return f"the last deployment did not succeed ({runs[0]['conclusion']}): {runs[0]['html_url']}"
    return None


def protection_problem():
    branch = api("branches/main")
    required = set(branch["protection"].get("required_status_checks", {}).get("contexts", []))
    for rule in api("rules/branches/main"):
        if rule["type"] == "required_status_checks":
            required |= {c["context"] for c in rule["parameters"]["required_status_checks"]}
    missing = CHECKS_REQUIRED_ON_MAIN - required
    if missing:
        return f"main is not protected: the repository owner must require {', '.join(sorted(missing))}"
    return None


def check_problems(sha):
    latest = {}
    for run in pages(f"commits/{sha}/check-runs", "check_runs"):
        if run["app"]["slug"] == "github-actions" and run["id"] > latest.get(run["name"], {"id": 0})["id"]:
            latest[run["name"]] = run
    problems = []
    for name in sorted(CHECKS | set(latest)):
        run = latest.get(name)
        if run is None:
            problems.append(f"check {name} has not run")
        elif run["status"] != "completed":
            problems.append(f"check {name} is still running")
        elif run["conclusion"] != "success" and (name in CHECKS or run["conclusion"] not in ("skipped", "neutral")):
            problems.append(f"check {name}: {run['conclusion']}")
    return problems


def verdicts(number):
    """Every review verdict on the pull request, oldest first, as (commit, verdict)."""
    return [found for comment in pages(f"issues/{number}/comments") if trusted(comment)
            for found in REVIEW.findall(comment["body"] or "")]


def review_problems(number, sha):
    problems = []
    for_this_commit = [verdict for commit, verdict in verdicts(number) if commit == sha]
    if not for_this_commit:
        problems.append("the latest commit has not been reviewed")
    elif for_this_commit[-1] == "changes":
        problems.append("the review has open findings")
    elif for_this_commit[-1] == "person":
        problems.append("the reviewer asks for a person to decide")

    by_person = {}
    for review in pages(f"pulls/{number}/reviews"):
        if trusted(review) and review["state"] in ("APPROVED", "CHANGES_REQUESTED", "DISMISSED"):
            by_person[review["user"]["login"]] = review["state"]
    problems += [f"{who} requested changes" for who, state in by_person.items() if state == "CHANGES_REQUESTED"]
    return problems


def person_paths(pull):
    files = pages(f"pulls/{pull['number']}/files")
    if len(files) != pull["changed_files"]:
        return ["(the list of changed files is incomplete)"]
    names = {n for f in files for n in (f["filename"], f.get("previous_filename")) if n}
    return sorted(n for n in names if PERSON_PATHS.search(n))


def gate(number):
    """Returns the pull request and everything that prevents merging it."""
    pull = api(f"pulls/{number}")
    sha = pull["head"]["sha"]
    if pull["state"] != "open":
        return pull, ["not open"]

    problems = []
    source = pull["head"]["repo"]
    branch = BRANCH.fullmatch(pull["head"]["ref"])
    if not source or source["full_name"] != pull["base"]["repo"]["full_name"]:
        problems.append("comes from a fork")
    if not trusted(pull):
        problems.append("opened by someone outside the project")
    if pull["base"]["ref"] != "main":
        problems.append("does not target main")
    if pull["draft"]:
        problems.append("is a draft")
    if HOLD in labels(pull):
        problems.append("on hold")
    if not branch:
        problems.append("is not one of the coordinator's (branch claude/issue-N)")
    else:
        issue = api(f"issues/{branch[1]}")
        if issue["state"] != "open" or READY not in labels(issue) or "pull_request" in issue:
            problems.append(f"issue #{branch[1]} is not open and approved with the {READY} label")
        problems += [f"issue #{branch[1]}: {reason}" for reason in why_not_start(issue)]

    if paused():
        problems.append("the coordinator is paused")
    problems += [f"{path}: always merged by a person" for path in person_paths(pull)]
    problems += check_problems(sha)
    problems += review_problems(number, sha)
    if api(f"compare/main...{sha}?per_page=1")["behind_by"]:
        problems.append("the branch is behind main")
    problems += [p for p in (protection_problem(), deployment_problem()) if p]
    return pull, problems


def merge(number):
    pull, problems = gate(number)
    if problems:
        return problems
    # GitHub refuses if a commit was pushed since the checks above.
    api(f"pulls/{number}/merge", "PUT", merge_method="squash", sha=pull["head"]["sha"])
    return []


# --- Command line ---

def status():
    print("Coordinator:", "PAUSED" if paused() else "active")
    print("Production:", deployment_problem() or "last deployment succeeded")
    print("Protection:", protection_problem() or "main requires the checks")

    working = issues_with(IN_PROGRESS)
    print("\nIn progress:" if working else "\nIn progress: nothing")
    for issue in working:
        number = issue["number"]
        print(f"  issue #{number}{' (on hold)' if HOLD in labels(issue) else ''}")
        pulls = api(f"pulls?state=all&head={OWNER}:claude/issue-{number}&sort=created&direction=desc")
        if not pulls:
            print("    no pull request yet")
            continue
        pull = pulls[0]
        if pull["merged_at"]:
            print(f"    pull request #{pull['number']}: merged")
            continue
        rounds = sum(verdict == "changes" for _, verdict in verdicts(pull["number"]))
        print(f"    pull request #{pull['number']}, commit {pull['head']['sha']}, reviews with findings: {rounds}")
        for problem in gate(pull["number"])[1] or ["ready to merge"]:
            print(f"      - {problem}")

    waiting = queue()
    print("\nApproved, in order:" if waiting else "\nApproved: nothing")
    for issue, reasons in waiting:
        print(f"  issue #{issue['number']}: {'; '.join(reasons) or 'can start'}")


def main(arguments):
    if arguments == ["status"]:
        return status()
    if len(arguments) == 2 and arguments[0] in ("gate", "merge") and arguments[1].isdecimal():
        problems = merge(arguments[1]) if arguments[0] == "merge" else gate(arguments[1])[1]
        if problems:
            sys.exit(f"Pull request {arguments[1]} may not be merged:\n" + "\n".join(f"- {p}" for p in problems))
        print("Merged." if arguments[0] == "merge" else "May be merged.")
        return None
    sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])

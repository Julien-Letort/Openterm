import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

import coordinator

SHA, OLD = "a" * 40, "b" * 40
REPO = {"full_name": coordinator.REPO}


def issue(number=20, names=("ready",), body="", who="COLLABORATOR", state="open"):
    return {"number": number, "labels": [{"name": n} for n in names], "body": body,
            "author_association": who, "state": state}


def check(name, conclusion="success", number=1, status="completed"):
    return {"id": number, "name": name, "status": status, "conclusion": conclusion, "app": {"slug": "github-actions"}}


def verdict(value="pass", commit=SHA, who="COLLABORATOR"):
    return {"author_association": who, "created_at": "2026-01-01T00:00:00Z", "body": f"Review\n<!-- coordinator-review commit={commit} verdict={value} -->"}


def deploy(conclusion="success", sha=SHA, status="completed"):
    return {"head_sha": sha, "status": status, "conclusion": conclusion, "html_url": "https://run"}


class GitHub:
    """A pull request that meets every condition. Each test breaks one."""

    def __init__(self):
        self.merged = []
        self.answers = {
            "pulls/42": {"number": 42, "state": "open", "draft": False, "labels": [], "changed_files": 1,
                         "author_association": "COLLABORATOR",
                         "head": {"sha": SHA, "ref": "claude/issue-20", "repo": REPO},
                         "base": {"ref": "main", "repo": REPO}},
            "pulls/42/files": [{"filename": "backend/app.py"}],
            "pulls/42/reviews": [],
            "issues/42/comments": [verdict()],
            "issues/20": issue(),
            "issues?state=open&labels=coordinator": [issue(30, ["coordinator"])],
            "issues?state=open&labels=ready": [],
            f"commits/{SHA}/check-runs": {"check_runs": [check("tests"), check("interface"), check("conteneur")]},
            f"compare/main...{SHA}": {"behind_by": 0},
            "branches/main": {"protection": {"required_status_checks": {"contexts": ["tests", "conteneur"]}}},
            "rules/branches/main": [],
            "commits/main": {"sha": SHA, "files": [{"filename": "backend/app.py"}]},
            "actions/workflows/deploy.yml/runs?branch=main": {"workflow_runs": [deploy()]},
        }

    def __call__(self, path, method="GET", **fields):
        if method != "GET":
            self.merged.append((method, path, fields))
            return None
        page = int((re.search(r"[?&]page=(\d+)", path) or [0, 1])[1])
        answer = self.answers[re.sub(r"[?&](per_page|page)=\d+", "", path)]
        return answer[(page - 1) * 100:page * 100] if isinstance(answer, list) else answer

    @property
    def pull(self):
        return self.answers["pulls/42"]


@pytest.fixture
def github(monkeypatch):
    fake = GitHub()
    monkeypatch.setattr(coordinator, "api", fake)
    return fake


def refused(github, reason):
    problems = coordinator.merge(42)
    assert github.merged == []
    assert any(reason in p for p in problems), problems
    assert len(problems) == 1, problems


def test_merges_exactly_the_reviewed_commit(github):
    assert coordinator.merge(42) == []
    assert github.merged == [("PUT", "pulls/42/merge", {"merge_method": "squash", "sha": SHA})]


@pytest.mark.parametrize("change, reason", [
    ({"state": "closed"}, "not open"),
    ({"draft": True}, "draft"),
    ({"labels": [{"name": "hold"}]}, "on hold"),
    ({"author_association": "CONTRIBUTOR"}, "outside the project"),
    ({"base": {"ref": "other", "repo": REPO}}, "does not target main"),
    ({"head": {"sha": SHA, "ref": "claude/issue-20", "repo": {"full_name": "someone/Openterm"}}}, "fork"),
    ({"head": {"sha": SHA, "ref": "claude/issue-20", "repo": None}}, "fork"),
    ({"head": {"sha": SHA, "ref": "claude/issue-20-bis", "repo": REPO}}, "not one of the coordinator's"),
    ({"changed_files": 2}, "incomplete"),
])
def test_refuses_the_pull_request(github, change, reason):
    github.pull.update(change)
    refused(github, reason)


@pytest.mark.parametrize("change, reason", [
    (issue(names=[]), "not open and approved"),
    (issue(state="closed"), "not open and approved"),
    (issue(names=["ready", "hold"]), "on hold"),
    (issue(who="NONE"), "outside the project"),
])
def test_refuses_when_the_issue_is_not_approved(github, change, reason):
    github.answers["issues/20"] = change
    refused(github, reason)


@pytest.mark.parametrize("runs, reason", [
    ([check("tests"), check("interface")], "conteneur has not run"),
    ([check("tests", "failure"), check("interface"), check("conteneur")], "tests: failure"),
    ([check("tests", "skipped"), check("interface"), check("conteneur")], "tests: skipped"),
    ([check("tests", None, status="in_progress"), check("interface"), check("conteneur")], "still running"),
    ([check("tests"), check("interface"), check("conteneur"), check("preview", "failure")], "preview: failure"),
    ([check("tests", "failure", 9), check("tests"), check("interface"), check("conteneur")], "tests: failure"),
])
def test_refuses_without_successful_checks(github, runs, reason):
    github.answers[f"commits/{SHA}/check-runs"] = {"check_runs": runs}
    refused(github, reason)


def test_ignores_a_failure_fixed_by_a_later_run_and_a_skipped_preview(github):
    github.answers[f"commits/{SHA}/check-runs"] = {"check_runs": [
        check("tests", number=9), check("tests", "failure"), check("interface"), check("conteneur"),
        check("preview", "skipped")]}
    assert coordinator.gate(42)[1] == []


@pytest.mark.parametrize("comments, reason", [
    ([], "not been reviewed"),
    ([verdict(commit=OLD)], "not been reviewed"),
    ([verdict(who="NONE")], "not been reviewed"),
    ([verdict("changes")], "open findings"),
    ([verdict(), verdict("changes")], "open findings"),
    ([verdict("person")], "a person to decide"),
    ([verdict("changes"), verdict(who="NONE")], "open findings"),
])
def test_refuses_without_a_clean_review_of_the_latest_commit(github, comments, reason):
    github.answers["issues/42/comments"] = comments
    refused(github, reason)


def test_reads_comments_beyond_the_first_page(github):
    chatter = {"author_association": "NONE", "body": "+1", "created_at": "2026-01-01T00:00:00Z"}
    github.answers["issues/42/comments"] = [verdict()] + [chatter] * 150 + [verdict("changes")]
    refused(github, "open findings")


def test_a_maintainer_can_request_changes_and_later_approve(github):
    review = {"author_association": "OWNER", "user": {"login": "owner"}, "state": "CHANGES_REQUESTED",
              "commit_id": SHA}
    github.answers["pulls/42/reviews"] = [review]
    refused(github, "owner requested changes")
    github.answers["pulls/42/reviews"].append({**review, "state": "APPROVED"})
    assert coordinator.gate(42)[1] == []


@pytest.mark.parametrize("path", [
    ".github/workflows/ci.yml", "deploy/check.sh", "coordinator/coordinator.py", ".claude/settings.json", "CLAUDE.md",
    "Dockerfile", "backend/serve.py", "backend/auth.py", "frontend/src/components/Login.tsx",
    "frontend/src/Privacy.tsx", "frontend/public/terms.html", "backend/.env",
])
def test_leaves_sensitive_files_to_a_person(github, path):
    github.answers["pulls/42/files"] = [{"filename": path}]
    refused(github, "always merged by a person")
    github.answers["pulls/42/files"] = [{"filename": "harmless.py", "previous_filename": path}]
    refused(github, "always merged by a person")


@pytest.mark.parametrize("path", [
    "README.md", "backend/app.py", "backend/tests/test_serve.py", "backend/requirements.lock",
    "frontend/src/commands.ts", "frontend/src/components/screens/YieldCurve.tsx",
])
def test_ordinary_files_need_no_person(path):
    assert not coordinator.PERSON_PATHS.search(path)


def test_refuses_a_branch_behind_main(github):
    github.answers[f"compare/main...{SHA}"] = {"behind_by": 1}
    refused(github, "behind main")


def test_refuses_when_paused_but_only_by_a_maintainer(github):
    key = "issues?state=open&labels=coordinator"
    github.answers[key] = [issue(30, ["coordinator", "hold"])]
    refused(github, "paused")
    github.answers[key] = [issue(30, ["coordinator", "hold"], who="NONE")]
    assert coordinator.gate(42)[1] == []


def test_refuses_while_main_is_unprotected(github):
    github.answers["branches/main"] = {"protection": {"required_status_checks": {"contexts": ["tests"]}}}
    refused(github, "must require conteneur")
    github.answers["rules/branches/main"] = [
        {"type": "deletion"},
        {"type": "required_status_checks", "parameters": {"required_status_checks": [{"context": "conteneur"}]}}]
    assert coordinator.gate(42)[1] == []


@pytest.mark.parametrize("runs, reason", [
    ([], "has not started"),
    ([deploy(sha=OLD)], "has not started"),
    ([deploy(None, status="in_progress")], "still running"),
    ([deploy("failure")], "did not succeed"),
    ([deploy("cancelled")], "did not succeed"),
])
def test_waits_for_the_previous_deployment(github, runs, reason):
    github.answers["actions/workflows/deploy.yml/runs?branch=main"] = {"workflow_runs": runs}
    refused(github, reason)


def test_a_change_outside_the_app_needs_no_deployment(github):
    github.answers["commits/main"] = {"sha": OLD, "files": [{"filename": "README.md"}]}
    assert coordinator.gate(42)[1] == []


def test_deployed_paths_match_the_workflow():
    workflow = (Path(coordinator.__file__).parents[1] / ".github/workflows/deploy.yml").read_text()
    paths = re.search(r"paths: \[(.*)\]", workflow)[1].replace("**", "").split(", ")
    assert tuple(paths) == coordinator.DEPLOYED_PATHS


def test_queue_puts_bugs_first_then_the_oldest(github):
    github.answers["issues?state=open&labels=ready"] = [
        issue(5), issue(9, ["ready", "bug"]), issue(3), issue(1, ["ready", "in-progress"]),
        {**issue(2), "pull_request": {}}]
    assert [i["number"] for i, _ in coordinator.queue()] == [9, 3, 5]


@pytest.mark.parametrize("body, reason", [
    ("## To decide\n- Languages?", "To decide"),
    ("Record the version (depends on #10)", "depends on #10"),
    ("Blocked by #11 and #10", "depends on #10"),
])
def test_does_not_start_an_issue_that_waits(github, body, reason):
    github.answers["issues/10"] = issue(10)
    github.answers["issues/11"] = issue(11, state="closed")
    reasons = coordinator.why_not_start(issue(body=body))
    assert len(reasons) == 1 and reason in reasons[0]


@pytest.mark.parametrize("body", [None, "## Decisions\n- French", "Depends on #11", "See #10"])
def test_starts_an_issue_that_is_settled(github, body):
    github.answers["issues/11"] = issue(11, state="closed")
    assert coordinator.why_not_start(issue(body=body)) == []


def test_an_api_error_stops_everything(monkeypatch):
    failed = type("Done", (), {"returncode": 1, "stdout": "", "stderr": "HTTP 502"})
    monkeypatch.setattr(coordinator.subprocess, "run", lambda *a, **k: failed)
    with pytest.raises(SystemExit, match="HTTP 502"):
        coordinator.merge(42)


# --- The next step ---

class LiveGitHub(GitHub):
    """Also remembers what is written, with a clock, to follow an issue from approval to production."""

    def __init__(self):
        super().__init__()
        self.time = datetime(2026, 1, 1, tzinfo=timezone.utc)
        self.issue, self.status, self.pulls = issue(20), None, []
        self.said = {20: [], 42: []}
        self.production = deploy()

    def now(self):
        return self.time

    def later(self, **duration):
        self.time += timedelta(**duration)

    def say(self, number, body, who="COLLABORATOR"):
        self.later(seconds=1)
        self.said[number].append({"author_association": who, "body": body,
                                  "created_at": self.time.strftime("%Y-%m-%dT%H:%M:%SZ")})

    def open_pull(self):
        self.pulls = [{**self.pull, "merged_at": None, "closed_at": None}]

    def close_pull(self, merged):
        self.later(seconds=1)
        date = self.time.strftime("%Y-%m-%dT%H:%M:%SZ")
        self.pulls[0].update(state="closed", closed_at=date, merged_at=date if merged else None)

    def __call__(self, path, method="GET", **fields):
        names = coordinator.labels(self.issue)
        if method == "POST" and path.endswith("/comments"):
            self.say(int(path.split("/")[1]), fields["body"])
        elif method == "POST" and path == "issues/20/labels":
            self.issue["labels"] += [{"name": n} for n in fields["labels"]]
        elif method == "DELETE" and path == "issues/20/labels/in-progress":
            self.issue["labels"] = [{"name": n} for n in names - {"in-progress"}]
        elif method == "PATCH" and path == "issues/20":
            self.issue.update(fields)
        elif path == "issues" or (method == "PATCH" and path == "issues/30"):
            self.status = {**issue(30, ["coordinator"]), "body": fields["body"]}
        elif method == "PUT":
            self.close_pull(merged=True)
            self.issue["state"] = "closed"  # "Closes #20" in the description
            self.production = deploy(None, status="in_progress")
        elif method != "GET":
            raise AssertionError((method, path))
        else:
            self.answers.update({
                "issues/20": self.issue,
                "issues/20/comments": self.said[20],
                "issues/42/comments": self.said[42],
                "issues?state=open&labels=coordinator": [self.status] if self.status else [],
                "issues?state=open&labels=ready": [self.issue] if self.issue["state"] == "open" and "ready" in names else [],
                "issues?state=all&labels=in-progress": [self.issue] if "in-progress" in names else [],
                "pulls?state=all&head=Julien-Letort:claude/issue-20&sort=created&direction=desc": self.pulls,
                "pulls?state=closed&base=main&sort=updated&direction=desc":
                    [p for p in self.pulls if p["state"] == "closed"],
                "actions/workflows/deploy.yml/runs?branch=main": {"workflow_runs": [self.production]},
            })
            if self.pulls:
                self.answers["pulls/42"] = self.pulls[0]
            return super().__call__(path)
        return None


@pytest.fixture
def live(monkeypatch):
    fake = LiveGitHub()
    monkeypatch.setattr(coordinator, "api", fake)
    monkeypatch.setattr(coordinator, "now", fake.now)
    return fake


def run(may_work=True):
    return coordinator.run(may_work)


def give_verdict(live, value, commit=SHA):
    live.say(42, f"Review\n<!-- coordinator-review commit={commit} verdict={value} -->")


def push(live, sha):
    live.pulls[0]["head"] = {**live.pulls[0]["head"], "sha": sha}
    live.answers[f"commits/{sha}/check-runs"] = live.answers[f"commits/{SHA}/check-runs"]
    live.answers[f"compare/main...{sha}"] = {"behind_by": 0}


def test_from_approval_to_production(live):
    assert run().kind == "write"
    assert "in-progress" in coordinator.labels(live.issue)
    assert run().kind == "wait"  # another run is writing

    live.open_pull()
    assert run().kind == "review"
    assert run().kind == "wait"  # another run is reviewing

    give_verdict(live, "changes")
    assert run().kind == "fix"
    push(live, OLD)
    assert run().kind == "review"
    give_verdict(live, "pass", OLD)
    assert "merged" in run(may_work=False).text
    assert live.pulls[0]["merged_at"]

    assert "still running" in run().text
    assert "in-progress" in coordinator.labels(live.issue)
    live.production = deploy()
    assert "no approved issue" in run().text
    assert "in-progress" not in coordinator.labels(live.issue)
    assert "- #42 on 2026-01-01" in live.status["body"]


def test_wrap_up_never_claims_work(live):
    assert run(may_work=False).kind == "write"
    assert live.said[20] == [] and "in-progress" not in coordinator.labels(live.issue)


def test_a_dead_run_is_retried_once_then_a_maintainer_is_asked(live):
    run()
    live.later(hours=4)
    assert run().kind == "write"
    live.later(hours=4)
    assert run().kind == "ask"
    assert run().kind == "wait"  # asked only once
    live.say(20, "Use the other API", who="NONE")
    assert run().kind == "wait"
    live.say(20, "Use the other API")
    assert run().kind == "write"


def test_a_question_from_the_author_waits_for_an_answer(live):
    run()
    coordinator.comment(20, "Which one?", coordinator.QUESTION)
    live.later(hours=9)
    assert "must answer" in run().text
    live.say(20, "The first one")
    assert run().kind == "write"


def test_asks_after_too_many_reviews_with_findings(live):
    run()
    live.open_pull()
    for sha in (SHA, OLD, "c" * 40):
        push(live, sha)
        give_verdict(live, "changes", sha)
    assert run().kind == "ask"
    live.say(20, "Try again")
    assert run().kind == "fix"


def test_a_failed_deployment_blocks_everything_and_asks(live):
    run()
    live.open_pull()
    give_verdict(live, "pass")
    run()
    live.production = deploy("failure")
    step = run()
    assert step.kind == "ask" and "reverted" in step.text
    assert "did not succeed" in live.status["body"]
    live.issue = issue(20)
    assert run().kind == "wait"


def test_sensitive_changes_are_handed_to_a_person_once(live):
    run()
    live.open_pull()
    live.answers["pulls/42/files"] = [{"filename": "deploy/check.sh"}]
    give_verdict(live, "person")
    assert run().kind == "ask"
    assert run().kind == "wait"
    assert live.pulls[0]["merged_at"] is None


@pytest.mark.parametrize("prepare, reason", [
    (lambda g: g.issue["labels"].append({"name": "hold"}), "on hold"),
    (lambda g: g.pulls[0]["labels"].append({"name": "hold"}), "on hold"),
    (lambda g: g.issue.update(labels=[{"name": "in-progress"}]), "label was removed"),
    (lambda g: g.answers.update({"branches/main": {"protection": {}}}), "not protected"),
    (lambda g: g.answers[f"commits/{SHA}/check-runs"]["check_runs"].pop(), "has not run"),
    (lambda g: g.status["labels"].append({"name": "hold"}), "paused"),
])
def test_waits_without_merging(live, prepare, reason):
    run()
    live.open_pull()
    live.pulls[0]["labels"] = []
    give_verdict(live, "pass")
    prepare(live)
    step = run()
    assert step.kind == "wait" and reason in step.text
    assert live.pulls[0]["merged_at"] is None


def test_a_branch_behind_main_or_a_failed_check_is_fixed(live):
    run()
    live.open_pull()
    live.answers[f"compare/main...{SHA}"] = {"behind_by": 1}
    assert run().kind == "fix"


def test_an_issue_closed_by_a_maintainer_is_abandoned(live):
    run()
    live.issue["state"] = "closed"
    assert run().kind == "wait"
    assert "in-progress" not in coordinator.labels(live.issue)


def test_a_rejected_pull_request_needs_an_answer_before_starting_over(live):
    run()
    live.open_pull()
    live.close_pull(merged=False)
    assert run().kind == "ask"
    live.say(20, "Do it in the backend")
    assert run().kind == "write"
    assert run().kind == "wait"


def test_an_unchanged_status_issue_is_not_rewritten(live, monkeypatch):
    live.issue = issue(20, names=[])
    run()
    live.status["body"] = live.status["body"].replace("\n", "\r\n")
    monkeypatch.setattr(coordinator, "api", lambda p, m="GET", **f: live(p) if m == "GET" else pytest.fail(p))
    run()


def test_one_verdict_per_review(live, monkeypatch, capsys):
    def verdict_with(text, *arguments):
        monkeypatch.setattr(coordinator.sys, "stdin", type("In", (), {"read": lambda self: text})())
        coordinator.main(["verdict", "42", *arguments])

    verdict_with("Checked everything", SHA, "pass")
    assert coordinator.verdict_on(42, SHA) == "pass"
    for text, *arguments in [("", SHA, "pass"), ("ok", "abc", "pass"), ("ok", SHA, "great"),
                             ("<!-- coordinator-review x -->", SHA, "pass")]:
        with pytest.raises(SystemExit):
            verdict_with(text, *arguments)
    assert len(live.said[42]) == 1

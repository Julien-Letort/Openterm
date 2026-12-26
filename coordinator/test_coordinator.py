import re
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
    return {"author_association": who, "body": f"Review\n<!-- coordinator-review commit={commit} verdict={value} -->"}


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
    chatter = {"author_association": "NONE", "body": "+1"}
    github.answers["issues/42/comments"] = [verdict()] + [chatter] * 150 + [verdict("changes")]
    refused(github, "open findings")


def test_a_maintainer_can_request_changes_and_later_approve(github):
    review = {"author_association": "OWNER", "user": {"login": "owner"}, "state": "CHANGES_REQUESTED"}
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

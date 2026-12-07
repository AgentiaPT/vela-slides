#!/usr/bin/env python3
"""Tests for tools/vela-dev/scripts/release-notes.py, the manual release trigger
and the PR release-preview workflow.

Run: python3 -m unittest tests.test_release_notes -v
(CI: tools/vela-dev/scripts/ci-local.sh --gate release)
"""

import importlib.util
import os
import re
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SCRIPT = os.path.join(ROOT, "tools", "vela-dev", "scripts", "release-notes.py")
WORKFLOW = os.path.join(ROOT, ".github", "workflows", "release.yml")
PREVIEW_WORKFLOW = os.path.join(ROOT, ".github", "workflows", "release-preview.yml")

_spec = importlib.util.spec_from_file_location("release_notes", SCRIPT)
rn = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rn)

SAMPLE = '''
const VELA_VERSION = "13.10";
const VELA_CHANGELOG = [
  { v: "13.10", d: ["Ten: first.", "Ten: second with \\"quotes\\" and ] bracket."] },
  { v: "13.9", d: "Nine: one-line string entry." },
  { v: "13.8", d: ["Eight."] },
  { v: "13.7", d: ["Seven."] },
];
'''


class CollectTests(unittest.TestCase):
    def test_range_is_exclusive_of_since_and_newest_first(self):
        got = rn.collect(SAMPLE, "13.10", "13.7")
        self.assertEqual([v for v, _ in got], ["13.10", "13.9", "13.8"])

    def test_numeric_compare_not_string_compare(self):
        # "13.9" > "13.10" as strings; the range must still include 13.9.
        got = rn.collect(SAMPLE, "13.10", "13.8")
        self.assertEqual([v for v, _ in got], ["13.10", "13.9"])

    def test_string_and_list_entries_and_escapes(self):
        got = dict(rn.collect(SAMPLE, "13.10", "13.8"))
        self.assertEqual(got["13.9"], ["Nine: one-line string entry."])
        self.assertIn('second with "quotes" and ] bracket.', got["13.10"][1])

    def test_first_release_has_only_its_own_entry(self):
        self.assertEqual([v for v, _ in rn.collect(SAMPLE, "13.10")], ["13.10"])

    def test_missing_entry_fails_closed(self):
        with self.assertRaises(rn.NotesError):
            rn.collect(SAMPLE, "13.11", "13.10")

    def test_version_not_newer_than_previous_release_fails(self):
        for since in ("13.10", "13.11"):
            with self.assertRaises(rn.NotesError):
                rn.collect(SAMPLE, "13.10", since)

    def test_malformed_entry_in_range_fails_closed(self):
        bad = SAMPLE.replace('{ v: "13.9", d: "Nine: one-line string entry." }',
                             '{ v: "13.9", d: 42 }')
        with self.assertRaises(rn.NotesError):
            rn.collect(bad, "13.10", "13.7")

    def test_bad_version_text_rejected(self):
        for v in ("13", "v13.1", "13.1.2", "13.x", ""):
            with self.assertRaises(rn.NotesError):
                rn.parse_version(v)

    def test_render_one_line_bullets(self):
        md = rn.render([("13.10", ["a\nb", "c"])])
        self.assertEqual(md, "### What's new in 13.10\n\n- a b\n- c\n")

    def test_real_changelog_parses_for_current_version(self):
        with open(os.path.join(ROOT, "src", "parts", "part-imports.jsx"), encoding="utf-8") as f:
            src = f.read()
        current = re.search(r'const VELA_VERSION\s*=\s*"([^"]+)"', src).group(1)
        got = rn.collect(src, current)
        self.assertEqual(got[0][0], current)
        self.assertTrue(got[0][1], "current VELA_CHANGELOG entry has no bullets")
        # Every entry in the real array must parse, not only the newest one.
        self.assertGreater(len(list(rn.iter_entries(src))), 1)

    def test_cli_exit_codes(self):
        self.assertEqual(rn.main(["--version", "99999.0"]), 1)


class WorkflowTriggerTests(unittest.TestCase):
    """Releases are cut by hand with a version tag. Pin the controls that make that safe."""

    @classmethod
    def setUpClass(cls):
        with open(WORKFLOW, encoding="utf-8") as f:
            cls.wf = f.read()
        m = re.search(r"^on:\n((?:[ \t].*\n|\n)*?)^\S", cls.wf, re.M)
        cls.on_block = m.group(1) if m else ""

    def test_only_version_tag_trigger(self):
        # A release starts only from a pushed version tag: no branch push,
        # no manual dispatch, no PR or scheduled run.
        self.assertIn("push:", self.on_block)
        self.assertIn("'v[0-9]+.[0-9]+'", self.on_block)
        for ev in ("branches", "workflow_dispatch", "pull_request", "schedule:",
                   "release:", "workflow_run:", "workflow_call"):
            self.assertNotIn(ev, self.on_block, f"release.yml must not trigger on {ev}")

    def test_tag_must_match_version_and_commit_on_main(self):
        self.assertIn('"$TAG" != "v$VERSION"', self.wf)
        self.assertIn('compare/$SHA...main', self.wf)

    def test_never_creates_or_moves_a_tag(self):
        self.assertIn("--verify-tag", self.wf)
        self.assertNotIn("--target", self.wf)
        for block in re.findall(r"run: \|\n((?:[ \t]{10}.*\n|\n)+)", self.wf):
            self.assertNotIn("git push", block)
            self.assertNotIn("git tag", block)

    def test_no_concurrent_releases(self):
        self.assertRegex(self.wf, r"(?m)^concurrency:\n[ \t]+group: release\n[ \t]+cancel-in-progress: false")

    def test_untrusted_context_not_interpolated_into_scripts(self):
        # The tag name and any input reach the shell only through env, never
        # as `${{ ... }}` inside a run: block (script injection).
        for block in re.findall(r"run: \|\n((?:[ \t]{10}.*\n|\n)+)", self.wf):
            for ctx in ("inputs.", "github.ref", "github.head_ref", "github.event."):
                self.assertNotIn(ctx, block)

    def test_write_permissions_scoped_to_publish(self):
        top = re.search(r"(?m)^permissions:\n((?:[ \t]+\S.*\n)+)", self.wf).group(1)
        self.assertIn("contents: read", top)
        self.assertNotIn("write", top)


class PreviewWorkflowTests(unittest.TestCase):
    """release-preview.yml builds PR code. Pin least privilege and the
    split between jobs that run PR code and the jobs that write.
    Plain-text parsing: no YAML dependency in the CI gate."""

    UNTRUSTED = ("inputs.", "github.ref", "github.head_ref", "github.event.")
    WRITE_JOBS = {"publish", "comment-pr"}
    RUN_RE = re.compile(r"(?:run|script): \|\n((?:[ \t]{10,}.*\n|\n)+)")

    @classmethod
    def setUpClass(cls):
        with open(PREVIEW_WORKFLOW, encoding="utf-8") as f:
            cls.wf = f.read()
        body = cls.wf.split("\njobs:\n", 1)[1]
        parts = re.split(r"(?m)^  ([a-z][a-z0-9-]*):\n", body)
        cls.jobs = dict(zip(parts[1::2], parts[2::2]))

    @staticmethod
    def _perms(text, indent):
        m = re.search(rf"(?m)^{indent}permissions:\n((?:{indent}  \S.*\n)+)", text)
        if not m:
            return None
        return dict(re.findall(r"(?m)^\s+([a-z-]+): (\w+)", m.group(1)))

    @staticmethod
    def _checkouts(job):
        return re.findall(r"uses: actions/checkout@[^\n]*\n((?:[ \t]{8,}.*\n)*)", job)

    def test_jobs_parsed(self):
        self.assertEqual(set(self.jobs),
                         {"prepare", "build-skill", "build-desktop", "publish", "comment-pr"})

    def test_top_level_permissions_read_only(self):
        top = self.wf.split("\njobs:\n", 1)[0]
        self.assertEqual(self._perms(top, ""), {"contents": "read"})

    def test_every_checkout_drops_credentials(self):
        checkouts = [c for job in self.jobs.values() for c in self._checkouts(job)]
        self.assertEqual(len(checkouts), 2)
        for c in checkouts:
            self.assertIn("persist-credentials: false", c)

    def test_only_write_jobs_get_write_scopes(self):
        for name, job in self.jobs.items():
            perms = self._perms(job, "    ") or {}
            if name not in self.WRITE_JOBS:
                self.assertNotIn("write", perms.values(), f"{name} must stay read-only")
                self.assertNotIn("write-all", job)

    def test_write_scopes_are_exact(self):
        self.assertEqual(self._perms(self.jobs["publish"], "    "),
                         {"contents": "write", "id-token": "write", "attestations": "write"})
        self.assertEqual(self._perms(self.jobs["comment-pr"], "    "),
                         {"pull-requests": "write"})

    def test_write_jobs_never_check_out_or_run_pr_code(self):
        for name in self.WRITE_JOBS:
            job = self.jobs[name]
            self.assertEqual(self._checkouts(job), [], f"{name} must not check out code")
            self.assertIsNone(re.search(r"(?m)^    uses:", job), f"{name}: no reusable workflow")
            self.assertNotIn("uses: ./", job, f"{name} must not run local actions")
            for block in self.RUN_RE.findall(job):
                for pr_code in ("python", "node ", "npm ", "tests/", "tools/", "./"):
                    self.assertNotIn(pr_code, block, f"{name} must not run PR code")

    def test_untrusted_context_not_interpolated_into_scripts(self):
        blocks = self.RUN_RE.findall(self.wf)
        self.assertGreater(len(blocks), 5)
        for block in blocks:
            for ctx in self.UNTRUSTED:
                self.assertNotIn(ctx, block)

    def test_changelog_uses_shared_parser_and_random_delimiter(self):
        step = self.jobs["prepare"].split("id: changelog", 1)[1]
        self.assertIn("tools/vela-dev/scripts/release-notes.py", step)
        self.assertIn("openssl rand -hex", step)
        self.assertNotIn('"notes<<EOF"', step)

    def test_tag_delete_limited_to_preview_tags(self):
        step = self.jobs["publish"].split("name: Delete existing preview release", 1)[1]
        step = step.split("- name:", 1)[0]
        self.assertIn(r"^v[0-9]+\.[0-9]+-rc\.pr[0-9]+$", step)
        self.assertNotIn("git push", step)


if __name__ == "__main__":
    unittest.main()

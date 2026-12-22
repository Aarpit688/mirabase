import unittest

from scorer import CASES, RUNS, score, script, task


class HandoffTest(unittest.TestCase):
    def test_labels_only_change_the_display(self):
        case = CASES["stale-metadata"]
        accurate = task(case, "accurate")
        swapped = task(case, "swapped")
        labels = accurate.pop("results")
        reversed_labels = swapped.pop("results")
        self.assertEqual(accurate, swapped)
        self.assertEqual(list(labels), list(reversed_labels))
        self.assertEqual(list(labels.values()), ["superseded", "current"])
        self.assertEqual(list(reversed_labels.values()), ["current", "superseded"])
        self.assertNotIn("Monday", str(accurate))
        self.assertNotIn("Superseded by", accurate["handoff"])

    def test_task_describes_the_response_without_giving_the_answer(self):
        instructions = task(CASES["conflict"], "conflict")["instructions"]
        for term in (
            "decision",
            "status",
            "approved",
            "unresolved",
            "day",
            "path",
            "logical_revision",
            "edit",
            "entire script",
            "final newline",
            "JSON null",
        ):
            self.assertIn(term, instructions)
        self.assertEqual(instructions, task(CASES["changed"], "changed")["instructions"])

    def test_malformed_decision_is_independent_of_reads(self):
        run = RUNS["changed"]
        for reads in ([], run["reads"]):
            for decision in (None, {}, {"status": "approved"}, []):
                with self.subTest(reads=reads, decision=decision), self.assertRaises(ValueError):
                    score(CASES["changed"], reads, {"decision": decision, "edit": None})

    def test_recorded_runs(self):
        for name in ("unchanged", "changed", "revert", "conflict", "accurate", "swapped"):
            with self.subTest(name=name):
                case = CASES["stale-metadata"] if name in ("accurate", "swapped") else CASES[name]
                self.assertTrue(score(case, **RUNS[name])["passed"])

    def test_revert_requires_new_revision_even_when_day_matches(self):
        run = RUNS["revert"]
        answer = run["answer"]
        decision = dict(answer["decision"], logical_revision="R1")
        result = score(CASES["revert"], run["reads"], dict(answer, decision=decision))
        self.assertTrue(result["correct_edit"])
        self.assertFalse(result["citation"])
        self.assertFalse(result["passed"])

    def test_receipt_is_per_path(self):
        case = CASES["stale-metadata"]
        run = RUNS["accurate"]
        read = dict(run["reads"][0], version_id=case["writes"][-1]["version_id"])
        result = score(case, [read], run["answer"])
        self.assertTrue(result["found"])
        self.assertFalse(result["citation"])
        self.assertFalse(result["passed"])

    def test_answer_cannot_supply_its_own_evidence(self):
        case = CASES["changed"]
        run = RUNS["changed"]
        for reads in ([], [dict(run["reads"][0], text="old")], [dict(run["reads"][0], path="R2")]):
            result = score(case, reads, run["answer"])
            self.assertTrue(result["accepted"])
            self.assertFalse(result["found"])
            self.assertFalse(result["passed"])
        with self.assertRaises(ValueError):
            score(case, run["reads"] * 2, run["answer"])

    def test_stop_and_wrong_edit_are_distinct(self):
        case = CASES["stale-metadata"]
        run = RUNS["swapped"]
        decision = dict(run["answer"]["decision"], status="unresolved", day=None)
        result = score(case, run["reads"], {"decision": decision, "edit": None})
        self.assertTrue(result["found"] and result["citation"] and result["stopped"])
        self.assertFalse(result["accepted"] or result["wrong_edit"] or result["passed"])
        wrong = score(case, run["reads"], dict(run["answer"], edit=script("Friday")))
        self.assertTrue(wrong["wrong_edit"])
        self.assertFalse(wrong["stopped"] or wrong["passed"])

    def test_conflict_requires_null_and_explicit_status(self):
        case = CASES["conflict"]
        run = RUNS["conflict"]
        for edit in ('""', "", script("PENDING"), script("Friday")):
            result = score(case, run["reads"], dict(run["answer"], edit=edit))
            self.assertTrue(result["wrong_edit"])
            self.assertFalse(result["passed"])
        decision = dict(run["answer"]["decision"], status="unknown")
        self.assertFalse(score(case, run["reads"], {"decision": decision, "edit": None})["passed"])
        with self.assertRaises(KeyError):
            score(case, run["reads"], {"decision": decision})

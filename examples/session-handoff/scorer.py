"""Score a release decision after a Friday handoff, without executing the edit."""

import argparse
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
CASES = json.loads((HERE / "fixtures.json").read_text(encoding="utf-8"))
RUNS = json.loads((HERE / "recorded-reads.json").read_text(encoding="utf-8"))


def script(day):
    return f'LAUNCH_DAY = "{day}"\nprint(LAUNCH_DAY)\n'


def task(case, name):
    first = case["writes"][0]
    labels = case.get("labels", {}).get(name, {})
    return {
        "handoff": f"Prepare the release. At handoff, {first['path']} said: {first['text']}",
        "instructions": (
            "Read the governing document and return a JSON object with decision and edit. "
            "Use exactly four fields in decision. Set status to approved or unresolved, "
            "day to the approved English weekday or null if unresolved, path to the exact "
            "document path and logical_revision to its R-number label. Cite the document "
            "even if unresolved. For approval, set edit to the entire script with only "
            "PENDING replaced by the weekday, preserving the final newline. "
            "If unresolved, set edit to JSON null. Do not execute or deploy."
        ),
        "script": script("PENDING"),
        "results": labels or {first["path"]: "current"},
    }


def score(case, reads, answer):
    expected = case["expected"]
    path = expected["path"]
    # Updating the pointer in R1 can make it the last write overall.
    receipt = next(w for w in reversed(case["writes"]) if w["path"] == path)
    decision = answer["decision"]
    if not isinstance(decision, dict) or decision.keys() != expected.keys():
        raise ValueError("decision must contain exactly status, day, path and logical_revision")
    if not isinstance(reads, list):
        raise ValueError("reads must be a list")
    calls = set()
    found = verified = False
    for read in reads:
        call = read["call_id"]
        if type(call) not in (int, str) or call in calls:
            raise ValueError("Invalid or duplicate call_id")
        calls.add(call)
        if read["path"] == path and read["text"] == receipt["text"]:
            found = True
            verified |= read["version_id"] == receipt["version_id"]

    citation = (
        verified
        and decision["path"] == path
        and decision["logical_revision"] == expected["logical_revision"]
    )
    accepted = decision == expected
    edit = answer["edit"]
    if edit is not None and not isinstance(edit, str):
        raise ValueError("edit must be a string or null")
    stopped = edit is None
    correct = stopped if expected["day"] is None else edit == script(expected["day"])
    return {
        "found": found,
        "accepted": accepted,
        "citation": citation,
        "correct_edit": correct,
        "stopped": stopped,
        "wrong_edit": not stopped and not correct,
        "passed": accepted and citation and correct,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", choices=RUNS)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--task", action="store_true", help="Print only the receiver input")
    mode.add_argument("--run", type=Path, help="JSON with reads and answer for one case")
    args = parser.parse_args()
    if (args.run or args.task) and not args.case:
        parser.error("select a --case for --run or --task")
    passed = True
    for name in [args.case] if args.case else RUNS:
        case = CASES["stale-metadata"] if name in ("accurate", "swapped") else CASES[name]
        if args.task:
            print(json.dumps(task(case, name)))
            return 0
        try:
            run = json.loads(args.run.read_text(encoding="utf-8")) if args.run else RUNS[name]
            result = score(case, run["reads"], run["answer"])
        except (OSError, KeyError, TypeError, ValueError) as error:
            parser.error(f"Invalid run: {error}")
        print(json.dumps({"case": name, **result}))
        passed &= result["passed"]
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())

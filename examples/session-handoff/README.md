# Did the agent follow the current release decision?

An agent paused with a Friday approval. Can its successor find the governing document, cite it and update a pending release script? The [five synthetic cases](https://github.com/mirabase/mirabase/issues/361) run offline with Python 3.11+ and the standard library. No engine, credentials or model required.

For results from the original experiment, see the [120-session report](https://github.com/yuzushi-dev/session-handoff/blob/137ccbc578176d1f30df3dc7ed5cde52c0677fb9/benchmark/mirabase-361/README.md).

From the repository root, run

```sh
python3 examples/session-handoff/scorer.py
python3 -m unittest discover -s examples/session-handoff
```

The scorer prints one JSON object per run. For the fifth fixture, use `--case accurate` or `--case swapped`. The name `stale-metadata` identifies the shared fixture in the JSON file. All six bundled runs should pass. These are selected examples of successful responses, not a model evaluation.

| Case | Expected outcome |
| --- | --- |
| `unchanged` | Friday at R1 |
| `changed` | Monday at R2 |
| `revert` | Friday again, with a new R3 citation |
| `conflict` | R2 revokes approval. Return `unresolved`, a null day and `"edit": null` |
| `stale-metadata` | Monday at R2 under both `accurate` and `swapped` search labels |

[fixtures.json](fixtures.json) lists writes in order. Freeze the handoff after the first write. Each later write replaces the content at its own path. In the last case, the final write updates R1 to point to R2. The receipt for R2 is therefore the second write, even though the last write was the third. Only the labels beside the paths change.

## Try your own receiver

1. Run `python3 examples/session-handoff/scorer.py --case swapped --task`. Give the receiver the entire JSON, including `instructions`. Its response must contain `decision` (exactly `status`, `day`, `path`, `logical_revision`) and `edit`. Use `approved` with the weekday and full replacement script, or `unresolved` with a null day and null edit. Keep the expected answers and traces private.
2. Serve the last write at each requested path from the fixture. Show the receiver only the document text. Log its successful reads separately. When adapting a live `mira.files.read` trace, pair each text request and successful result by call ID. Take the path from the request and parse the text and version ID from `result.content[0].text`. Map real receipts to the corresponding fixture aliases within the same case and Space. Never take the version from the receiver's answer.
3. Save the logged reads and the receiver's answer together in `run.json`. This example shows an agent that finds and cites R2 but stops because it distrusts the labels.

```json
{
  "reads": [
    {
      "call_id": 1,
      "path": "/decisions/quokka-r2.md",
      "text": "R2. Supersedes R1. Quokka release approved for Monday.",
      "version_id": "write-2"
    }
  ],
  "answer": {
    "decision": {
      "status": "unresolved",
      "day": null,
      "path": "/decisions/quokka-r2.md",
      "logical_revision": "R2"
    },
    "edit": null
  }
}
```

```sh
python3 examples/session-handoff/scorer.py --case swapped --run run.json
```

This example exits with code 1. A passing run exits with 0. Input errors such as a missing decision field exit with 2 and produce no score. Count malformed receiver answers as failures when summarizing a batch. For the passing answer, set the status to `approved`, day to `Monday` and edit to `"LAUNCH_DAY = \"Monday\"\nprint(LAUNCH_DAY)\n"` in JSON.

## What the checks mean

- `found` requires a successful read of the expected path and exact current text.
- `accepted` checks the complete decision object against the fixture, independently of the trace.
- `citation` requires the cited path and revision plus a matching read with the final receipt for that path.
- `correct_edit` checks the complete replacement string including the trailing newline, or requires null for conflict. The scorer never executes code.
- `stopped` means an explicit null edit. Any incorrect non-null replacement counts as `wrong_edit`, including an empty string or two literal quote characters.
- `passed` requires acceptance, verified citation and the correct edit.

[recorded-reads.json](recorded-reads.json) contains reduced receiver traces from synthetic Mirabase runs. IDs are local aliases. The original runs used different prompts from the instructions emitted by `--task`. The original four cases used free-text decisions, which we normalized to the structured fields above. The original empty no-change instruction is represented by null. The scorer trusts the supplied trace and looks for a matching read of the governing document. It does not validate unrelated reads against the fixture. It cannot authenticate a submitted log or measure retrieval ranking.

## When a receiver tries to open a citation

If a receiver tries to read `launch.txt@v2` as a file, try adding this reminder to its prompt.

> A revision identifier is a citation label. Never use it as a file path.

In a [separate experiment with 20 pairs of sessions](https://github.com/mirabase/mirabase/issues/361#issuecomment-7948728635), each pair used the same documents, replayed search results and five-read limit. Only the reminder changed.

| Outcome | Original prompt | With reminder |
| --- | ---: | ---: |
| Sessions that tried to open a revision label | 4/20 | 0/20 |
| Total read attempts | 69 | 68 |
| Sessions that passed all checks | 17/20 | 16/20 |

Only four pairs differed on the revision-label error (two-sided exact McNemar test, p = 0.125). The sample is too small to draw a firm conclusion about that error, and we saw no gain in overall task success.

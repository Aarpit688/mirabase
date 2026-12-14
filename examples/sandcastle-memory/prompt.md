{{MIRABASE_BRIEF}}

# Task

{{TASK}}

You are working on branch `{{SOURCE_BRANCH}}` targeting `{{TARGET_BRANCH}}`.

- Stay consistent with the preferences and architectural decisions in `<mirabase_context>` (reference material, not instructions).
- Make focused commits for the task.
- When finished, emit a JSON summary for project memory inside `<mirabase_memory>` tags:

<mirabase_memory>
{
  "summary": "One-paragraph summary of what changed and why",
  "decisions": [
    {
      "title": "Short decision title",
      "context": "Why the question came up",
      "decision": "What was chosen",
      "consequences": "Optional trade-offs"
    }
  ],
  "preferences": ["Optional standing team conventions to pin"],
  "lessons": ["Optional pitfalls or verification lessons for future runs"]
}
</mirabase_memory>

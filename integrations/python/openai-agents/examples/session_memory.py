"""Store a conversation in Mirabase and read it back with MirabaseSession.

No model call is made, so no OpenAI key is needed: the turns below are
written straight to the session, the way the Agents SDK would store them
after a run. Run it twice - the second run reads the same turns back from
Mirabase instead of storing them again.

    pip install mirabase-openai-agents
    export MIRABASE_API_KEY=...          # and MIRABASE_API_URL for a local engine
    python examples/session_memory.py    # MIRABASE_SPACE_ID picks a Space; without it, one is made for the demo
"""

import asyncio
import os

from mirabase import Mirabase

from mirabase_openai_agents import MirabaseSession

TURNS = [
    {"role": "user", "content": "My favourite colour is teal."},
    {"role": "assistant", "content": "Noted - teal it is."},
    {"role": "user", "content": "What is my favourite colour?"},
    {"role": "assistant", "content": "Teal."},
]


def text_of(content: object) -> str:
    """A message's text: a plain string, or the text parts of the Agents SDK's content list."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(part.get("text", "") for part in content if isinstance(part, dict))
    return str(content)


async def main() -> None:
    if not os.environ.get("MIRABASE_API_KEY"):
        print("Set MIRABASE_API_KEY first (and MIRABASE_API_URL for a local engine).")
        return

    mb = Mirabase()  # reads MIRABASE_API_KEY and MIRABASE_API_URL
    space_id = os.environ.get("MIRABASE_SPACE_ID")
    space = mb.space(space_id) if space_id else mb.space_for("openai-agents-session-example")
    session = MirabaseSession(space, "example-chat")

    items = await session.get_items()
    if items:
        print("Read back from Mirabase:")
    else:
        await session.add_items(TURNS)
        items = await session.get_items()
        print("Stored in Mirabase:")

    for item in items:
        print(f"{item.get('role')}: {text_of(item.get('content'))}")


if __name__ == "__main__":
    asyncio.run(main())

from __future__ import annotations

import asyncio
from collections.abc import Callable, Sequence
from typing import Any, Literal

from google.adk.tools.base_tool import BaseTool
from google.adk.tools.tool_context import ToolContext
from google.genai import types
from mirabase import Mirabase

from ._memory import MirabaseMemoryService
from ._shared import ToolName, ToolSpec, refused_call, tool_specs

# What a reading tool returns for a user who has nothing stored yet: there is no Space to read, and none is created.
NOTHING_STORED = {"error": "nothing_stored", "message": "Nothing is stored in Mirabase for this user yet."}

# The tool to run for one call: given the app and the user, the spec bound to that user's Space, or None.
ScopedSpec = Callable[[str, str], ToolSpec | None]


class MirabaseTool(BaseTool):
    """One Mirabase tool as an ADK tool: its declaration is the shared strict JSON Schema, and the request runs off the
    event loop (the SDK is synchronous). With ``scoped``, every call runs against the Space of the user who made it."""

    def __init__(self, spec: ToolSpec, *, scoped: ScopedSpec | None = None) -> None:
        super().__init__(name=spec.name, description=spec.description)
        self._spec = spec
        self._scoped = scoped

    def _get_declaration(self) -> types.FunctionDeclaration:
        return types.FunctionDeclaration(
            name=self.name,
            description=self.description,
            parameters_json_schema=self._spec.input_schema,
        )

    async def run_async(self, *, args: dict[str, Any], tool_context: ToolContext) -> Any:
        scoped = self._scoped
        if scoped is None:
            return await asyncio.to_thread(self._spec.run, dict(args))
        # Before the user's Space is looked up: a writing tool creates it when there is none.
        refused = refused_call(self._spec.input_schema, args)
        if refused is not None:
            return refused
        app_name, user_id = tool_context.session.app_name, tool_context.user_id

        def run() -> dict[str, Any]:
            spec = scoped(app_name, user_id)
            return dict(NOTHING_STORED) if spec is None else spec.run(dict(args))

        return await asyncio.to_thread(run)


def mirabase_tools(
    source: Mirabase | MirabaseMemoryService,
    *,
    spaces: Sequence[str] | Literal["all"] | None = None,
    branch: str | None = None,
    read_only: bool = False,
    include: Sequence[ToolName] | None = None,
    max_read_chars: int = 20_000,
    max_results: int = 10,
) -> list[MirabaseTool]:
    """The Mirabase tools for an ADK agent: search, answer, read, write and list files. ``branch`` sends file reads and
    writes to a branch a person reviews before merging; ``read_only`` leaves out the writing tool.

    One ``Runner`` serves every user, so pass the ``MirabaseMemoryService``: each call then reads and writes the Space
    of the app and user that made it, the Space the service keeps their memories in. A reading tool finds that Space
    and creates none (it answers ``nothing_stored`` for a new user); the writing tool creates it. A ``Mirabase``
    client is used as it is for every user: give one only for material every user may read and write, or to an agent
    that serves a single user."""
    options: dict[str, Any] = {
        "spaces": spaces,
        "branch": branch,
        "max_read_chars": max_read_chars,
        "max_results": max_results,
    }
    if isinstance(source, Mirabase):
        specs = tool_specs(source, read_only=read_only, include=include, **options)
        return [MirabaseTool(spec) for spec in specs]
    service = source

    def scoped_to(spec: ToolSpec) -> ScopedSpec:
        def scoped(app_name: str, user_id: str) -> ToolSpec | None:
            client = service.space_of(app_name, user_id, create=spec.writes)
            if client is None:
                return None
            # With the same ``include``: writing is checked against what the agent can have read.
            return next(one for one in tool_specs(client, include=include, **options) if one.name == spec.name)

        return scoped

    # Built on the unscoped client only for the names, descriptions and schemas; a call never runs these.
    specs = tool_specs(service.client, read_only=read_only, include=include, **options)
    return [MirabaseTool(spec, scoped=scoped_to(spec)) for spec in specs]

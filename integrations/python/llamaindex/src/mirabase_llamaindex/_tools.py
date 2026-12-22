from __future__ import annotations

import json
from collections.abc import Sequence
from typing import Any, Literal

from llama_index.core.tools import FunctionTool
from mirabase import Mirabase
from pydantic import BaseModel, ConfigDict, Field, create_model

from ._shared import ToolName, ToolSpec, tool_specs

_TYPES: dict[str, type] = {"string": str, "integer": int, "boolean": bool}


def _args_model(spec: ToolSpec) -> type[BaseModel]:
    """The tool spec's JSON Schema, as the Pydantic model LlamaIndex exposes to the agent."""
    fields: dict[str, Any] = {}
    for name, schema in spec.input_schema["properties"].items():
        types = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        base = _TYPES[next(kind for kind in types if kind != "null")]
        description = schema.get("description")
        if "null" in types:
            fields[name] = (
                base | None,
                Field(default=None, description=description, ge=schema.get("minimum"), le=schema.get("maximum")),
            )
        else:
            fields[name] = (base, Field(description=description))
    model_name = "".join(part.capitalize() for part in spec.name.split("_")) + "Input"
    return create_model(model_name, __config__=ConfigDict(extra="forbid"), **fields)


def _tool(spec: ToolSpec) -> FunctionTool:
    model = _args_model(spec)

    def run(**kwargs: Any) -> str:
        # LlamaIndex shows the schema to the model but does not check the arguments against it. Without this check, a
        # write call that leaves out `content` would replace the file with an empty one.
        return json.dumps(spec.run(model.model_validate(kwargs).model_dump()), ensure_ascii=False)

    return FunctionTool.from_defaults(fn=run, name=spec.name, description=spec.description, fn_schema=model)


def mirabase_tools(
    client: Mirabase,
    *,
    spaces: Sequence[str] | Literal["all"] | None = None,
    branch: str | None = None,
    read_only: bool = False,
    include: Sequence[ToolName] | None = None,
    max_read_chars: int = 20_000,
    max_results: int = 10,
) -> list[FunctionTool]:
    """Build Mirabase search, answer, read, write and list tools for a LlamaIndex agent.

    Set ``branch`` to read and write files on a review branch. Set ``read_only`` to omit the write tool.
    """
    specs = tool_specs(
        client,
        spaces=spaces,
        branch=branch,
        read_only=read_only,
        include=include,
        max_read_chars=max_read_chars,
        max_results=max_results,
    )
    return [_tool(spec) for spec in specs]

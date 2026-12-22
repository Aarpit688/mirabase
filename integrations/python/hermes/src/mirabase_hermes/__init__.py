"""Mirabase as a memory provider for Hermes Agent: recall before a turn, save after it.

This folder is the Hermes plugin: installed as ``$HERMES_HOME/plugins/mirabase``, Hermes loads it once
``memory.provider: mirabase`` names it.
"""

from typing import Any

from ._provider import MirabaseMemoryProvider

__version__ = "0.11.8"

__all__ = ["MirabaseMemoryProvider", "__version__", "register"]


def register(ctx: Any) -> None:
    """Called by Hermes for each agent. The only place that knows how a provider is registered: Hermes marks this call
    as deprecated in favour of ``hermes_sdk``, which is still a beta and takes the same class."""
    ctx.register_memory_provider(MirabaseMemoryProvider())

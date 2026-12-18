"""Mirabase for Google's Agent Development Kit (ADK): a memory service and tools.

from google.adk.runners import Runner
from mirabase import Mirabase
from mirabase_google_adk import MirabaseMemoryService

runner = Runner(agent=agent, app_name="support", session_service=sessions,
                memory_service=MirabaseMemoryService(Mirabase()))
"""

from ._memory import MirabaseMemoryService, default_external_id
from ._tools import NOTHING_STORED, MirabaseTool, mirabase_tools

__version__ = "0.11.7"

__all__ = [
    "NOTHING_STORED",
    "MirabaseMemoryService",
    "MirabaseTool",
    "__version__",
    "default_external_id",
    "mirabase_tools",
]

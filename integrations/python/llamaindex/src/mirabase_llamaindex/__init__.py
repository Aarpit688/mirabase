"""Mirabase for LlamaIndex: a retriever (cited passages as nodes), a query engine that answers with citations, a
reader that loads Mirabase files as documents, long-term memory for agents, and tools for agents.

    from mirabase import Mirabase
    from mirabase_llamaindex import MirabaseQueryEngine

    response = MirabaseQueryEngine(client=Mirabase()).query("When do we ship?")
    print(response, [node.metadata["path"] for node in response.source_nodes])
"""

from ._memory import MirabaseMemory, MirabaseMemoryBlock, context_block
from ._query_engine import MirabaseQueryEngine
from ._reader import MirabaseReader
from ._retriever import MirabaseRetriever, node_of
from ._tools import mirabase_tools

__version__ = "0.11.8"

__all__ = [
    "MirabaseMemory",
    "MirabaseMemoryBlock",
    "MirabaseQueryEngine",
    "MirabaseReader",
    "MirabaseRetriever",
    "__version__",
    "context_block",
    "mirabase_tools",
    "node_of",
]

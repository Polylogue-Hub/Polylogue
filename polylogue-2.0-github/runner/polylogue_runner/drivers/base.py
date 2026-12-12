from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol


@dataclass(frozen=True)
class DriverInfo:
    name: str
    version: str | None
    available: bool
    capabilities: dict
    detail: str = ""


@dataclass(frozen=True)
class RunSpec:
    agent_run_id: str
    prompt: str
    model: str | None
    mode: str
    timeout_s: int
    tools: list[dict] = field(default_factory=list)
    tools_hint: str = ""
    continuity_hint: str = ""
    call_tool: Callable[[str, dict], tuple[bool, dict]] | None = None
    model_relay: dict | None = field(default=None, repr=False)


def tool_unavailable():
    return False, dict(code="unavailable", message="Shared memory is unavailable")


@dataclass(frozen=True)
class DriverOutcome:
    status: str
    final_message: str = ""
    usage: dict | None = None
    error: dict | None = None


class EventSink(Protocol):
    def emit(self, type: str, **payload) -> None: ...
    def delta(self, item_id: str, channel: str, text: str) -> None: ...


class RunHandle(Protocol):
    def wait(self, timeout: float | None = None) -> DriverOutcome | None: ...
    def interrupt(self) -> None: ...
    def kill(self) -> None: ...


class Driver(Protocol):
    name: str
    def probe(self) -> DriverInfo: ...
    def start(self, spec: RunSpec, cwd: Path, sink: EventSink) -> RunHandle: ...

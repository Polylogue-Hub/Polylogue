from dataclasses import dataclass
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

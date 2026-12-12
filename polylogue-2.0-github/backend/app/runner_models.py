"""Wire models for Runner protocol v1."""
import re
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

Short = Annotated[str, StringConstraints(min_length=1, max_length=200)]
Count = Annotated[int, Field(ge=0)]
RunPrompt = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=15000)]


class Wire(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Device(Wire):
    name: Short
    os: Short


class Capabilities(Wire):
    interrupt: bool
    approvals: bool
    resume: bool


class Driver(Wire):
    name: Short
    version: Short | None
    available: bool
    capabilities: Capabilities


# These two values end up in commands that members copy, so they are identifiers, not free text.
RemoteName = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")]
HandoffPath = Annotated[str, StringConstraints(pattern=r"^handoff/[0-9a-f]{8}/[0-9]{2,}[.]md$", max_length=400)]


class Remote(Wire):
    name: RemoteName
    id: Annotated[str, StringConstraints(min_length=1, max_length=400)]


class Workspace(Wire):
    id: Annotated[str, StringConstraints(pattern=r"^ws_[0-9a-f]{12}$")]
    name: Short
    default_branch: Short
    # Sent only by a Runner that saw "publish" in the hello response.
    remote: Remote | None = None


class Hello(Wire):
    protocol: int
    runner_version: Short
    device: Device
    drivers: list[Driver] = Field(max_length=32)
    workspaces: list[Workspace] = Field(max_length=128)
    slots: int = Field(ge=1, le=64)
    active_agent_run_ids: list[Short] = Field(max_length=64)
    features: list[Short] = Field(default_factory=list, max_length=16)


class Claim(Wire):
    wait_s: int = Field(ge=0, le=20)


class Tools(Wire):
    fencing_token: int


class ToolCall(Tools):
    name: str
    arguments: dict[str, object]


class Usage(Wire):
    input_tokens: Count
    output_tokens: Count
    cached_input_tokens: Count


class FileChange(Wire):
    path: Short
    change: Literal["add", "modify", "delete"]


class Item(Wire):
    id: Short
    kind: Literal["agent_message", "reasoning", "command", "file_change", "tool_call", "web_search", "other"]
    status: Literal["in_progress", "completed", "failed", "declined"]
    title: str = Field(max_length=8000)
    text: str | None = Field(default=None, max_length=8000)
    command: str | None = Field(default=None, max_length=8000)
    exit_code: int | None = None
    output_tail: str | None = Field(default=None, max_length=4000)
    files: list[FileChange] | None = None


class ClientEvent(Wire):
    client_seq: int = Field(ge=1)


class Started(ClientEvent):
    type: Literal["run.started"]
    driver: Short
    driver_version: Short | None
    model: Short | None
    base_sha: Short
    work_branch: Short


class ItemEvent(ClientEvent):
    type: Literal["item.started", "item.completed"]
    item: Item


class Resolution(Wire):
    id: Short
    kind: Short
    summary: str = Field(max_length=8000)
    decision: Literal["declined"]
    reason: Literal["policy"]


class RequestEvent(ClientEvent):
    type: Literal["request.resolved"]
    request: Resolution


class WarningEvent(ClientEvent):
    type: Literal["warning"]
    message: str = Field(max_length=8000)


class UsageEvent(ClientEvent):
    type: Literal["usage"]
    usage: Usage


class SteeredEvent(ClientEvent):
    type: Literal["run.steered"]
    steer_id: int = Field(ge=1)
    message: str = Field(max_length=8000)


class Delta(Wire):
    item_id: Short
    channel: Literal["text", "output"]
    text: str


class Batch(Wire):
    fencing_token: int
    events: list[Annotated[Started | ItemEvent | RequestEvent | WarningEvent | UsageEvent | SteeredEvent,
                           Field(discriminator="type")]] = Field(max_length=100)
    deltas: list[Delta] = Field(max_length=64)
    acked_steer_id: Count | None = None


class Result(Wire):
    base_sha: Short
    head_sha: Short
    work_branch: Short
    no_changes: bool
    commits: Count
    files_changed: Count
    additions: Count
    deletions: Count
    diff_preview: str = Field(max_length=20000)
    final_message: str = Field(max_length=30000)
    pushed: bool = False
    remote: RemoteName | None = None
    handoff_path: HandoffPath | None = None


class Failure(Wire):
    code: Literal["workspace_invalid", "base_ref_not_found", "branch_exists", "driver_unavailable",
                  "driver_failed", "usage_limit", "timeout", "protocol_error", "internal",
                  "remote_unavailable", "push_failed"]
    message: str = Field(max_length=8000)


class Complete(Wire):
    fencing_token: int
    last_client_seq: Count
    status: Literal["succeeded", "failed", "cancelled"]
    result: Result | None
    usage: Usage | None
    error: Failure | None


class Register(Wire):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class Create(Wire):
    runner_id: Short
    workspace_id: Short
    driver: Short
    model: Short | None = None
    prompt: RunPrompt
    base_ref: Short | None = None
    mode: Literal["workspace_write", "read_only"] = "workspace_write"
    timeout_s: int = Field(default=1800, ge=60, le=7200)
    client_id: Short | None = None
    # Continue the task of an earlier, pushed run on its branch.
    continue_from: Short | None = None


class RunnerAgent(Wire):
    name: str
    role: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    runner_id: Short
    workspace_id: Short
    driver: Short
    model: Short | None = None
    borrow_model_id: Short | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, name):
        if not re.fullmatch(r"[^\s@]{1,16}", name):
            raise ValueError("Expected 1–16 characters, without whitespace or @")
        return name


class RunnerAgentRun(Wire):
    prompt: RunPrompt
    continue_from: Short | None = None
    client_id: Short | None = None


class Steer(Wire):
    message: RunPrompt

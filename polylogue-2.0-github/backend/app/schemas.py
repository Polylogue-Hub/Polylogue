from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator


Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2)]
Mode = Literal["round", "pipe", "cross", "debate"]
Duty = Literal["speaker", "summarizer", "planner", "executor", "reviewer", "answerer", "judge", "pro", "con"]
Cost = Annotated[Decimal, Field(ge=0, allow_inf_nan=False)]
Temperature = Annotated[float, Field(ge=0, le=1)]
MaxChars = Annotated[int, Field(gt=0)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RegisterInput(Input):
    invite_code: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)]
    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    password: str
    confirm_password: str | None = None


class Login(Input):
    # Supports both new (username + password) and legacy (invite_code + name) login.
    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)] | None = None
    password: str | None = None
    invite_code: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)] | None = None
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)] | None = None


class MigrateAccountInput(Input):
    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    password: str
    confirm_password: str | None = None
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)] | None = None


class ProfilePatch(Input):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


class ChangePasswordInput(Input):
    current_password: str
    new_password: str
    confirm_password: str | None = None


class ResetPasswordInput(Input):
    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)] | None = None
    reset_code: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    new_password: str
    confirm_password: str | None = None


InviteTtl = Annotated[int, Field(strict=True, ge=1, le=3650)] | None
InviteMaxUses = Annotated[int, Field(strict=True, ge=1, le=100000)] | None


class InviteLifetime(Input):
    ttl_days: InviteTtl = 7


class InviteInput(InviteLifetime):
    note: str = ""
    max_uses: InviteMaxUses = 1


class InvitePatch(Input):
    ttl_days: InviteTtl = None
    note: str = ""
    max_uses: InviteMaxUses = None


class ReauthInput(Input):
    confirm_password: str | None = None
    passkey_assertion: dict | None = None


class RoleChangeInput(ReauthInput):
    role: Literal["admin", "member"]


class OwnerTransferInput(ReauthInput):
    target_user_id: Annotated[str, StringConstraints(min_length=1, max_length=100)]


class DeleteUserInput(ReauthInput):
    pass


class UserBudgetPatch(Input):
    monthly_limit_cny: Annotated[float, Field(ge=0, le=1_000_000)] | None = None


class TeamBudgetPatch(Input):
    team_budget_cny: Annotated[float, Field(ge=0, le=10_000_000)] | None = None
    per_user_limit_cny: Annotated[float, Field(ge=0, le=1_000_000)] | None = None


class GlobalSettingsPatch(ReauthInput):
    default_model: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    egress_whitelist: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]] | None = None
    compliance_strict: bool | None = None
    high_cost_modes_enabled: bool | None = None


class MemberInput(Input):
    name: Text
    short: Short
    color: Text
    model: Text
    role: str
    system_prompt: str
    temperature: Temperature
    max_chars: MaxChars | None
    monthly_budget_cny: Cost | None
    can_mention: bool
    can_run_code: bool = False


class MemberPatch(Input):
    name: Text | None = None
    short: Short | None = None
    color: Text | None = None
    model: Text | None = None
    role: str | None = None
    system_prompt: str | None = None
    temperature: Temperature | None = None
    max_chars: MaxChars | None = None
    monthly_budget_cny: Cost | None = None
    can_mention: bool | None = None
    can_run_code: bool | None = None

    @model_validator(mode="after")
    def check_nulls(self):
        for key in self.model_fields_set - {"max_chars", "monthly_budget_cny"}:
            if getattr(self, key) is None:
                raise ValueError(f"{key} 不能为空")
        return self


class RoomInput(Input):
    topic: Text
    title: str | None = None
    mode: Mode
    ai_member_ids: list[Text]
    human_user_ids: list[Text]
    duties: dict[str, Duty] = Field(default_factory=dict)
    rounds: Annotated[int, Field(ge=1, le=6)]
    budget_cny: Cost
    auto_start: bool


class Hello(Input):
    type: Literal["hello"]
    last_seq: Annotated[int, Field(ge=0, strict=True)]


class Say(Input):
    type: Literal["say"]
    content: Annotated[str, Field(min_length=1)]
    mentions: list[Text]
    client_id: str


class Steer(Input):
    type: Literal["steer"]
    content: Annotated[str, Field(min_length=1)]


class RunFile(Input):
    path: str
    content: str


class RunInput(Input):
    language: Literal["python", "node", "html"]
    files: list[RunFile]
    test: str | None = None

    @field_validator("test")
    @classmethod
    def omit_blank_test(cls, test):
        return test if test and test.strip() else None


class RunEvent(RunInput):
    type: Literal["run"]
    reply_to: str | None = None


class Action(Input):
    type: Literal["start", "pause", "resume", "interrupt", "skip"]

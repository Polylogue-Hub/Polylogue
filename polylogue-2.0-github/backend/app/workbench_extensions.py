from io import BytesIO
from pathlib import PurePosixPath
import re
import stat
from urllib.parse import quote, urlsplit
from urllib.request import Request, build_opener
from zipfile import BadZipFile, ZipFile

import yaml

from .auth import ApiError
from .workbench_billing import NoRedirect


UPLOAD_SIZE = 10 * 1024 * 1024
WINDOWS_DEVICE = re.compile(r"(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?\Z", re.I)
BUILTINS = {
    "ext_memory": ("共享记忆", "从房间共享记忆与成员长期偏好中检索架构约定与历史决策。", []),
}


def builtin(owner, ident):
    name, description, permissions = BUILTINS[ident]
    return dict(id=ident, kind="builtin", name=name, description=description,
                version="2.0", source="Polylogue", scope="team", enabled=True, agent_ids=[],
                tools=["memory.recall", "memory.export"], status="ok", error=None,
                permissions=permissions, created_at="", _owner_id=owner)


def parse_skill(text):
    sections = re.split(r"(?m)^---[ \t]*\r?$", text.removeprefix("\ufeff"), maxsplit=2)
    if len(sections) != 3 or sections[0].strip() or len(sections[1]) > 16000:
        raise ApiError(400, "invalid_skill", "SKILL.md 必须包含 YAML 头部")
    try:
        fields = yaml.safe_load(sections[1])
    except yaml.YAMLError:
        raise ApiError(400, "invalid_skill", "SKILL.md 的 YAML 头部无效") from None
    if not isinstance(fields, dict) or any(not isinstance(fields.get(k), str) or not fields[k].strip()
                                           for k in ("name", "description")):
        raise ApiError(400, "invalid_skill", "技能需要 name 和 description")
    content = sections[2].strip()
    if not content:
        raise ApiError(400, "invalid_skill", "技能正文不能为空")
    return dict(name=fields["name"].strip()[:100], description=fields["description"].strip()[:1000],
                version=str(fields["version"])[:40] if isinstance(fields.get("version"), (str, int, float)) else None,
                _instruction=content[:24000])


def decode_skill(data):
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ApiError(400, "invalid_skill", "SKILL.md 必须使用 UTF-8") from None


def uploaded_skill(name, data):
    path = PurePosixPath(name)
    if path.suffix.lower() == ".md":
        return parse_skill(decode_skill(data)), []
    if path.suffix.lower() != ".zip":
        raise ApiError(400, "invalid_skill", "请选择 .md 或 .zip 技能文件")
    try:
        with ZipFile(BytesIO(data)) as archive:
            entries = archive.infolist()
            if len(entries) > 500 or sum(item.file_size for item in entries) > UPLOAD_SIZE:
                raise ApiError(413, "skill_archive_limit", "技能包最多 500 个文件，解包后不得超过 10 MiB")
            manifests = []
            shell = False
            seen = set()
            for entry in entries:
                path = PurePosixPath(entry.filename)
                if (not path.parts or path.is_absolute() or path.as_posix() != entry.filename.rstrip("/")
                        or any(part == ".." or part.endswith((".", " ")) or WINDOWS_DEVICE.fullmatch(part)
                               or re.search(r'[\\:<>"|?*\x00-\x1f]', part) for part in path.parts)
                        or stat.S_ISLNK(entry.external_attr >> 16) or path.as_posix().casefold() in seen):
                    raise ApiError(400, "invalid_skill", "技能包包含不安全的路径")
                seen.add(path.as_posix().casefold())
                if not entry.is_dir() and path.name.lower() == "skill.md":
                    manifests.append(entry)
                shell |= path.suffix.lower() in {".sh", ".ps1", ".cmd", ".bat", ".py", ".js", ".exe"}
            if len(manifests) != 1 or manifests[0].file_size > 128 * 1024:
                raise ApiError(400, "invalid_skill", "技能包必须包含一份小于 128 KiB 的 SKILL.md")
            return parse_skill(decode_skill(archive.read(manifests[0]))), ["shell"] if shell else []
    except (BadZipFile, OSError, RuntimeError):
        raise ApiError(400, "invalid_skill", "无法打开技能压缩包") from None


def github_skill(url):
    try:
        parsed = urlsplit(url)
    except ValueError:
        raise ApiError(400, "invalid_skill_url", "只接受 GitHub 仓库或 SKILL.md 文件链接") from None
    parts = parsed.path.strip("/").split("/")
    if (parsed.scheme != "https" or parsed.netloc != "github.com" or parsed.query or parsed.fragment
            or len(parts) < 2 or any(not re.fullmatch(r"[A-Za-z0-9_.-]+", part) or part in {".", ".."} for part in parts)):
        raise ApiError(400, "invalid_skill_url", "只接受 GitHub 仓库或 SKILL.md 文件链接")
    if len(parts) == 2:
        paths = [parts + [branch, "SKILL.md"] for branch in ("main", "master")]
    elif len(parts) >= 5 and parts[2] == "blob" and parts[-1].lower() == "skill.md":
        paths = [parts[:2] + parts[3:]]
    else:
        raise ApiError(400, "invalid_skill_url", "请提供仓库根地址或 SKILL.md 文件链接")
    for path in paths:
        raw_url = "https://raw.githubusercontent.com/" + "/".join(map(quote, path))
        try:
            with build_opener(NoRedirect()).open(Request(raw_url), timeout=6) as response:
                raw = response.read(128 * 1024 + 1)
            if len(raw) <= 128 * 1024:
                return parse_skill(decode_skill(raw))
        except OSError:
            continue
    raise ApiError(400, "skill_download_failed", "无法从 GitHub 读取 SKILL.md")


def assigned_skills(state, agent):
    return [item for item in state.db.list("wb_extensions") if item["kind"] == "skill" and item["enabled"]
            and item["_owner_id"] == agent["owner_id"]
            and agent["id"] in item["agent_ids"]]


def skill_instructions(skills, query):
    words = set(re.findall(r"[a-z0-9]+|[\u3400-\u9fff]", query.casefold()))
    skills.sort(key=lambda item: sum(word in item["description"].casefold() for word in words), reverse=True)
    return "\n\n".join(f"【技能：{item['name']}】\n{item['_instruction'][:4000]}" for item in skills[:2])

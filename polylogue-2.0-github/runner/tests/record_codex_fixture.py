"""Record a real Codex success against a disposable repository."""
import argparse
import getpass
import json
from pathlib import Path
import platform
import re
from tempfile import TemporaryDirectory
from unittest.mock import patch

from polylogue_runner.config import Config, ensure_runner_directory
from polylogue_runner.drivers import codex
from polylogue_runner.drivers.base import RunSpec
from polylogue_runner.protocol import Buffer
from polylogue_runner.workspace import Workspaces, git


MARKER = "Runner fixture verified."
DELTAS = {"item/agentMessage/delta", "item/commandExecution/outputDelta"}
ITEM_KEYS = {
    "userMessage": {"content"},
    "agentMessage": {"text", "phase"},
    "reasoning": {"summary"},
    "commandExecution": {"status", "command", "exitCode", "aggregatedOutput"},
    "fileChange": {"status", "changes"},
}


def redact_frame(frame, sink, ident):
    """Keep only the fields the driver reads. Delta text is cleaned later, per item."""
    if "result" in frame and frame.get("id") == 1:
        return {"id": 1, "result": {key: value for key, value in frame["result"].items()
                                    if key in {"platformFamily", "platformOs"}}}
    if "result" in frame and frame.get("id") == 2:
        result = frame["result"]
        return {"id": 2, "result": {"thread": {"id": ident(result["thread"]["id"])},
                                    "sandbox": {"type": result["sandbox"]["type"]},
                                    "approvalPolicy": result["approvalPolicy"]}}
    if "result" in frame and frame.get("id") == 3:
        turn = frame["result"]["turn"]
        return {"id": 3, "result": {"turn": {"id": ident(turn["id"]), "status": turn["status"], "items": []}}}
    method = frame.get("method")
    params = frame.get("params", {})
    if method in {"turn/started", "turn/completed"}:
        turn = params["turn"]
        safe = {"threadId": ident(params["threadId"]),
                "turn": {"id": ident(turn["id"]), "status": turn["status"], "items": []}}
    elif method in {"item/started", "item/completed"}:
        item = params["item"]
        if item["type"] not in ITEM_KEYS:
            return None
        safe = {"threadId": ident(params["threadId"]), "turnId": ident(params["turnId"]),
                "item": {"type": item["type"], "id": ident(item["id"]),
                         **{key: value for key, value in item.items() if key in ITEM_KEYS[item["type"]]}}}
    elif method in DELTAS:
        return {"method": method, "params": {"threadId": ident(params["threadId"]), "turnId": ident(params["turnId"]),
                                             "itemId": ident(params["itemId"]), "delta": params["delta"]}}
    elif method == "thread/tokenUsage/updated":
        safe = {"threadId": ident(params["threadId"]), "turnId": ident(params["turnId"]),
                "tokenUsage": params["tokenUsage"]}
    else:
        return None
    return {"method": method, "params": sink.clean(safe)}


def delta_text(recording):
    joined = {}
    for frame in recording:
        if frame.get("method") in DELTAS:
            key = frame["method"], frame["params"]["itemId"]
            joined[key] = joined.get(key, "") + frame["params"]["delta"]
    return joined


def clean_deltas(recording, sink):
    """A path can be split across fragments. Replay such a stream as one cleaned delta."""
    merged = {key: sink.clean(text) for key, text in delta_text(recording).items() if sink.clean(text) != text}
    output = []
    for frame in recording:
        key = frame.get("method"), frame.get("params", {}).get("itemId")
        if key in merged:
            if merged[key] is None:
                continue
            frame = {"method": key[0], "params": dict(frame["params"], delta=merged[key])}
            merged[key] = None
        output.append(frame)
    return output


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)


def leak(recording):
    """Name what still identifies this device or account, or return None."""
    text = "\n".join([*strings(recording), *delta_text(recording).values()])
    if re.search(r"(?i)(?:\b[a-z]:[\\/]|bearer\s|sk-[a-z0-9-]{10})", text):
        return "local path or credential pattern"
    for name in {Path.home().name, getpass.getuser(), platform.node()}:
        if name and name.lower() in text.lower():
            return "user or machine name"
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--timeout", type=int, default=300)
    parser.add_argument("--require-file-change", action="store_true",
                        help="refuse to save unless Codex reported a fileChange item for README.md")
    args = parser.parse_args()
    if args.output.exists():
        raise SystemExit(f"{args.output} already exists")
    with TemporaryDirectory(prefix="runner-fixture-") as folder:
        root = Path(folder).resolve()
        ensure_runner_directory(root)
        repo = root / "repo"
        repo.mkdir()
        git(repo, "init", "-b", "main")
        (repo / "README.md").write_text("# Fixture\n", encoding="utf8")
        git(repo, "add", "README.md")
        git(repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "fixture")
        cfg = Config(root / "runner")
        ident = "arun_" + "f" * 32
        workspace = Workspaces(cfg)
        tree = workspace.prepare(dict(id=ident, workspace_id=cfg.add(repo, "fixture", "main"),
                                      base_ref="main", work_branch="polylogue/arun/ffffffff"))
        sink = Buffer("", tree.path)
        ids, recording = {}, []
        read_frames = codex.frames

        def capture(stream):
            for frame in read_frames(stream):
                safe = redact_frame(frame, sink, lambda value: ids.setdefault(value, f"fixture-{len(ids)+1}"))
                if safe:
                    recording.append(safe)
                yield frame

        spec = RunSpec(ident, f"Append the exact line '{MARKER}' to the end of README.md, "
                       "then give a short confirmation.", args.model, "workspace_write", args.timeout)
        driver = codex.CodexDriver()
        with patch.object(codex, "frames", capture):
            handle = driver.start(spec, tree.path, sink)
            outcome = handle.wait(spec.timeout_s)
            if outcome is None:
                handle.kill()
                raise SystemExit("Codex timed out while recording")

        if outcome.status != "completed":
            error = sink.clean((outcome.error or {}).get("message", outcome.status))
            raise SystemExit(f"Codex did not complete: {error}")
        result = workspace.finalize(tree, outcome.final_message)
        # Line endings depend on the shell Codex used and on core.autocrlf; the committed line is what counts.
        if result["no_changes"] or MARKER not in git(repo, "show", result["head_sha"] + ":README.md").stdout.splitlines():
            raise SystemExit("Expected README change was not committed")
        recording = clean_deltas(recording, sink)
        changes = [frame["params"]["item"] for frame in recording if frame.get("method") == "item/completed"
                   and frame["params"]["item"]["type"] == "fileChange"]
        observed = any({"path": "README.md", "change": "modify"} in codex.item_view(item, False, tree.path)["files"]
                       for item in changes)
        if args.require_file_change and not observed:
            raise SystemExit("No observed fileChange for README.md")
        found = leak(recording)
        if found:
            raise SystemExit(f"Recording not saved: it contains a {found}")
        with args.output.open("x", encoding="utf8", newline="\n") as output:
            output.writelines(json.dumps(frame, ensure_ascii=False) + "\n" for frame in recording)
        print(f"Recorded {len(recording)} frames from Codex {driver.probe().version}; "
              f"README committed at {result['head_sha']}; fileChange observed: {'yes' if observed else 'no'}")


if __name__ == "__main__":
    main()

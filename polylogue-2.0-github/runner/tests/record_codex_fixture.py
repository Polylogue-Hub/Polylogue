"""Record a real Codex success against a disposable repository."""
import argparse
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from unittest.mock import patch

from polylogue_runner.config import Config, ensure_runner_directory
from polylogue_runner.drivers import codex
from polylogue_runner.drivers.base import RunSpec
from polylogue_runner.protocol import Buffer
from polylogue_runner.workspace import Workspaces, git


def redact_frame(frame, sink, thread_ids):
    if frame.get("id") == 1 and "result" in frame:
        return {"id": 1, "result": {key: value for key, value in frame["result"].items()
                                    if key in {"platformFamily", "platformOs"}}}
    if frame.get("id") == 2 and "result" in frame:
        result = frame["result"]
        return {"id": 2, "result": {"thread": {"id": thread_ids(result["thread"]["id"])},
                                    "sandbox": {"type": result["sandbox"]["type"]},
                                    "approvalPolicy": result["approvalPolicy"]}}
    method = frame.get("method")
    params = frame.get("params", {})
    if method in {"turn/started", "turn/completed"}:
        turn = params["turn"]
        safe = {"threadId": thread_ids(params["threadId"]),
                "turn": {"id": thread_ids(turn["id"]), "status": turn["status"], "items": []}}
    elif method in {"item/started", "item/completed"}:
        item = params["item"]
        if item["type"] not in {"fileChange", "commandExecution", "agentMessage", "reasoning"}:
            return None
        keys = {"type", "id", "status", "text", "summary", "changes", "command", "exitCode", "aggregatedOutput"}
        safe = {"threadId": thread_ids(params["threadId"]), "turnId": thread_ids(params["turnId"]),
                "item": {key: value for key, value in item.items() if key in keys}}
        safe["item"]["id"] = thread_ids(item["id"])
    else:
        return None
    return {"method": method, "params": sink.clean(safe)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    marker = "Runner fixture verified."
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

        spec = RunSpec(ident, f"Use apply_patch to append the exact line '{marker}' to README.md. "
                       "Use a relative path, do not use PowerShell to write the file, and then give a short confirmation.",
                       args.model, "workspace_write", 120)
        with patch.object(codex, "frames", capture):
            handle = codex.CodexDriver().start(spec, tree.path, sink)
            outcome = handle.wait(spec.timeout_s)
            if outcome is None:
                handle.kill()
                raise SystemExit("Codex timed out while recording")

        if outcome.status != "completed":
            error = sink.clean((outcome.error or {}).get("message", outcome.status))
            raise SystemExit(f"Codex did not complete: {error}")
        result = workspace.finalize(tree, outcome.final_message)
        contents = git(repo, "show", result["head_sha"] + ":README.md").stdout
        if contents != "# Fixture\n" + marker + "\n":
            raise SystemExit("Expected README change was not committed")
        changes = [frame["params"]["item"] for frame in recording if frame.get("method") == "item/completed"
                   and frame["params"]["item"]["type"] == "fileChange"]
        if not any({"path": "README.md", "change": "modify"} in codex.item_view(item, False, tree.path)["files"]
                   for item in changes):
            raise SystemExit("No observed fileChange for README.md. Retry the model with apply_patch.")
        serialized = "".join(json.dumps(frame, ensure_ascii=False) + "\n" for frame in recording)
        if re.search(r"(?i)(?:[a-z]:[\\/]|bearer\s|sk-[a-z0-9-]{10})", serialized):
            raise SystemExit("Review the recording before saving: unexpected local path or credential pattern")
        with args.output.open("x", encoding="utf8", newline="\n") as output:
            output.write(serialized)
        print(f"Recorded {len(recording)} frames; README committed at {result['head_sha']}")


if __name__ == "__main__":
    main()

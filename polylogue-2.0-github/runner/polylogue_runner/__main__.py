import argparse
import getpass
import os
from pathlib import Path
import sys

from .client import Client, RemoteError
from .config import Config, server_url
from .drivers.mock import MockDriver


def main(argv=None):
    parser = argparse.ArgumentParser(prog="polylogue_runner")
    commands = parser.add_subparsers(dest="command", required=True)
    login = commands.add_parser("login")
    login.add_argument("--server", required=True)
    login.add_argument("--local-http", action="store_true")
    add = commands.add_parser("workspace").add_subparsers(dest="action", required=True).add_parser("add")
    add.add_argument("repo", type=Path)
    add.add_argument("--name")
    commands.add_parser("doctor")
    run = commands.add_parser("run")
    run.add_argument("--once", action="store_true")
    run.add_argument("--enable-mock", action="store_true")
    run.add_argument("--slots", type=int, default=int(os.environ.get("POLYLOGUE_RUNNER_SLOTS", "1")))
    args = parser.parse_args(argv)
    config = Config()
    if args.command == "login":
        url = server_url(args.server, args.local_http)
        token = getpass.getpass("Runner token: ").strip()
        if not token or "." not in token:
            parser.error("Expected a device token")
        config.data.update(server=url, token=token, local_http=args.local_http)
        config.save()
        return
    from .workspace import git, repository
    if args.command == "workspace":
        repo = repository(args.repo)
        branch = git(repo, "symbolic-ref", "--short", "-q", "HEAD", check=False).stdout.strip() or "main"
        print(config.add(repo, args.name, branch))
        return
    from .drivers.codex import CodexDriver
    from .supervisor import Supervisor
    drivers = [CodexDriver()]
    if getattr(args, "enable_mock", False):
        drivers.append(MockDriver())
    if args.command == "doctor":
        print(f"Runner home: {config.home}")
        print(git(Path.cwd(), "--version").stdout.strip())
        for driver in drivers:
            card = driver.probe()
            print(card.name, card.version or card.detail)
        from .workspace import Workspaces
        for saved in config.data["workspaces"].values():
            state = Workspaces(config).remote_status(saved)
            if state is None:
                print(f"workspace {saved['name']}: no origin remote; results stay on this machine")
            else:
                print(f"workspace {saved['name']}: origin " + ("reachable" if state[0] else "NOT reachable") + f" ({state[1]})")
        import platform
        client = Client(config.data)
        # Unsupported protocol authenticates but cannot mutate a device or claim a job.
        try:
            client.post("hello", dict(protocol=0, runner_version="doctor", device=dict(name="doctor", os=platform.system()),
                                     drivers=[], workspaces=[], slots=1, active_agent_run_ids=[]))
        except RemoteError as exc:
            if (exc.status, exc.code) != (409, "protocol_unsupported"):
                raise
            print("Server reachable; device token accepted")
        return
    Supervisor(config, Client(config.data), drivers, slots=args.slots).run(args.once)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, RuntimeError, RemoteError) as exc:
        sys.exit(str(exc))

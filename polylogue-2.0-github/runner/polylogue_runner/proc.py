import os
from pathlib import Path
import shutil
import signal
import subprocess


def environment():
    return {k: v for k, v in os.environ.items() if not k.upper().startswith(("POLYLOGUE_", "GIT_"))}


def executable(name):
    path = shutil.which(name)
    if not path:
        raise FileNotFoundError(name)
    return str(Path(path).absolute())


def launch(args, cwd):
    options = (dict(creationflags=subprocess.CREATE_NEW_PROCESS_GROUP) if os.name == "nt"
               else dict(start_new_session=True))
    return subprocess.Popen([executable(args[0]), *args[1:]], cwd=cwd, env=environment(),
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **options)


def kill_tree(process):
    if os.name == "nt":
        if process.poll() is None:
            subprocess.run([executable("taskkill"), "/PID", str(process.pid), "/T", "/F"],
                           env=environment(), capture_output=True, timeout=10)
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)

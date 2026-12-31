"""Launch bundled Lua and verify the DAP adapter with a real breakpoint."""
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
from threading import Timer


def run(proc, file, port, runtime, children):
    seq = 0

    def request(command, **args):
        nonlocal seq
        seq += 1
        payload = json.dumps(dict(seq=seq, type="request", command=command, arguments=args)).encode()
        proc.stdin.write(f"Content-Length: {len(payload)}\r\n\r\n".encode()+payload)
        proc.stdin.flush()

    def wait(name):
        while True:
            line = proc.stdout.readline()
            if not line:
                raise RuntimeError("DAP stopped or timed out waiting for "+name)
            length = int(line.split(b":")[1])
            assert proc.stdout.readline() == b"\r\n"
            msg = json.loads(proc.stdout.read(length))

            if msg.get("event") == "terminated" and name != "terminated":
                raise RuntimeError("Lua stopped while waiting for "+name)
            if msg.get("event") == "output" and msg["body"]["category"] == "stderr":
                print(msg["body"]["output"])
            if msg.get("success") is False:
                raise RuntimeError(msg)
            if msg.get("command") == name or msg.get("event") == name:
                return msg.get("body", {})

    request("initialize", adapterID="LuaHelper-Debug", linesStartAt1=True, columnsStartAt1=True,
            pathFormat="path")
    wait("initialize")
    version = os.getenv("TEST_LUA", "5.4")
    attach = os.getenv("TEST_ATTACH") == "1"
    request("attach" if attach else "launch", program=None if attach else str(file),
            cwd=str(file.parent), stopOnEntry=False, connectionPort=port, luaVersion=version)
    wait("initialized")
    request("setBreakpoints", source=dict(path=str(file)), breakpoints=[dict(line=2)])
    request("configurationDone")
    if attach:
        wait("configurationDone")
        lib = runtime / "debugger"
        exe_dir = lib / "luasocket/win/x64" / ("lua"+version)
        env = dict(os.environ, LUA_PATH=str(lib / "?.lua")+";;", LUA_CPATH=str(exe_dir / "?.dll")+";;")
        exe = exe_dir / ("lua"+version.replace(".", "")+".exe")
        children.append(subprocess.Popen([exe, "-e", f"require('LuaPanda').start('127.0.0.1',{port})",
                                          file], cwd=file.parent, env=env))
    thread = wait("stopped")["threadId"]
    request("stackTrace", threadId=thread)
    frame = wait("stackTrace")["stackFrames"][0]
    assert frame["line"] == 2 and isinstance(frame["id"], int)
    request("scopes", frameId=frame["id"])
    scopes = wait("scopes")["scopes"]
    request("variables", variablesReference=scopes[0]["variablesReference"])
    variables = wait("variables")["variables"]
    assert any(v["name"] == "score" and "42" in v["value"] for v in variables), variables
    request("evaluate", expression="score", frameId=frame["id"], context="watch")
    assert "42" in wait("evaluate")["result"]
    request("next", threadId=thread)
    wait("stopped")
    request("stackTrace", threadId=thread)
    assert wait("stackTrace")["stackFrames"][0]["line"] == 3
    request("continue", threadId=thread)
    wait("terminated")
    print("DAP", version, "attach" if attach else "launch", "breakpoint, stack, variables, watch, step and continue OK")


if __name__ == "__main__":
    manifest = Path(os.environ["APPDATA"]) / "winc/plugins/luahelper.winc/plugin.json"
    adapter = json.loads(manifest.read_text("utf-8"))["contributes"]["debuggers"][0]
    with tempfile.TemporaryDirectory() as tmp:
        file = Path(tmp) / "main.lua"
        file.write_text("local score = 42\nscore = score + 1\nprint(score)\n", "utf-8")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        with subprocess.Popen([adapter["command"], *adapter["args"]], cwd=tmp,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
            children = []
            timer = Timer(10, proc.kill)
            timer.start()
            try:
                run(proc, file, port, Path(adapter["args"][0]).parent, children)
            finally:
                for child in children:
                    if child.poll() is None:
                        child.kill()
                    child.wait()
                timer.cancel()
                proc.stdin.close()
                proc.wait(timeout=4)

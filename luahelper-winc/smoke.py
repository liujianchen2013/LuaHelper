"""Exercise the installed manifest against a disposable Lua workspace."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
from threading import Timer


def test(proc, folder, options):
    path = folder / "main.lua"
    doc = {"uri": path.as_uri()}
    source = path.read_text("utf-8")

    def send(**message):
        data = json.dumps(dict(jsonrpc="2.0", **message)).encode()
        proc.stdin.write(f"Content-Length: {len(data)}\r\n\r\n".encode() + data)
        proc.stdin.flush()

    def receive():
        headers = {}
        while True:
            line = proc.stdout.readline()
            if not line:
                raise RuntimeError("Server stopped or timed out")
            if not line.strip():
                break
            name, value = line.split(b":", 1)
            headers[name.lower()] = value
        return json.loads(proc.stdout.read(int(headers[b"content-length"])))

    def wait(key, value):
        while True:
            msg = receive()
            if msg.get(key) == value and (key != "id" or "method" not in msg):
                if "error" in msg:
                    raise RuntimeError(msg["error"])
                return msg
            if "method" in msg and "id" in msg:
                send(id=msg["id"], result=None)

    send(id=0, method="initialize", params=dict(workDoneToken="test",
        rootUri=folder.as_uri(), processId=os.getpid(),
        capabilities={}, initializationOptions=options,
        workspaceFolders=[dict(uri=folder.as_uri(), name="sample")]))
    assert wait("method", "$/progress")["params"]["value"]["kind"] == "begin"
    assert wait("method", "$/progress")["params"]["value"]["kind"] == "end"
    caps = wait("id", 0)["result"]["capabilities"]
    legend = caps["semanticTokensProvider"]["legend"]["tokenTypes"]
    send(method="initialized", params={})
    send(method="textDocument/didOpen", params=dict(
        textDocument=dict(doc, languageId="lua", version=1, text=source)))
    for num, action, col in [(2, "definition", 4), (3, "completion", 5)]:
        send(id=num, method="textDocument/" + action, params=dict(
            textDocument=doc, position=dict(line=1, character=col)))
        result = wait("id", num)["result"]
        if action == "definition":
            loc = result[0] if isinstance(result, list) else result
            assert loc and loc["range"]["start"]["line"] == 0, result
        else:
            items = result if isinstance(result, list) else result["items"]
            assert any("sampleFunc" in i["label"] for i in items), str(items)[:200]
        print(action, "OK")
    for request, action, extra in [
        (10, "hover", {}), (11, "references", {"context": {"includeDeclaration": True}}),
        (12, "rename", {"newName": "renamedFunc"}), (13, "documentSymbol", {})]:
        params = dict(textDocument=doc, **extra)
        if action != "documentSymbol":
            params["position"] = dict(line=1, character=4)
        send(id=request, method="textDocument/"+action, params=params)
        result = wait("id",request)["result"]
        assert result, action
        if action == "rename":
            assert "renamedFunc" in str(result)
        print(action,"OK")
    send(id=4, method="textDocument/semanticTokens/full", params=dict(textDocument=doc))
    data = wait("id", 4)["result"]["data"]
    line = col = 0
    tokens = []
    for ix in range(0, len(data), 5):
        delta, offset, size, kind, flags = data[ix:ix+5]
        line += delta
        col = offset if delta else col+offset
        tokens.append((source.splitlines()[line][col:col+size], legend[kind], flags))
    assert {("Player", "type", 0), ("GameConfig", "variable", 1),
            ("GetPlayerInfo", "function", 1)}.issubset(tokens), tokens
    print("TextMate and semantic tokens OK")
    for request, action in enumerate(("formatting", "rangeFormatting"), 5):
        params = dict(textDocument=doc, options=dict(tabSize=4, insertSpaces=True))
        if action == "rangeFormatting":
            params["range"] = {"start":dict(line=3,character=0),"end":dict(line=4,character=0)}
        send(id=request,method="textDocument/"+action,params=params)
        edits = wait("id",request)["result"]
        assert edits and "GameConfig = " in edits[0]["newText"], edits
        print(action, "OK")
    send(id=7,method="textDocument/foldingRange",params=dict(textDocument=doc))
    assert wait("id",7)["result"] == [dict(startLine=5, endLine=7, kind="region")]
    send(id=8,method="textDocument/onTypeFormatting",params=dict(
        textDocument=doc,position=dict(line=3,character=0),ch="\n",options={}))
    assert wait("id",8)["result"][0]["newText"] == "---@"
    print("folding and annotation continuation OK")
    pos = dict(line=6,character=0)
    send(method="textDocument/didChange", params=dict(textDocument=dict(doc,version=2),
        contentChanges=[dict(range=dict(start=pos,end=pos),text="-- edited ")]))
    send(id=9,method="textDocument/semanticTokens/full",params=dict(textDocument=doc))
    assert wait("id",9)["result"]["data"] != data
    print("incremental edit OK")
    send(method="textDocument/didChange", params=dict(
        textDocument=dict(doc, version=3), contentChanges=[dict(text=source+"local =\n")]))
    while True:
        report = wait("method", "textDocument/publishDiagnostics")["params"]
        if any(d["range"]["start"]["line"] == len(source.splitlines()) for d in report["diagnostics"]):
            print("diagnostics OK")
            break


if __name__ == "__main__":
    manifest = Path(os.environ["APPDATA"]) / "winc/plugins/luahelper.winc/plugin.json"
    contributes = json.loads(manifest.read_text("utf-8"))["contributes"]
    server = contributes["languageServers"][0]
    defaults = {s["key"]:str(s["default"]).lower() if isinstance(s["default"],bool)
                else str(s["default"]) for s in contributes["settings"]}
    for index, arg in enumerate(server["args"]):
        for key, value in defaults.items():
            arg = arg.replace("${setting:"+key+"}",value)
        server["args"][index] = arg
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        for command in contributes["commands"]:
            op = command["args"][1]
            if op not in ("insert", "panda", "socket"):
                continue
            dest = folder / command["id"]
            dest.mkdir()
            argv = [arg.replace("${file:dir}",str(dest)) for arg in command["args"]]
            result = subprocess.check_output([command["command"], *argv])
            if op == "insert":
                assert b"LuaPanda" in result
            elif op == "panda":
                assert (dest / "LuaPanda.lua").is_file()
            else:
                for module in ("socket","mime"):
                    assert (dest / module / "core.dll").is_file()
        print("debug commands OK")
        (folder / "main.lua").write_text("local function sampleFunc() end\nsampleFunc()\n---@class Player\nGameConfig={x=1}\nfunction GetPlayerInfo() return GameConfig end\n--@region test\n-- text\n--@endregion\n", "utf-8")
        with subprocess.Popen([server["command"], *server["args"]], cwd=tmp,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
            timer = Timer(12, proc.kill)
            timer.start()
            try:
                test(proc, folder, server["initializationOptions"])
            finally:
                timer.cancel()
                proc.stdin.close()
                proc.wait(timeout=4)

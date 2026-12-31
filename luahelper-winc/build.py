"""Build and optionally install LuaHelper for the current Windows user."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / "luahelper-vscode"
DIST = HERE / "dist"


def settings():
    props = json.loads((SOURCE / "package.json").read_text("utf-8"))["contributes"]["configuration"]["properties"]
    options = {k.split(".")[-1]: v["default"] for k, v in props.items()
               if k.startswith("luahelper.Warn.")}
    for key in ("ignoreFileOrDir", "ignoreFileOrDirError", "requirePathSeparator",
                "referenceMaxNum", "referenceIncudeDefine", "PreviewFieldsNum", "rootdir"):
        options[key[0].upper() + key[1:]] = props["luahelper.base." + key]["default"]
    for key in ("showCostTime", "formatErrShow"):
        options[key] = props["luahelper.base." + key]["default"]
    options["colors"] = props["luahelper.colors.Enable"]["default"]
    return options


def contribute_settings(contributes, server):
    props = json.loads((SOURCE / "package.json").read_text("utf-8"))["contributes"]["configuration"]["properties"]
    labels = json.loads((SOURCE / "package.nls.zh-cn.json").read_text("utf-8"))
    settings_list = contributes["settings"] = []
    options = server["initializationOptions"]
    options.update(lspserverLog=False, lsp="cmd rpc", showOnline=False)
    for key, default in options.items():
        if key in ("client", "PluginPath"):
            continue
        if key == "colors":
            prop = "luahelper.colors.Enable"
        elif key.startswith("Check") or key == "AllEnable":
            prop = "luahelper.Warn." + key
        else:
            base = {"EnableReport": "report", "PreviewFieldsNum": key}.get(key, key[0].lower() + key[1:])
            prop = "luahelper.base." + base
        spec = props[prop]
        label = spec.get("description", spec.get("markdownDescription", "")).strip("%")
        item = dict(key=key, title=key, description=labels.get(label, key), default=default)
        if isinstance(default, list):
            item.update(type="string", default=";".join(default))
            item["description"] += "（用分号分隔）"
        elif spec.get("enum"):
            item.update(type="choice", options=spec["enum"])
        elif isinstance(default, bool):
            item.update(type="boolean")
        elif isinstance(default, int):
            item.update(type="number", integer=True, min=1)
        else:
            item.update(type="string")
        settings_list.append(item)
        server["args"].append(key + "=${setting:" + key + "}")
    for prop, spec in props.items():
        if not prop.startswith("luahelper.format.") or prop.endswith("allReadMe"):
            continue
        key = prop.split(".")[-1]
        title = "格式化 · " + key
        label = spec.get("description", spec.get("markdownDescription", "")).strip("%")
        item = dict(key=key, title=title, description=labels.get(label, key),
                    type=spec["type"], default=spec["default"])
        if item["type"] == "integer":
            item.update(type="number", integer=True, min=0)
        if key == "table_sep":
            item.update(type="choice", options=[",", ";"])
        settings_list.append(item)
        server["args"].append("format." + key + "=${setting:" + key + "}")
    syntax = {slot: props["luahelper.colors." + key]["default"] for slot, key in (
        ("variable", "Global Field Color"), ("function", "Global Fun Color"),
        ("type", "Type(annotation) Color"))}
    contributes["themes"] = ["themes/luahelper-night.json"]
    return dict(name="LuaHelper Night", dark=True, base="winc-night", colors=dict(syntax=syntax))


def runtime(node):
    server = SOURCE / "server"
    bundle = DIST / "js"
    subprocess.run([node, "bundle.js", bundle], cwd=HERE, check=True)
    files = {
        "server/lualsp.exe": server / "lualsp.exe",
        "server/win32/lua-format.exe": server / "win32/lua-format.exe",
        "onig.wasm": HERE / "node_modules/vscode-oniguruma/release/onig.wasm",
        "lua.json": SOURCE / "syntaxes/lua.json",
        **{name: bundle / name for name in ("server.js", "debug.js", "commands.js")},
    }
    for directory in (server / "meta", SOURCE / "debugger"):
        for f in directory.rglob("*"):
            if f.is_file():
                files[f.relative_to(SOURCE).as_posix()] = f
    manual = SOURCE / "client/3rd/vscode-lua-doc/doc/en-us/54"
    for f in manual.iterdir():
        if f.is_file():
            files["doc/" + f.name] = f
    digest = hashlib.sha256()
    for name, f in sorted(files.items()):
        digest.update(name.encode())
        digest.update(hashlib.sha256(f.read_bytes()).digest())
    root = Path(os.environ["LOCALAPPDATA"]) / "LuaHelper-Winc" / digest.hexdigest()[:16]
    for name, f in files.items():
        dest = root / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        data = f.read_bytes()
        if name.startswith("server/meta/"):
            uri = (root / "doc/manual.html").as_uri() + "#"
            data = re.sub(rb'command:extension\.luahelper\.doc\?\["en-us/54/manual\.html/([^"]+)"\]',
                          lambda m: uri.encode() + m[1], data)
        if not dest.exists() or dest.read_bytes() != data:
            dest.write_bytes(data)
    config = root.parent / "luafmt.config"
    if not config.exists():
        shutil.copyfile(server / "luafmt.config", config)
    return root


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--winc", type=Path)
    args = parser.parse_args()
    exe = args.winc or shutil.which("winc.exe")
    if not exe and shutil.which("winc.cmd"):
        exe = Path(shutil.which("winc.cmd")).parent.parent / "winc.exe"
    if not exe or not Path(exe).is_file():
        parser.error("Specify --winc PATH/TO/winc.exe")
    manifest = json.loads((HERE / "plugin.template.json").read_text("utf-8"))
    node = shutil.which("node.exe")
    if not node:
        parser.error("Install Node.js 18+")
    if not (HERE / "node_modules/esbuild").exists():
        subprocess.run(["npm.cmd", "ci", "--ignore-scripts", "--no-audit", "--no-fund"],
                       cwd=HERE, check=True)
    root = runtime(node)
    for kind in ("languageServers", "debuggers", "commands"):
        for item in manifest["contributes"][kind]:
            item["command"] = Path(node).as_posix()
            item["args"][0] = (root / item["args"][0]).as_posix()
    server = manifest["contributes"]["languageServers"][0]
    server["initializationOptions"].update(settings(), PluginPath=root.as_posix())
    theme = contribute_settings(manifest["contributes"], server)
    DIST.mkdir(exist_ok=True)
    package = DIST / (manifest["id"] + "-" + manifest["version"] + ".zip")
    with tempfile.TemporaryDirectory(dir=DIST) as temp:
        folder = Path(temp) / manifest["id"]
        folder.mkdir()
        (folder / "plugin.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), "utf-8")
        shutil.copyfile(HERE.parent / "LICENSE", folder / "LICENSE")
        (folder / "themes").mkdir()
        (folder / "themes/luahelper-night.json").write_text(json.dumps(theme, indent=2), "utf-8")
        archive = Path(temp) / package.name
        for command in (["check", folder], ["pack", folder, "-o", archive]):
            result = subprocess.run([exe, "plugin", *command], capture_output=True)
            print((result.stdout + result.stderr).decode("utf-8", "replace"))
            result.check_returncode()
        with zipfile.ZipFile(archive) as z:
            if json.loads(z.read("plugin.json")) != manifest or z.testzip():
                raise RuntimeError("Invalid plugin archive")
        archive.replace(package)
        if args.install:
            target = Path(os.environ["APPDATA"]) / "winc/plugins" / manifest["id"]
            target.mkdir(parents=True, exist_ok=True)
            (target / "themes").mkdir(exist_ok=True)
            for name in ("LICENSE", "themes/luahelper-night.json", "plugin.json"):
                dest = target / name
                if dest.exists() and name == "plugin.json":
                    if json.loads(dest.read_text("utf-8"))["id"] != manifest["id"]:
                        raise RuntimeError("Unexpected plugin in target folder")
                    shutil.copyfile(dest, DIST / "previous.json")
                with tempfile.NamedTemporaryFile(dir=target, delete=False) as out:
                    out.write((folder / name).read_bytes())
                Path(out.name).replace(dest)
            print("Installed:", target)
    print("Local package:", package)


if __name__ == "__main__":
    main()

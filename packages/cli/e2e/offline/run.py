import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from importlib.metadata import distributions
from pathlib import Path

from pip._vendor.packaging.requirements import Requirement

from registry import URL, npm, registry, wheel


def run(cwd, *args, home=None):
    env = {
        "PATH": os.environ["PATH"],
        "HOME": str(home or cwd / "home"),
        "PIP_CONFIG_FILE": "/dev/null",
        "UV_PYTHON_DOWNLOADS": "never",
        "UV_HTTP_RETRIES": "0",
        "UV_HTTP_TIMEOUT": "3",
        "UV_DEFAULT_INDEX": URL + "simple/",
        "npm_config_registry": URL,
        "npm_config_audit": "false",
        "npm_config_fund": "false",
        "npm_config_update_notifier": "false",
        "CI": "true",
    }
    result = subprocess.run(
        args, cwd=cwd, env=env, text=True, capture_output=True, check=False, timeout=90
    )
    if result.returncode:
        raise RuntimeError((args, result.stdout, result.stderr))
    return result.stdout.strip()


def check(actual, expected):
    if actual != expected:
        raise AssertionError((actual, expected))


def javascript(root, files, leaves, manager):
    npm(files, "host")
    npm(files, "host", "2.0.0")
    npm(files, "adapter", peerDependencies={"host": "*"})
    npm(files, "unix", os=["linux"], cpu=["x64"])
    npm(files, "windows", os=["win32"])
    npm(files, "tree", dependencies=leaves, optionalDependencies={"unix": "1.0.0", "windows": "1.0.0"})
    for name in leaves:
        npm(files, name)
    (root / "package.json").write_text(
        json.dumps({"name": "root", "private": True, "workspaces": ["apps/*"]})
    )
    for member, version in [("app", "1.0.0"), ("other", "2.0.0")]:
        folder = root / "apps" / member
        folder.mkdir(parents=True)
        deps = {"adapter": "1.0.0", "host": version}
        if member == "app":
            deps["tree"] = "1.0.0"
        (folder / "package.json").write_text(
            json.dumps({"name": member, "version": "1.0.0", "dependencies": deps})
        )
    if manager == "pnpm":
        (root / "pnpm-workspace.yaml").write_text("packages:\n  - 'apps/*'\n")
        install = ["pnpm", "--filter", "app", "install", "--frozen-lockfile", "--ignore-scripts"]
    else:
        install = ["npm", "ci", "--workspace=app", "--ignore-scripts"]
    run(
        root,
        manager,
        "install",
        "--lockfile-only" if manager == "pnpm" else "--package-lock-only",
        "--ignore-scripts",
    )
    expected = dict(adapter="1.0.0", host="1.0.0", tree="1.0.0", unix="1.0.0", **leaves)
    return install, expected


def python_project(root, files, leaves):
    for name in [*leaves, "addon", "windows"]:
        wheel(files, name)
    wheel(files, "tools", headers="Provides-Extra: test\nRequires-Dist: addon; extra == 'test'")
    wheel(files, "fork")
    wheel(files, "fork", "2.0.0")
    for tag in ["cp312-cp312-manylinux_2_17_x86_64", "cp312-cp312-win_amd64"]:
        wheel(files, "binary", tag=tag)
    (root / "pyproject.toml").write_text("""[tool.uv.workspace]
members = ["app"]
[dependency-groups]
dev = ["tools[test]==1.0.0"]
""")
    (root / "app").mkdir()
    deps = [
        "fork==1.0.0; python_version < '3.12'",
        "fork==2.0.0; python_version >= '3.12'",
        "binary==1.0.0; sys_platform == 'linux' and python_version == '3.12'",
        "windows==1.0.0; sys_platform == 'win32'",
        *leaves,
    ]
    (root / "app/pyproject.toml").write_text(f"""[project]
name = "app"
version = "1.0.0"
requires-python = ">=3.11"
dependencies = {json.dumps(deps)}
""")
    run(root, "uv", "lock")
    return dict(fork="2.0.0", binary="1.0.0", tools="1.0.0", addon="1.0.0", **leaves)


def export(root, home):
    return run(
        root,
        "uv",
        "export",
        "--locked",
        "--all-packages",
        "--group",
        "dev",
        "--no-emit-workspace",
        "--no-hashes",
        "--no-annotate",
        "--no-header",
        home=home,
    )


def verify_js(folder, expected):
    script = """
    const {createRequire} = require("node:module");
    const adapter = createRequire(require.resolve("adapter/package.json"));
    const tree = createRequire(require.resolve("tree/package.json"));
    const versions = {};
    for (const name of JSON.parse(process.argv[1])) {
        const load = ["adapter", "host", "tree"].includes(name) ? require : tree;
        versions[name] = load(name + "/package.json").version;
    }
    if (adapter("host/package.json").version !== versions.host) throw Error("peer mismatch");
    try { tree.resolve("windows/package.json"); throw Error("wrong platform"); }
    catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; }
    console.log(JSON.stringify(versions));
    """
    check(
        json.loads(run(folder / "apps/app", "node", "-e", script, json.dumps(list(expected)))), expected
    )


def targets(root, cli, case):
    pins = run(
        root,
        "uv",
        "export",
        "--locked",
        "--package",
        "app",
        "--no-dev",
        "--no-emit-workspace",
        "--no-hashes",
        "--no-annotate",
        "--no-header",
    )
    for python, system in [("3.11", "linux"), ("3.12", "win32"), ("3.12", "linux")]:
        env = {"python_version": python, "python_full_version": python + ".0", "sys_platform": system}
        expected = reachable(pins, env)
        out = case / f"{python}-{system}"
        run(
            root,
            "node",
            cli,
            "-e",
            "pypi",
            "--experimental",
            "pypi",
            "--pypi:python",
            python,
            "--registry",
            URL + "simple/",
            "--file",
            "app/pyproject.toml",
            "--lockfile",
            "uv",
            "--prod",
            "--platform",
            system + "-x64",
            "--layout",
            "flat",
            "--out",
            out,
        )
        check({tuple(p.name.split("-")[:2]) for p in out.rglob("*.whl")}, set(expected.items()))
        print("member", cli, python, system, expected, flush=True)


def reachable(pins, env=None):
    reqs = [Requirement(line) for line in pins.splitlines() if line and not line.startswith("#")]
    return {r.name: str(r.specifier)[2:] for r in reqs if not r.marker or r.marker.evaluate(env)}


def trial(server, files, root, manager, install, expected, cli, home, work, pins):
    project = work / "project"
    shutil.copytree(root, project)
    bundle = work / "bundle"
    py = manager == "uv"
    server.files = files
    server.requests.clear()
    start = time.monotonic()
    cache = ".npm/_cacache" if manager == "npm" else ".local/share/pnpm/store"
    if cli:
        flags = (
            [
                "-e",
                "pypi",
                "--experimental",
                "pypi",
                "--pypi:python",
                "3.12",
                "--registry",
                URL + "simple/",
                "--file",
                "uv.lock",
            ]
            if py
            else ["--file", "apps/app/package.json", "--lockfile", manager, "--registry", URL]
        )
        run(
            project,
            "node",
            cli,
            *flags,
            "--platform",
            "linux-x64",
            "--layout",
            "flat",
            "--out",
            bundle,
            home=home,
        )
    elif py:
        (project / "pins.txt").write_text(export(project, home))
        run(
            project,
            "pip",
            "download",
            "--index-url",
            URL + "simple/",
            "-r",
            "pins.txt",
            "--only-binary=:all:",
            "-d",
            bundle,
            home=home,
        )
    else:
        run(project, *install, home=home)
        shutil.copytree(home / cache, bundle)
        shutil.rmtree(project)
        shutil.copytree(root, project)
    elapsed = time.monotonic() - start
    requests = len(server.requests)
    server.files = {}
    offline = work / "empty"
    if py:
        wheels = list(bundle.rglob("*.whl"))
        check(
            {p.name for p in wheels},
            {
                key
                for key in files
                if key.endswith(".whl")
                and key.split("-")[0] in expected
                and key.split("-")[1] == expected[key.split("-")[0]]
                and "win_amd64" not in key
            },
        )
        if cli:
            (project / "pins.txt").write_text(pins)
        run(
            project,
            "pip",
            "install",
            "--no-index",
            "--find-links",
            wheels[0].parent,
            "--ignore-installed",
            "--target",
            work / "site",
            "-r",
            "pins.txt",
            home=offline,
        )
        check({d.name: d.version for d in distributions(path=[str(work / "site")])}, expected)
    else:
        if cli:
            actual = {p.name for p in bundle.rglob("*.tgz")}
            required = {f"{name}@{version}.tgz" for name, version in expected.items()}
            extra = actual - required
            if manager == "pnpm" and extra == {"host@2.0.0.tgz"}:
                print("Known extra peer", extra, file=sys.stderr)
            else:
                check(extra, set())
            check(required - actual, set())
            for path in bundle.rglob("*.tgz"):
                blob = path.read_bytes()
                key = next(key for key, value in files.items() if value == blob)
                server.files[key] = blob
        else:
            shutil.copytree(bundle, offline / cache)
        run(project, *install, *([] if cli else ["--offline"]), home=offline)
        verify_js(project, expected)
    total = time.monotonic() - start
    size = sum(p.stat().st_size for p in bundle.rglob("*") if p.is_file())
    print(
        manager,
        len(expected),
        cli or "native",
        work.name,
        round(elapsed, 3),
        requests,
        size,
        round(total, 3),
        len(server.requests) - requests,
        flush=True,
    )


def main():
    if len(sys.argv) < 2:
        sys.exit("Pass the absolute path to the built Packall CLI, then any comparison builds.")
    check([link["ifname"] for link in json.loads(subprocess.check_output(["ip", "-j", "link"]))], ["lo"])
    check(subprocess.check_output(["ip", "route"]), b"")
    with tempfile.TemporaryDirectory() as tmp, registry() as server:
        base = Path(tmp)
        check(sys.version_info[:3], (3, 12, 3))
        hashes = json.loads(Path(__file__).with_name("locks.json").read_text())
        for tool, version in [
            ("uv", "uv 0.8.17"),
            ("node", "v24.15.0"),
            ("npm", "11.6.0"),
            ("pnpm", "10.6.1"),
            ("pip", "pip 24.0"),
        ]:
            check(run(base, tool, "--version").split(" from ")[0], version)
        for manager in ["uv", "npm", "pnpm"]:
            for count in [0, 100]:
                case = base / f"{manager}-{count}"
                root = case / "root"
                root.mkdir(parents=True)
                files = {}
                server.files = files
                leaves = {f"leaf{i}": "1.0.0" for i in range(count)}
                if manager == "uv":
                    expected = python_project(root, files, leaves)
                    pins = export(root, case / "reference")
                    check(reachable(pins), expected)
                    install = []
                else:
                    pins = None
                    install, expected = javascript(root, files, leaves, manager)
                shutil.rmtree(root / "home", ignore_errors=True)
                lock = (
                    root
                    / {"uv": "uv.lock", "npm": "package-lock.json", "pnpm": "pnpm-lock.yaml"}[manager]
                )
                if "EVIDENCE" in os.environ:
                    dest = Path(os.environ["EVIDENCE"]) / case.name
                    shutil.copytree(root, dest)
                    (dest / "expected.json").write_text(json.dumps(expected, indent=2))
                    if pins:
                        (dest / "export.txt").write_text(pins)
                check(hashlib.sha256(lock.read_bytes()).hexdigest(), hashes[case.name])
                if manager == "uv" and not count:
                    for index, cli in enumerate(sys.argv[1:]):
                        matrix = case / f"member-{index}"
                        targets(shutil.copytree(root, matrix / "project"), cli, matrix)
                for index, cli in enumerate([*sys.argv[1:], None]):
                    home = case / str(index) / "cache"
                    for phase in ["cold", "warm"]:
                        trial(
                            server,
                            files,
                            root,
                            manager,
                            install,
                            expected,
                            cli,
                            home,
                            home.parent / phase,
                            pins,
                        )


if __name__ == "__main__":
    main()

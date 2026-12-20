import base64
import gzip
import hashlib
import io
import json
import tarfile
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

URL = "http://127.0.0.1:14873/"


def npm(files, name, version="1.0.0", **fields):
    manifest = dict(name=name, version=version, **fields)
    data = json.dumps(manifest).encode()
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as archive:
        entry = tarfile.TarInfo("package/package.json")
        entry.size = len(data)
        archive.addfile(entry, io.BytesIO(data))
    blob = gzip.compress(buf.getvalue(), mtime=0)
    path = f"{name}/-/{name}-{version}.tgz"
    files[path] = blob
    digest = base64.b64encode(hashlib.sha512(blob).digest()).decode()
    manifest["dist"] = {
        "tarball": URL + path,
        "integrity": "sha512-" + digest,
        "shasum": hashlib.sha1(blob).hexdigest(),
    }
    packument = files.setdefault(name, {"name": name, "versions": {}, "dist-tags": {}})
    packument["versions"][version] = manifest
    packument["dist-tags"]["latest"] = version


def wheel(files, name, version="1.0.0", tag="py3-none-any", headers=""):
    stem = f"{name}-{version}"
    filename = f"{stem}-{tag}.whl"
    info = stem + ".dist-info/"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        contents = {
            "METADATA": f"Metadata-Version: 2.2\nName: {name}\nVersion: {version}\n{headers}\n",
            "WHEEL": f"Wheel-Version: 1.0\nRoot-Is-Purelib: true\nTag: {tag}\n",
        }
        contents["RECORD"] = "".join(info + key + ",,\n" for key in [*contents, "RECORD"])
        for key, value in contents.items():
            archive.writestr(zipfile.ZipInfo(info + key), value)
    blob = buf.getvalue()
    files[filename] = blob
    index = files.setdefault(
        f"simple/{name}/",
        {
            "meta": {"api-version": "1.0"},
            "name": name,
            "files": [],
        },
    )
    index["files"].append(
        {
            "filename": filename,
            "url": URL + filename,
            "size": len(blob),
            "hashes": {"sha256": hashlib.sha256(blob).hexdigest()},
        }
    )


def registry():
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            self.server.requests.append(self.path)
            path = self.path.lstrip("/")
            item = self.server.files.get(path)
            if item is None:
                self.send_error(404)
                return
            media = "application/octet-stream"
            if isinstance(item, dict):
                media = (
                    "application/vnd.pypi.simple.v1+json"
                    if path.startswith("simple/")
                    else "application/json"
                )
                item = json.dumps(item).encode()
            self.send_response(200)
            self.send_header("Content-Type", media)
            self.send_header("Content-Length", str(len(item)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(item)

        do_HEAD = do_GET

    class Server(ThreadingHTTPServer):
        request_queue_size = 128

    server = Server(("127.0.0.1", 14873), Handler)
    server.requests = []
    server.files = {}
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server

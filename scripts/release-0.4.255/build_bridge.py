"""Build the 0.4.255 GitHub transition package from the exact published 0.4.7 ZIP."""

import argparse
from copy import copy
import hashlib
import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile


BASE_VERSION = "0.4.7"
BASE_SHA256 = "90c6ef9e49c35160276be8564756e7733fb006061540b2415d57223ea4a3db14"
VERSION = "0.4.255"
NAME = f"cc98-reborn-{VERSION}"
VPN_PATH = "/https/77726476706e69737468656265737421e7e056d22433310830079bab"
SCRIPT = {
    "matches": [
        "*://www.cc98.org/*",
        "*://cc98.org/*",
        "https://www-cc98-org-s.webvpn.zju.edu.cn/*",
        f"https://webvpn.zju.edu.cn{VPN_PATH}*",
    ],
    "all_frames": False,
    "run_at": "document_idle",
    "css": ["content-scripts/store-migration.css"],
    "js": ["content-scripts/store-migration.js"],
}
FILES = SCRIPT["css"] + SCRIPT["js"]


def build(source: Path, output_dir: Path) -> None:
    package = output_dir / f"{NAME}.zip"
    unpacked = output_dir / NAME
    if package.exists() or unpacked.exists():
        raise ValueError(f"Use an output directory without an existing {NAME} package or folder.")
    with source.open("rb") as reader:
        if hashlib.file_digest(reader, "sha256").hexdigest() != BASE_SHA256:
            raise ValueError("Input does not match the official GitHub v0.4.7 ZIP.")
    output_dir.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=output_dir, prefix=NAME + ".", suffix=".tmp", delete=False) as handle:
        staged = Path(handle.name)
    try:
        with ZipFile(source) as base:
            original = json.loads(base.read("manifest.json"))
            names = base.namelist()
            if original["version"] != BASE_VERSION or not original.get("key") or set(FILES) & set(names):
                raise ValueError("Unexpected inputs in the published archive.")
            manifest = dict(original, version=VERSION, content_scripts=[*original["content_scripts"], SCRIPT])
            assets = {
                name: Path(__file__).with_name(name.split("/")[-1]).read_bytes()
                for name in FILES
            }
            with ZipFile(staged, "w", compression=ZIP_DEFLATED) as bridge:
                bridge.comment = base.comment
                for member in base.infolist():
                    data = (
                        (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
                        if member.filename == "manifest.json"
                        else base.read(member)
                    )
                    bridge.writestr(copy(member), data)
                for name, data in assets.items():
                    bridge.writestr(name, data)

            with ZipFile(staged) as bridge:
                if bridge.namelist() != names + FILES or json.loads(bridge.read("manifest.json")) != manifest:
                    raise ValueError("Manifest or ZIP layout failed validation.")
                for name in names:
                    if name != "manifest.json" and bridge.read(name) != base.read(name):
                        raise ValueError(f"Unexpected change to {name}.")
                for name, data in assets.items():
                    if bridge.read(name) != data:
                        raise ValueError(f"Unexpected contents for {name}.")
                unpacked.mkdir()
                bridge.extractall(unpacked)
        staged.rename(package)
    finally:
        staged.unlink(missing_ok=True)
    print(f"Verified published {BASE_VERSION}: {len(names) - 1} original ZIP entries unchanged.")
    print(f"Only manifest version/one content-script declaration and {len(FILES)} new modal files differ.")
    print(package)
    print(unpacked)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_zip", type=Path)
    parser.add_argument("output_directory", type=Path)
    args = parser.parse_args()
    build(args.base_zip.resolve(), args.output_directory.resolve())

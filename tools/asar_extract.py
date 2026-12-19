"""Extract an Electron .asar archive: asar_extract.py ARCHIVE OUTDIR

Format: uint32 4 | uint32 header_pickle_size | pickle(uint32 payload, uint32 json_len, json)
then file data; each file's "offset" is relative to 8 + header_pickle_size.
"""
import json
import os
import struct
import sys


def main(archive: str, outdir: str) -> None:
    with open(archive, "rb") as f:
        data = f.read()
    _, header_size = struct.unpack_from("<II", data, 0)
    _, json_len = struct.unpack_from("<II", data, 8)
    header = json.loads(data[16:16 + json_len].decode("utf-8"))
    base = 8 + header_size
    count = 0

    def walk(node: dict, path: str) -> None:
        nonlocal count
        for name, entry in node.get("files", {}).items():
            target = os.path.join(path, name)
            real = os.path.realpath(target)
            if not real.startswith(os.path.realpath(outdir) + os.sep):
                raise SystemExit(f"refusing path outside output: {target}")
            if "files" in entry:
                os.makedirs(target, exist_ok=True)
                walk(entry, target)
            elif "link" in entry:
                continue  # symlinks are not needed here
            elif entry.get("unpacked"):
                continue  # lives in app.asar.unpacked next to the archive
            else:
                start = base + int(entry["offset"])
                with open(target, "wb") as out:
                    out.write(data[start:start + int(entry["size"])])
                if entry.get("executable"):
                    os.chmod(target, 0o755)
                count += 1

    os.makedirs(outdir, exist_ok=True)
    walk(header, outdir)
    print(f"extracted {count} files")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])

"""Read-only verification of GameStrike v2 branding assets, 65,536-byte RGBA proof, 7-size ICO, and PE icon resource."""
import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import struct
import xml.etree.ElementTree as ET
import zlib


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def decode_rgba_png(data: bytes) -> tuple[int, int, bytes]:
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "PNG signature"
    at, pixels, width, height = 8, bytearray(), 0, 0
    while at < len(data):
        size = struct.unpack_from(">I", data, at)[0]
        kind, body = data[at + 4 : at + 8], data[at + 8 : at + 8 + size]
        expected_crc = struct.unpack_from(">I", data, at + 8 + size)[0]
        assert (zlib.crc32(kind + body) & 0xFFFFFFFF) == expected_crc, "PNG CRC"
        if kind == b"IHDR":
            width, height, depth, color, compression, filtering, interlace = struct.unpack(
                ">IIBBBBB", body
            )
            assert (
                depth == 8
                and color == 6
                and compression == 0
                and filtering == 0
                and interlace == 0
            ), "RGBA8 PNG"
            assert width == height and 0 < width <= 2048, "square bounded PNG"
        elif kind == b"IDAT":
            pixels.extend(body)
        at += size + 12
    raw = zlib.decompress(bytes(pixels))
    stride = width * 4
    assert len(raw) == (stride + 1) * height, "PNG data size"
    out = bytearray()
    previous = bytearray(stride)
    for y in range(height):
        mode = raw[y * (stride + 1)]
        row = bytearray(raw[y * (stride + 1) + 1 : (y + 1) * (stride + 1)])
        assert 0 <= mode <= 4, "PNG row filter"
        for i in range(stride):
            left = row[i - 4] if i >= 4 else 0
            up = previous[i]
            upper_left = previous[i - 4] if i >= 4 else 0
            if mode == 1:
                row[i] = (row[i] + left) & 255
            elif mode == 2:
                row[i] = (row[i] + up) & 255
            elif mode == 3:
                row[i] = (row[i] + ((left + up) // 2)) & 255
            elif mode == 4:
                p = left + up - upper_left
                distances = [abs(p - left), abs(p - up), abs(p - upper_left)]
                predictor = [left, up, upper_left][distances.index(min(distances))]
                row[i] = (row[i] + predictor) & 255
        out.extend(row)
        previous = row
    return width, height, bytes(out)


def check_main_png(data: bytes) -> dict:
    width, height, rgba = decode_rgba_png(data)
    assert width == 512 and height == 512, f"Expected 512x512 GameStrike.png, got {width}x{height}"
    for x, y in [(0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1)]:
        assert rgba[(y * width + x) * 4 + 3] == 0, "transparent corners"
    visible = [
        (x, y)
        for y in range(height)
        for x in range(width)
        if rgba[(y * width + x) * 4 + 3]
    ]
    assert visible, "nonempty mark"
    xs, ys = zip(*visible)
    bounds = [min(xs), min(ys), max(xs) + 1, max(ys) + 1]
    assert abs(bounds[0] + bounds[2] - width) <= 2 and abs(bounds[1] + bounds[3] - height) <= 2, (
        f"centered alpha bounds {bounds}"
    )
    return {
        "size": width,
        "alpha_bounds": bounds,
        "sha256": digest(data),
        "decoded_rgba_sha256": digest(rgba),
    }


def ico_images(data: bytes) -> dict[int, bytes]:
    reserved, kind, count = struct.unpack_from("<HHH", data)
    assert reserved == 0 and kind == 1 and count == 7, "seven-size ICO"
    images: dict[int, bytes] = {}
    for i in range(count):
        w, h, _palette, _reserved, planes, bits, size, offset = struct.unpack_from(
            "<BBBBHHII", data, 6 + 16 * i
        )
        w, h = w or 256, h or 256
        assert w == h and planes == 1 and bits == 32 and offset + size <= len(data), "ICO directory"
        body = data[offset : offset + size]
        fw, fh, _ = decode_rgba_png(body)
        assert (fw, fh) == (w, w), f"ICO frame dimension mismatch {fw}x{fh} vs {w}x{w}"
        images[w] = body
    assert sorted(images) == [16, 24, 32, 48, 64, 128, 256], "ICO sizes"
    return images


def verify_group(group: bytes, images: dict[int, bytes], read_icon) -> list[int]:
    assert struct.unpack_from("<HHH", group) == (0, 1, 7), "embedded icon group"
    assert len(group) == 6 + 7 * 14, "embedded icon directory length"
    observed: set[int] = set()
    for i in range(7):
        w, h, palette, reserved, planes, bits, size, resource_id = struct.unpack_from(
            "<BBBBHHIH", group, 6 + 14 * i
        )
        width, height = w or 256, h or 256
        assert width in images and width not in observed, "unique embedded sizes"
        assert height == width and palette == 0 and reserved == 0 and planes == 1 and bits == 32, (
            "embedded icon metadata"
        )
        body = read_icon(resource_id)
        assert size == len(body) == len(images[width]), "embedded icon payload length"
        assert body == images[width], "embedded icon PNG matches ICO frame"
        observed.add(width)
    assert observed == set(images), "all embedded sizes present"
    return sorted(observed)


def pe_icons(exe: Path, images: dict[int, bytes]) -> dict:
    assert os.name == "nt", "PE resource inspection requires Windows"
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.LoadLibraryExW.argtypes, kernel.LoadLibraryExW.restype = (
        [wintypes.LPCWSTR, wintypes.HANDLE, wintypes.DWORD],
        wintypes.HMODULE,
    )
    kernel.FindResourceW.argtypes, kernel.FindResourceW.restype = (
        [wintypes.HMODULE, ctypes.c_void_p, ctypes.c_void_p],
        ctypes.c_void_p,
    )
    kernel.LoadResource.argtypes, kernel.LoadResource.restype = (
        [wintypes.HMODULE, ctypes.c_void_p],
        ctypes.c_void_p,
    )
    kernel.LockResource.argtypes, kernel.LockResource.restype = [ctypes.c_void_p], ctypes.c_void_p
    kernel.SizeofResource.argtypes, kernel.SizeofResource.restype = (
        [wintypes.HMODULE, ctypes.c_void_p],
        wintypes.DWORD,
    )
    kernel.FreeLibrary.argtypes, kernel.FreeLibrary.restype = [wintypes.HMODULE], wintypes.BOOL
    module = kernel.LoadLibraryExW(str(exe.resolve()), None, 2)
    assert module, "load executable resource table"
    try:
        def resource(name: int, kind: int) -> bytes:
            handle = kernel.FindResourceW(module, name, kind)
            assert handle, f"resource {kind}/{name} exists"
            loaded = kernel.LoadResource(module, handle)
            address = kernel.LockResource(loaded)
            assert address, "resource payload address"
            return ctypes.string_at(address, kernel.SizeofResource(module, handle))

        group = resource(1, 14)
        observed = verify_group(group, images, lambda resource_id: resource(resource_id, 3))
        return {
            "executable": str(exe),
            "embedded_sizes": observed,
            "resource_payloads_match": True,
        }
    finally:
        kernel.FreeLibrary(module)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default=".")
    parser.add_argument("--exe")
    args = parser.parse_args()

    root = Path(args.root).resolve()
    brand = root / "assets" / "branding"
    prov = json.loads((brand / "provenance.json").read_text(encoding="utf-8"))

    png_bytes = (brand / "GameStrike.png").read_bytes()
    png_info = check_main_png(png_bytes)
    assert png_info["sha256"] == prov["sha256"], "GameStrike.png SHA-256 matches provenance"
    assert png_info["decoded_rgba_sha256"] == prov["decoded_rgba_sha256"], (
        "GameStrike.png decoded RGBA SHA-256 matches provenance"
    )

    ico_bytes = (brand / "GameStrike.ico").read_bytes()
    assert digest(ico_bytes) == prov["ico"]["sha256"], "GameStrike.ico SHA-256 matches provenance"
    images = ico_images(ico_bytes)

    rgba_128 = (brand / "GameStrike-128.rgba").read_bytes()
    assert len(rgba_128) == 65536, f"Expected 65536 bytes for GameStrike-128.rgba, got {len(rgba_128)}"
    assert digest(rgba_128) == prov["rgba_128"]["sha256"], "GameStrike-128.rgba SHA-256 matches provenance"
    _, _, ico_128_rgba = decode_rgba_png(images[128])
    assert rgba_128 == ico_128_rgba, "GameStrike-128.rgba matches 128x128 ICO frame"

    pwds_png = (brand / "PWDS-logo.png").read_bytes()
    assert pwds_png[:8] == b"\x89PNG\r\n\x1a\n", "PWDS-logo.png valid PNG"
    assert digest(pwds_png) == prov["pwds_logo_sha256"], "PWDS-logo.png SHA-256 matches provenance"

    svg_tree = ET.parse(brand / "PWDS-logo-orange.svg")
    svg_root = svg_tree.getroot()
    assert svg_root.tag.endswith("svg"), "PWDS-logo-orange.svg root element"
    assert digest((brand / "PWDS-logo-orange.svg").read_bytes()) == prov["pwds_logo_orange_svg_sha256"], (
        "PWDS-logo-orange.svg SHA-256 matches provenance"
    )

    app_meta = json.loads((root / "strike-app.json").read_text(encoding="utf-8"))
    assert app_meta["id"] == "gamestrike" and app_meta["binary_name"] == "gamestrike-launcher.exe"

    result = {
        "png": png_info,
        "ico_sizes": sorted(images),
        "rgba_128_bytes": len(rgba_128),
        "provenance_verified": True,
    }
    if args.exe:
        result["pe"] = pe_icons(Path(args.exe), images)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()

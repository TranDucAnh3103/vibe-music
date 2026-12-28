#!/usr/bin/env python3
"""Idempotent demo music & user-state seed script for local Vibe Music testing.

Generates 6 curated albums across 5 artists (18 playable MP3 tracks with custom
600x600 geometric cover art embedded via ID3v2 and saved as cover.jpg), triggers
a Gonic scan via the Vibe Music BFF API, and seeds Favorites, Playlists, and
Play History for the target local dev account.

Usage:
    python scripts/seed-demo.py [--base-url http://localhost:8080] [--username admin]
                                [--password vibemusic-dev-123] [--force]
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import requests
from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
MUSIC_DIR = REPO_ROOT / "infra" / "compose" / "music"

ALBUMS: list[dict] = [
    {
        "artist": "Nora Lin",
        "album": "Sunlit Harbor",
        "year": 2025,
        "genre": "Indie Chill",
        "motif": "sun_waves",
        "palette": ((18, 126, 138), (242, 184, 106), (229, 248, 250)),
        "tracks": [
            ("01", "Morning Glass", 24, (261.63, 329.63, 392.00, 493.88)),
            ("02", "Tidepool Echo", 28, (220.00, 261.63, 329.63, 392.00)),
            ("03", "Salt Air Drift", 26, (174.61, 220.00, 261.63, 329.63)),
        ],
    },
    {
        "artist": "Nora Lin",
        "album": "Paper Lanterns",
        "year": 2024,
        "genre": "Acoustic",
        "motif": "lanterns",
        "palette": ((156, 74, 62), (244, 198, 126), (255, 240, 222)),
        "tracks": [
            ("01", "Harbor Walk", 25, (196.00, 246.94, 293.66, 369.99)),
            ("02", "Rain on Cedar", 30, (164.81, 207.65, 246.94, 329.63)),
            ("03", "Quiet Ferry", 27, (146.83, 185.00, 220.00, 277.18)),
        ],
    },
    {
        "artist": "Kaito Sato",
        "album": "Midnight Mono",
        "year": 2025,
        "genre": "Nu-Jazz",
        "motif": "vinyl",
        "palette": ((18, 42, 74), (62, 196, 198), (226, 241, 248)),
        "tracks": [
            ("01", "Shibuya Rain", 29, (196.00, 233.08, 293.66, 349.23)),
            ("02", "Velvet Espresso", 26, (174.61, 207.65, 261.63, 311.13)),
            ("03", "Blue Line Express", 31, (220.00, 261.63, 329.63, 440.00)),
        ],
    },
    {
        "artist": "Sora & The Waves",
        "album": "Lagoon Sessions",
        "year": 2026,
        "genre": "Synth Pop",
        "motif": "horizon",
        "palette": ((10, 142, 140), (88, 224, 206), (255, 232, 168)),
        "tracks": [
            ("01", "Cyan Horizon", 27, (293.66, 369.99, 440.00, 554.37)),
            ("02", "Glass Pavilion", 24, (246.94, 293.66, 369.99, 440.00)),
            ("03", "Starlight Pier", 32, (261.63, 329.63, 392.00, 523.25)),
        ],
    },
    {
        "artist": "Mina Tran",
        "album": "Saigon Twilight",
        "year": 2025,
        "genre": "Dream Pop",
        "motif": "arches",
        "palette": ((208, 108, 86), (244, 174, 98), (44, 86, 114)),
        "tracks": [
            ("01", "Breeze on Nguyen Hue", 28, (207.65, 261.63, 311.13, 392.00)),
            ("02", "Warm Apricot Sky", 23, (233.08, 293.66, 349.23, 440.00)),
            ("03", "Lantern Reflections", 29, (185.00, 233.08, 277.18, 349.23)),
        ],
    },
    {
        "artist": "The Daylight Trio",
        "album": "Sunday Vinyl",
        "year": 2023,
        "genre": "Soul Jazz",
        "motif": "stripes",
        "palette": ((32, 104, 82), (228, 178, 82), (246, 242, 224)),
        "tracks": [
            ("01", "Golden Pour", 26, (261.63, 329.63, 392.00, 440.00)),
            ("02", "Corner Record Shop", 30, (220.00, 277.18, 329.63, 392.00)),
            ("03", "Late Afternoon Groove", 33, (196.00, 246.94, 293.66, 349.23)),
        ],
    },
]

PLAYLIST_BLUEPRINTS: list[tuple[str, str, list[str]]] = [
    (
        "Coastal Morning",
        "Bright aqua melodies and breezy indie chords for sunlit starts.",
        ["Morning Glass", "Cyan Horizon", "Golden Pour", "Salt Air Drift", "Warm Apricot Sky"],
    ),
    (
        "Late Night Focus",
        "Soft twilight jazz and calm acoustic textures for deep work.",
        ["Shibuya Rain", "Velvet Espresso", "Rain on Cedar", "Blue Line Express", "Quiet Ferry"],
    ),
    (
        "Weekend Vinyl Mix",
        "Warm groove selections across every artist in the family library.",
        ["Corner Record Shop", "Glass Pavilion", "Breeze on Nguyen Hue", "Harbor Walk", "Starlight Pier", "Late Afternoon Groove"],
    ),
]

FAVORITE_TITLES = [
    "Morning Glass",
    "Shibuya Rain",
    "Cyan Horizon",
    "Warm Apricot Sky",
    "Golden Pour",
    "Rain on Cedar",
]

HISTORY_TITLES = [
    "Late Afternoon Groove",
    "Starlight Pier",
    "Quiet Ferry",
    "Breeze on Nguyen Hue",
    "Blue Line Express",
    "Morning Glass",
]


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        "C:/Windows/Fonts/segoeuib.ttf" if bold else "C:/Windows/Fonts/segoeui.ttf",
        "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
        if bold
        else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    return ImageFont.load_default()


def make_gradient_bg(size: int, c1: tuple[int, int, int], c2: tuple[int, int, int]) -> Image.Image:
    img = Image.new("RGB", (size, size))
    draw = ImageDraw.Draw(img)
    for y in range(size):
        t = y / max(1, size - 1)
        r = int(c1[0] * (1 - t) + c2[0] * t)
        g = int(c1[1] * (1 - t) + c2[1] * t)
        b = int(c1[2] * (1 - t) + c2[2] * t)
        draw.line([(0, y), (size, y)], fill=(r, g, b))
    return img


def generate_cover(album_info: dict, dest: Path) -> None:
    size = 600
    c1, c2, c3 = album_info["palette"]
    base = make_gradient_bg(size, c1, c3).convert("RGBA")
    overlay = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    motif = album_info["motif"]

    if motif == "sun_waves":
        d.ellipse((190, 95, 450, 355), fill=(*c2, 235))
        for i, y in enumerate([330, 380, 430, 480]):
            alpha = 180 - i * 25
            d.ellipse((-60, y - 40, size + 60, y + 180), fill=(*c1, alpha))
    elif motif == "lanterns":
        for x, y, rad, a in [(165, 190, 72, 225), (345, 145, 95, 240), (430, 315, 58, 200), (225, 360, 46, 185)]:
            d.ellipse((x - rad, y - rad, x + rad, y + rad), fill=(*c2, a))
            d.ellipse((x - rad // 2, y - rad // 2, x + rad // 2, y + rad // 2), fill=(*c3, 140))
    elif motif == "vinyl":
        cx, cy = size // 2, 270
        for r in range(215, 50, -18):
            d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(*c3, 75), width=3)
        d.ellipse((cx - 88, cy - 88, cx + 88, cy + 88), fill=(*c2, 235))
        d.ellipse((cx - 18, cy - 18, cx + 18, cy + 18), fill=(*c1, 255))
    elif motif == "horizon":
        d.rounded_rectangle((75, 75, 525, 435), radius=48, fill=(*c2, 165))
        d.ellipse((195, 145, 405, 355), fill=(*c3, 220))
        d.rectangle((0, 320, size, size), fill=(*c1, 190))
        d.line([(60, 320), (540, 320)], fill=(255, 255, 255, 210), width=4)
    elif motif == "arches":
        d.rounded_rectangle((110, 110, 490, 510), radius=190, fill=(*c2, 215))
        d.rounded_rectangle((175, 195, 425, 520), radius=125, fill=(*c3, 235))
        d.ellipse((245, 130, 355, 240), fill=(255, 244, 218, 220))
    elif motif == "stripes":
        for i in range(6):
            y0 = 60 + i * 68
            col = c2 if i % 2 == 0 else c1
            d.rounded_rectangle((65 + i * 16, y0, 535 - i * 12, y0 + 42), radius=21, fill=(*col, 210))

    # Subtle frosted bloom
    glow = overlay.filter(ImageFilter.GaussianBlur(radius=18))
    combined = Image.alpha_composite(base, Image.eval(glow, lambda px: int(px * 0.45)))
    combined = Image.alpha_composite(combined, overlay)

    # Bottom scrim for legible typography
    scrim = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(scrim)
    for y in range(380, size):
        t = (y - 380) / (size - 380)
        sd.line([(0, y), (size, y)], fill=(12, 22, 34, int(195 * t)))
    combined = Image.alpha_composite(combined, scrim)

    td = ImageDraw.Draw(combined)
    title_font = load_font(44, bold=True)
    sub_font = load_font(24, bold=False)
    td.text((40, 470), album_info["album"], font=title_font, fill=(250, 252, 255, 250))
    td.text((42, 528), f"{album_info['artist']}  ·  {album_info['year']}", font=sub_font, fill=(224, 238, 246, 230))

    combined.convert("RGB").save(dest, format="JPEG", quality=92, optimize=True)


def generate_audio_mp3(
    dest: Path,
    cover_path: Path,
    artist: str,
    album: str,
    title: str,
    track_num: str,
    year: int,
    genre: str,
    duration: int,
    freqs: tuple[float, float, float, float],
) -> None:
    f1, f2, f3, f4 = freqs
    # Warm electric-piano-like harmonic chord pad with gentle movement and clean fades.
    expr = (
        f"0.16*sin(2*PI*{f1:.2f}*t)*(0.78+0.22*sin(2*PI*0.35*t))"
        f"+0.12*sin(2*PI*{f2:.2f}*t)*(0.80+0.20*sin(2*PI*0.52*t+1.1))"
        f"+0.10*sin(2*PI*{f3:.2f}*t)*(0.82+0.18*sin(2*PI*0.28*t+2.3))"
        f"+0.08*sin(2*PI*{f4:.2f}*t)*(0.75+0.25*sin(2*PI*0.64*t+0.7))"
        f"+0.04*sin(2*PI*{f1*0.5:.2f}*t)"
    )
    fade_out_start = max(1.0, duration - 2.5)
    cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"aevalsrc={expr}:s=44100:d={duration}",
        "-i",
        str(cover_path),
        "-map",
        "0:a:0",
        "-map",
        "1:v:0",
        "-af",
        f"afade=t=in:st=0:d=1.2,afade=t=out:st={fade_out_start:.1f}:d=2.5,volume=0.85",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        "-c:v",
        "mjpeg",
        "-disposition:v:0",
        "attached_pic",
        "-id3v2_version",
        "3",
        "-metadata",
        f"artist={artist}",
        "-metadata",
        f"album_artist={artist}",
        "-metadata",
        f"album={album}",
        "-metadata",
        f"title={title}",
        "-metadata",
        f"track={int(track_num)}/3",
        "-metadata",
        f"date={year}",
        "-metadata",
        f"genre={genre}",
        "-metadata:s:v",
        "title=Album cover",
        "-metadata:s:v",
        "comment=Cover (front)",
        str(dest),
    ]
    subprocess.run(cmd, check=True)


def generate_media_files(force: bool) -> int:
    if not shutil.which("ffmpeg"):
        raise RuntimeError("ffmpeg is required on PATH to generate demo MP3 tracks.")

    MUSIC_DIR.mkdir(parents=True, exist_ok=True)
    # Remove single-track placeholder directory so demo catalog stays cohesive.
    old_demo = MUSIC_DIR / "Vibe Demo Artist"
    if old_demo.exists():
        shutil.rmtree(old_demo)

    created = 0
    for album_info in ALBUMS:
        album_dir = MUSIC_DIR / album_info["artist"] / album_info["album"]
        album_dir.mkdir(parents=True, exist_ok=True)
        cover_path = album_dir / "cover.jpg"
        if force or not cover_path.exists():
            generate_cover(album_info, cover_path)

        for track_num, title, duration, freqs in album_info["tracks"]:
            mp3_path = album_dir / f"{track_num} {title}.mp3"
            if force or not mp3_path.exists():
                generate_audio_mp3(
                    dest=mp3_path,
                    cover_path=cover_path,
                    artist=album_info["artist"],
                    album=album_info["album"],
                    title=title,
                    track_num=track_num,
                    year=album_info["year"],
                    genre=album_info["genre"],
                    duration=duration,
                    freqs=freqs,
                )
                created += 1
    return created


def seed_api_state(base_url: str, username: str, password: str) -> None:
    session = requests.Session()
    origin_headers = {"Origin": base_url, "Content-Type": "application/json"}

    login_res = session.post(
        f"{base_url}/api/v1/auth/login",
        json={"username": username, "password": password},
        headers=origin_headers,
        timeout=15,
    )
    if login_res.status_code != 200:
        raise RuntimeError(f"Login failed ({login_res.status_code}): {login_res.text}")

    csrf = login_res.json().get("csrf_token")
    if not csrf:
        raise RuntimeError("Missing csrf_token from login response.")
    write_headers = {**origin_headers, "X-CSRF-Token": csrf}

    # Trigger library scan.
    scan_res = session.post(
        f"{base_url}/api/v1/admin/library/scan",
        json={},
        headers=write_headers,
        timeout=15,
    )
    if scan_res.status_code not in (200, 202):
        raise RuntimeError(f"Scan failed ({scan_res.status_code}): {scan_res.text}")

    # Poll until all 6 albums are indexed (up to 45s).
    albums: list[dict] = []
    deadline = time.time() + 45
    while time.time() < deadline:
        st_res = session.get(f"{base_url}/api/v1/admin/library/scan/status", timeout=10)
        scanning = st_res.ok and st_res.json().get("scanning", False)
        al_res = session.get(f"{base_url}/api/v1/library/albums?type=newest&size=50", timeout=10)
        if al_res.ok:
            albums = al_res.json().get("albums") or []
        if not scanning and len(albums) >= len(ALBUMS):
            break
        time.sleep(1.5)

    if not albums:
        raise RuntimeError("No albums indexed after library scan.")

    # Collect all indexed tracks by title.
    tracks_by_title: dict[str, dict] = {}
    for al in albums:
        det_res = session.get(f"{base_url}/api/v1/library/albums/{al['id']}", timeout=10)
        if det_res.ok:
            detail = det_res.json()
            for tr in detail.get("tracks") or []:
                tracks_by_title[tr["title"]] = {
                    "track_id": tr["id"],
                    "title": tr["title"],
                    "artist": tr.get("artist") or detail.get("artist", ""),
                    "album": tr.get("album") or detail.get("name", ""),
                    "album_id": tr.get("album_id") or detail.get("id"),
                    "cover_art_id": tr.get("cover_art_id") or detail.get("cover_art_id"),
                    "duration_sec": tr.get("duration_sec", 0),
                }

    # Seed Favorites (idempotent PUT).
    fav_added = 0
    for title in FAVORITE_TITLES:
        tr = tracks_by_title.get(title)
        if not tr:
            continue
        r = session.put(
            f"{base_url}/api/v1/favorites/{tr['track_id']}",
            json=tr,
            headers=write_headers,
            timeout=10,
        )
        if r.status_code in (200, 201, 204):
            fav_added += 1

    # Seed Playlists (skip if name already exists).
    existing_pls = session.get(f"{base_url}/api/v1/playlists", timeout=10).json().get("playlists") or []
    existing_names = {p["name"] for p in existing_pls}
    pl_created = 0
    for name, desc, track_titles in PLAYLIST_BLUEPRINTS:
        if name in existing_names:
            continue
        r = session.post(
            f"{base_url}/api/v1/playlists",
            json={"name": name, "description": desc},
            headers=write_headers,
            timeout=10,
        )
        if r.status_code not in (200, 201):
            print(f"WARN: failed creating playlist {name}: {r.status_code} {r.text}", file=sys.stderr)
            continue
        pl_id = r.json()["playlist"]["id"]
        pl_created += 1
        for title in track_titles:
            tr = tracks_by_title.get(title)
            if not tr:
                continue
            session.post(
                f"{base_url}/api/v1/playlists/{pl_id}/tracks",
                json=tr,
                headers=write_headers,
                timeout=10,
            )

    # Seed Play History so our real demo tracks sit at the top of Recently Played.
    cur_hist = session.get(f"{base_url}/api/v1/history?limit=10", timeout=10).json().get("history") or []
    recent_titles = {h.get("title") for h in cur_hist[:4]}
    hist_added = 0
    if not recent_titles.intersection(HISTORY_TITLES):
        for title in HISTORY_TITLES:
            tr = tracks_by_title.get(title)
            if not tr:
                continue
            r = session.post(
                f"{base_url}/api/v1/history",
                json=tr,
                headers=write_headers,
                timeout=10,
            )
            if r.status_code in (200, 201, 204):
                hist_added += 1
            time.sleep(0.05)

    # Print final summary.
    artists = session.get(f"{base_url}/api/v1/library/artists", timeout=10).json().get("artists") or []
    favs = session.get(f"{base_url}/api/v1/favorites", timeout=10).json().get("favorites") or []
    pls = session.get(f"{base_url}/api/v1/playlists", timeout=10).json().get("playlists") or []
    hist = session.get(f"{base_url}/api/v1/history?limit=20", timeout=10).json().get("history") or []
    cover_count = sum(1 for t in tracks_by_title.values() if t.get("cover_art_id"))

    print(
        f"Seed complete: {len(albums)} albums, {len(artists)} artists, "
        f"{len(tracks_by_title)} tracks ({cover_count} with cover_art_id), "
        f"{len(favs)} favorites (put {fav_added}), "
        f"{len(pls)} playlists (created {pl_created}), "
        f"{len(hist)} history entries (added {hist_added})."
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed demo music catalog & user state for Vibe Music.")
    parser.add_argument("--base-url", default=os.environ.get("VIBE_BASE_URL", "http://localhost:8080"))
    parser.add_argument("--username", default=os.environ.get("VIBE_SEED_USER", "admin"))
    parser.add_argument("--password", default=os.environ.get("VIBE_SEED_PASSWORD", "vibemusic-dev-123"))
    parser.add_argument("--force", action="store_true", help="Regenerate cover art and MP3 files.")
    args = parser.parse_args()

    created_mp3s = generate_media_files(force=args.force)
    print(f"Media files ready in {MUSIC_DIR} (newly generated MP3s: {created_mp3s}).")
    seed_api_state(args.base_url.rstrip("/"), args.username, args.password)


if __name__ == "__main__":
    main()

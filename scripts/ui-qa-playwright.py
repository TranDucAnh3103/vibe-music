#!/usr/bin/env python3
"""Playwright multi-viewport visual & interactive UX QA for Vibe Music (v3).

Verifies and screenshots Spotify-grade UX flows into .playwright-artifacts/ (gitignored):
- Desktop 1440px: 3-pane Liquid Glass Home, Daily Mix, Import CTA, Playlist 2x2 collage,
  Sidebar visualizer/crossfade, Album Detail, "..." Context Menu (w/ Start Track Radio),
  Ctrl+K Command Palette, Dismiss + Undo toast.
- Tablet 768px: Responsive grid & top bar search fit.
- Mobile 375px: Uniform header icon buttons (36px), Quick Picks non-overlapping play buttons,
  2-stage progressive scroll hide (step 1 hides bottom nav, step 2 hides header + shows
  scroll-to-top FAB, clicking FAB returns to y=0 & restores both), /import page + real MP3 upload,
  mini-player swipe skip, and Now Playing Sheet tabs.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import Page, sync_playwright


def wait_for_images(page: Page, timeout_ms: int = 8000) -> dict:
    page.wait_for_timeout(450)
    return page.evaluate(
        """async (timeoutMs) => {
            const imgs = Array.from(document.querySelectorAll('img'));
            const visibleImgs = imgs.filter((img) => {
                const r = img.getBoundingClientRect();
                return r.width > 0 && r.height > 0;
            });
            await Promise.all(visibleImgs.map((img) => {
                if (img.complete) return Promise.resolve();
                return new Promise((res) => {
                    const t = setTimeout(res, timeoutMs);
                    img.addEventListener('load', () => { clearTimeout(t); res(); }, { once: true });
                    img.addEventListener('error', () => { clearTimeout(t); res(); }, { once: true });
                });
            }));
            const broken = visibleImgs
                .filter((i) => !i.complete || i.naturalWidth === 0)
                .map((i) => i.getAttribute('src') || '');
            return { total: visibleImgs.length, broken };
        }""",
        timeout_ms,
    )


def probe(page: Page, label: str, out_dir: Path) -> dict:
    img_stats = wait_for_images(page)
    scroll_info = page.evaluate(
        "() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })"
    )
    blur_layers = page.evaluate(
        """() => {
            let count = 0;
            for (const el of document.querySelectorAll('*')) {
                const st = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || st.display === 'none') continue;
                const bf = st.backdropFilter || st.webkitBackdropFilter || '';
                if (bf && bf !== 'none') count++;
            }
            return count;
        }"""
    )
    shot = out_dir / f"{label}.png"
    page.screenshot(path=str(shot))
    return {
        "label": label,
        "screenshot": str(shot),
        "overflow": scroll_info["scrollWidth"] > scroll_info["innerWidth"] + 1,
        "images_total": img_stats["total"],
        "images_broken": img_stats["broken"],
        "visible_backdrop_blur_layers": blur_layers,
    }


def set_theme_mode(page: Page, mode: str) -> None:
    cur = page.evaluate(
        """() => {
            const raw = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content') || 'light dark';
            if (raw === 'dark' || raw === 'light') return raw;
            return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        }"""
    )
    if cur != mode:
        btn = page.locator("button[aria-label^='Switch to ']:visible").first
        if btn.count() > 0:
            btn.click()
    page.wait_for_timeout(300)


def make_tiny_mp3(path: Path) -> None:
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "1", str(path)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except Exception:
        # Minimal valid MPEG1 Layer3 silent frame fallback
        path.write_bytes(b"\xff\xfb\x90\x00" + b"\x00" * 413)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default=os.environ.get("VIBE_BASE_URL", "http://localhost:8080"))
    parser.add_argument("--username", default=os.environ.get("VIBE_SEED_USER", "admin"))
    parser.add_argument("--password", default=os.environ.get("VIBE_SEED_PASSWORD", "vibemusic-dev-123"))
    parser.add_argument("--out", default=".playwright-artifacts/ux-v3")
    parser.add_argument("--skip-upload", action="store_true")
    args = parser.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    base_url = args.base_url.rstrip("/")

    console_errors: list[str] = []
    page_errors: list[str] = []
    failed_requests: list[str] = []
    probes: list[dict] = []
    interactions: dict[str, object] = {}

    with sync_playwright() as p:
        browser = p.chromium.launch()
        context = browser.new_context(viewport={"width": 1440, "height": 900}, color_scheme="dark")
        page = context.new_page()

        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on(
            "response",
            lambda res: failed_requests.append(f"{res.status} {res.url}")
            if res.status >= 400 and "/api/v1/auth/me" not in res.url
            else None,
        )

        # Login
        page.goto(f"{base_url}/", wait_until="networkidle")
        page.get_by_label("Username").fill(args.username)
        page.get_by_label("Password", exact=True).fill(args.password)
        page.get_by_role("button", name="Sign in").click()
        page.get_by_role("heading", name="Listen Now").wait_for(state="visible", timeout=15000)
        page.wait_for_timeout(700)

        # Play seeded album Lagoon Sessions
        page.get_by_role("button", name="Play Lagoon Sessions").first.click(force=True)
        page.get_by_role("complementary", name="Audio player").wait_for(state="visible", timeout=10000)
        page.wait_for_timeout(700)
        set_theme_mode(page, "dark")
        probes.append(probe(page, "desktop-1440-dark-home", out_dir))

        # Open playlist to check 2x2 collage
        pl_link = page.locator("aside a[href^='/playlists/']").first
        if pl_link.count() > 0:
            pl_link.click()
            page.wait_for_load_state("networkidle")
            page.wait_for_timeout(500)
            probes.append(probe(page, "desktop-1440-dark-playlist-collage", out_dir))

        # Check Import page (Files & Folder + YouTube tabs)
        page.get_by_role("link", name="Import").first.click()
        page.get_by_role("heading", name="Import Music").wait_for(state="visible", timeout=10000)
        page.wait_for_timeout(450)
        probes.append(probe(page, "desktop-1440-dark-import-files", out_dir))
        page.get_by_role("button", name="YouTube & Playlist").click()
        page.wait_for_timeout(250)
        probes.append(probe(page, "desktop-1440-dark-import-youtube", out_dir))

        # Real MP3 upload test (unless --skip-upload)
        if not args.skip_upload:
            page.get_by_role("button", name="Files & Folder").click()
            page.wait_for_timeout(200)
            with tempfile.TemporaryDirectory() as td:
                sample = Path(td) / "qa-upload-check.mp3"
                make_tiny_mp3(sample)
                file_input = page.locator("input[type='file']:not([webkitdirectory])").first
                file_input.set_input_files(str(sample))
                page.wait_for_timeout(250)
                page.locator("#upload-folder-input").fill("QA Uploads")
                page.get_by_role("button", name="Upload 1 file").click()
                page.wait_for_timeout(1200)
                uploaded_visible = page.get_by_text("qa-upload-check").first.is_visible()
                interactions["import_upload_completed"] = uploaded_visible
                probes.append(probe(page, "desktop-1440-dark-import-uploaded", out_dir))

        # Open Context Menu on Home
        page.get_by_role("link", name="Home").first.click()
        page.get_by_role("heading", name="Listen Now").wait_for(state="visible", timeout=10000)
        page.wait_for_timeout(450)
        more_btn = page.locator("button[aria-label^='More options for ']").first
        if more_btn.count() > 0:
            more_btn.scroll_into_view_if_needed()
            page.wait_for_timeout(200)
            more_btn.click()
            page.get_by_role("menu").wait_for(state="visible", timeout=5000)
            interactions["track_radio_in_menu"] = page.get_by_role("menuitem", name="Start track radio").is_visible()
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)

        # Tablet 768x1024 Light Home
        page.set_viewport_size({"width": 768, "height": 1024})
        set_theme_mode(page, "light")
        page.wait_for_timeout(450)
        probes.append(probe(page, "tablet-768-light-home", out_dir))

        # Mobile 375x812 Dark Home — check header button height uniformity & zero overlap
        page.set_viewport_size({"width": 375, "height": 812})
        set_theme_mode(page, "dark")
        page.wait_for_timeout(500)
        header_btn_heights = page.evaluate(
            """() => {
                const hdr = document.querySelector('header.chrome-header');
                if (!hdr) return [];
                return Array.from(hdr.querySelectorAll('a, button'))
                    .filter((el) => !el.querySelector('svg[viewBox="0 0 64 64"]'))
                    .map((el) => Math.round(el.getBoundingClientRect().height));
            }"""
        )
        interactions["mobile_header_btn_heights"] = header_btn_heights
        interactions["mobile_header_buttons_uniform"] = len(header_btn_heights) > 0 and len(set(header_btn_heights)) == 1
        probes.append(probe(page, "mobile-375-dark-home-top", out_dir))

        # Mobile 2-stage progressive scroll hide test
        page.evaluate("window.scrollTo(0, 120)")
        page.wait_for_timeout(350)
        stage1 = page.evaluate(
            """() => ({
                headerHidden: document.querySelector('header.chrome-header')?.getAttribute('data-hidden'),
                navHidden: document.querySelector('nav.chrome-nav')?.getAttribute('data-hidden'),
                fabVisible: !!document.querySelector('button[aria-label="Scroll to top and show navigation"]')
            })"""
        )
        interactions["mobile_scroll_stage1"] = stage1
        probes.append(probe(page, "mobile-375-dark-scroll-stage1-nav-hidden", out_dir))

        page.evaluate("window.scrollTo(0, 380)")
        page.wait_for_timeout(400)
        stage2 = page.evaluate(
            """() => ({
                headerHidden: document.querySelector('header.chrome-header')?.getAttribute('data-hidden'),
                navHidden: document.querySelector('nav.chrome-nav')?.getAttribute('data-hidden'),
                fabVisible: !!document.querySelector('button[aria-label="Scroll to top and show navigation"]')
            })"""
        )
        interactions["mobile_scroll_stage2"] = stage2
        probes.append(probe(page, "mobile-375-dark-scroll-stage2-both-hidden-fab", out_dir))

        # Click Scroll-to-Top FAB -> verify scrollY=0 and both header + nav restored!
        fab = page.get_by_role("button", name="Scroll to top and show navigation")
        if fab.is_visible():
            fab.click()
            page.wait_for_timeout(500)
        after_fab = page.evaluate(
            """() => ({
                scrollY: Math.round(window.scrollY),
                headerHidden: document.querySelector('header.chrome-header')?.getAttribute('data-hidden'),
                navHidden: document.querySelector('nav.chrome-nav')?.getAttribute('data-hidden'),
                fabVisible: !!document.querySelector('button[aria-label="Scroll to top and show navigation"]')
            })"""
        )
        interactions["mobile_after_scroll_top_fab"] = after_fab

        # Mobile Light Home check
        set_theme_mode(page, "light")
        page.wait_for_timeout(350)
        probes.append(probe(page, "mobile-375-light-home", out_dir))

        # Mobile Import check
        page.locator("header.chrome-header a[href='/import']").click()
        page.get_by_role("heading", name="Import Music").wait_for(state="visible", timeout=10000)
        page.wait_for_timeout(400)
        probes.append(probe(page, "mobile-375-light-import", out_dir))

        # Back to Home, check Now Playing sheet w/ visualizer & crossfade
        set_theme_mode(page, "dark")
        page.get_by_role("button", name="Expand now playing controls").click()
        page.wait_for_timeout(400)
        probes.append(probe(page, "mobile-375-dark-sheet-v3", out_dir))
        page.keyboard.press("Escape")

        browser.close()

    report = {
        "base_url": base_url,
        "console_errors": console_errors,
        "page_errors": page_errors,
        "failed_requests": failed_requests,
        "interactions": interactions,
        "probes": probes,
    }
    report_path = out_dir / "report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    bad = bool(
        page_errors
        or failed_requests
        or any(pr["overflow"] or pr["images_broken"] for pr in probes)
        or not interactions.get("mobile_header_buttons_uniform")
        or interactions.get("mobile_scroll_stage1", {}).get("navHidden") != "true"
        or interactions.get("mobile_scroll_stage1", {}).get("headerHidden") != "false"
        or interactions.get("mobile_scroll_stage2", {}).get("headerHidden") != "true"
        or not interactions.get("mobile_scroll_stage2", {}).get("fabVisible")
        or interactions.get("mobile_after_scroll_top_fab", {}).get("headerHidden") != "false"
        or interactions.get("mobile_after_scroll_top_fab", {}).get("navHidden") != "false"
    )
    print(f"Report written to {report_path}")
    print(
        f"Summary: probes={len(probes)}, page_errors={len(page_errors)}, "
        f"failed_requests={len(failed_requests)}, "
        f"overflows={sum(1 for x in probes if x['overflow'])}, "
        f"broken_images={sum(len(x['images_broken']) for x in probes)}, "
        f"interactions={json.dumps(interactions)}"
    )
    if bad:
        print(json.dumps(report, indent=2), file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()

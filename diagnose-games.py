#!/usr/bin/env python3
"""Validate FO.Games feeds and produce a per-game launch diagnostics CSV."""
import csv
import json
import re
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
FEEDS = ["games.json", "new.json"]
OUT = ROOT / "diagnostics-report.csv"


def hits(path):
    payload = json.loads(path.read_text(encoding="utf-8"))
    return payload.get("segments", [{}])[0].get("hits", [])


def embed_src(embed):
    if not isinstance(embed, str):
        return ""
    match = re.search(r"<iframe\b[^>]*\bsrc=[\"']([^\"']+)[\"']", embed, re.I)
    return match.group(1).strip() if match else ""


def main():
    rows_by_id = {}
    feed_stats = {}
    for feed in FEEDS:
        records = hits(ROOT / feed)
        feed_stats[feed] = len(records)
        for record in records:
            raw_id = record.get("id", record.get("i"))
            game_id = "" if raw_id is None else str(raw_id).strip()
            direct = record.get("gameURL") or record.get("url") or record.get("launchUrl") or ""
            fallback = embed_src(record.get("embed"))
            launch_url = direct.strip() if isinstance(direct, str) else ""
            if not launch_url:
                launch_url = fallback
            parsed = urlparse(launch_url) if launch_url else None
            row = rows_by_id.setdefault(game_id or f"missing-{len(rows_by_id)}", {
                "id": game_id,
                "slug": record.get("slug", ""),
                "title": record.get("title", record.get("t", "")),
                "feeds": [],
                "schema": "full" if record.get("id") is not None else "compact",
                "launch_url": launch_url,
                "provider": parsed.netloc if parsed else "",
                "site_code_before_fix": "yes: script.js read i/t/u while feeds supplied id/title/images",
                "feed_data_issue": "none",
                "external_risk": "not confirmed by static inspection",
                "https": "yes" if parsed and parsed.scheme == "https" else "no",
                "url_present": "yes" if launch_url else "no",
            })
            row["feeds"].append(feed)
            if record.get("gameURL") and fallback and record["gameURL"] != fallback:
                row["feed_data_issue"] = "gameURL differs from embed src"
            if not game_id:
                row["feed_data_issue"] = "missing id"
            if not launch_url:
                row["feed_data_issue"] = "missing gameURL and iframe embed src"
            if parsed and parsed.scheme != "https":
                row["feed_data_issue"] = "non-HTTPS launch URL"
            if parsed and parsed.netloc and parsed.netloc not in {"playgama.com", "www.playgama.com"}:
                row["external_risk"] = "external provider; frame/runtime behavior requires browser validation"

    fields = ["id", "slug", "title", "feeds", "schema", "launch_url", "provider", "https", "url_present", "site_code_before_fix", "feed_data_issue", "external_risk"]
    with OUT.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        for row in sorted(rows_by_id.values(), key=lambda item: (item["id"] == "", item["id"])):
            row["feeds"] = ",".join(sorted(set(row["feeds"])))
            writer.writerow({key: row.get(key, "") for key in fields})

    invalid = [r for r in rows_by_id.values() if r["feed_data_issue"] != "none"]
    non_https = [r for r in rows_by_id.values() if r["https"] != "yes"]
    external = [r for r in rows_by_id.values() if "external provider" in r["external_risk"]]
    print(json.dumps({
        "feed_records": feed_stats,
        "unique_games": len(rows_by_id),
        "pre_fix_site_code_affected": len(rows_by_id),
        "feed_data_issues": len(invalid),
        "non_https_launch_urls": len(non_https),
        "non_playgama_external_providers": len(external),
        "report": str(OUT),
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

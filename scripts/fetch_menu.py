#!/usr/bin/env python3
"""Download today's Villanova dining menus from Nutrislice and save them as menu.json.

Uses only the Python standard library, so there is nothing to install.

    python scripts/fetch_menu.py                  # today's menus -> menu.json
    python scripts/fetch_menu.py --date 2026-12-01
    python scripts/fetch_menu.py --out somewhere/menu.json
"""

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

API = "https://villanovauniversity.api.nutrislice.com/menu/api"
CAMPUS_TZ = ZoneInfo("America/New_York")
ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "menu.json"
IMAGE_DIR = ROOT / "images"
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def get_json(url, tries=3):
    """GET a URL and parse the JSON body, retrying a couple of times on network errors."""
    request = urllib.request.Request(
        url, headers={"User-Agent": "NovaNutrition menu fetcher", "Accept": "application/json"}
    )
    for attempt in range(1, tries + 1):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except (urllib.error.URLError, TimeoutError) as err:
            if attempt == tries:
                raise
            print(f"  retrying after error: {err}", file=sys.stderr)
            time.sleep(2 * attempt)


def save_photo(school):
    """Download the location's photo into images/ and return its relative path (or None).

    The site loads photos from this repo, so phones never contact Nutrislice.
    """
    url = school.get("logo") or school.get("hero_image")
    if not url:
        return None
    IMAGE_DIR.mkdir(exist_ok=True)
    path = IMAGE_DIR / f"{school['slug']}.jpg"
    request = urllib.request.Request(url, headers={"User-Agent": "NovaNutrition menu fetcher"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            data = response.read()
    except (urllib.error.URLError, TimeoutError) as err:
        print(f"  photo skipped: {err}", file=sys.stderr)
        return path.relative_to(ROOT).as_posix() if path.exists() else None
    if not path.exists() or path.read_bytes() != data:
        path.write_bytes(data)
    return path.relative_to(ROOT).as_posix()


def hours_for(school, day):
    """Today's opening hours as {"open": "07:30", "close": "20:00"}, or None if closed all day."""
    key = DAYS[day.weekday()]
    if school.get("operating_status", "open") != "open" or not school.get(f"{key}_enabled", True):
        return None
    if school.get(f"{key}_is_24_hours"):
        return {"open": "00:00", "close": "24:00"}
    start, end = school.get(f"{key}_start"), school.get(f"{key}_end")
    if not start or not end:
        return None
    return {"open": start[:5], "close": end[:5]}


def parse_items(menu_items):
    """Turn Nutrislice's flat item list into [{station, items: [...]}, ...].

    Nutrislice sends station headers and foods in one list: a header row
    (is_station_header / is_section_title) is followed by the foods under it.
    """
    stations = []
    current = None
    for row in menu_items:
        if row.get("is_station_header") or row.get("is_section_title"):
            current = {"station": (row.get("text") or "Other").strip(), "items": []}
            stations.append(current)
            continue

        food = row.get("food")
        if not food or not food.get("name"):
            continue
        if current is None:
            current = {"station": "Other", "items": []}
            stations.append(current)

        nutrition = food.get("rounded_nutrition_info") or {}
        size = food.get("serving_size_info") or {}
        serving = " ".join(
            str(part).strip()
            for part in (size.get("serving_size_amount"), size.get("serving_size_unit"))
            if part
        )
        calories = nutrition.get("calories")
        current["items"].append(
            {
                # The menu row id is unique; the food id is not (one food can be
                # listed twice in different sizes).
                "id": str(row.get("id") or food.get("id")),
                "name": food["name"].strip(),
                "calories": round(calories) if isinstance(calories, (int, float)) else None,
                "serving": serving or None,
            }
        )
    return [s for s in stations if s["items"]]


def fetch_day(day):
    """Return the list of dining halls with their meals for one date."""
    schools = get_json(f"{API}/schools/")
    halls = []
    for school in schools:
        meals = []
        for menu_type in school.get("active_menu_types") or []:
            url = (
                f"{API}/weeks/school/{school['slug']}/menu-type/{menu_type['slug']}/"
                f"{day.year}/{day.month:02d}/{day.day:02d}/"
            )
            print(f"Fetching {school['name']} / {menu_type['name']}")
            try:
                week = get_json(url)
            except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as err:
                print(f"  skipped: {err}", file=sys.stderr)
                continue
            today = next((d for d in week.get("days", []) if d.get("date") == day.isoformat()), None)
            stations = parse_items(today.get("menu_items", [])) if today else []
            if stations:
                meals.append({"meal": menu_type["name"], "stations": stations})
        halls.append(
            {
                "hall": school["name"],
                "slug": school["slug"],
                "address": (school.get("address") or "").strip() or None,
                "photo": save_photo(school),
                "hours": hours_for(school, day),
                "meals": meals,
            }
        )
    return halls


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--date", help="YYYY-MM-DD (default: today on campus)")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="where to write menu.json")
    args = parser.parse_args()

    day = date.fromisoformat(args.date) if args.date else datetime.now(CAMPUS_TZ).date()
    halls = fetch_day(day)

    data = {
        "date": day.isoformat(),
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "halls": halls,
    }
    args.out.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    count = sum(len(s["items"]) for h in halls for m in h["meals"] for s in m["stations"])
    print(f"Wrote {args.out} with {len(halls)} dining halls and {count} items for {day}.")


if __name__ == "__main__":
    main()

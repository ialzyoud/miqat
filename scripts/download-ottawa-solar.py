"""Print one Ottawa solar ephemeris in Miqat's JSON import format."""

import argparse
import csv
import json
from datetime import date, datetime, time, timedelta, timezone
from urllib.parse import urlencode
from urllib.request import urlopen
from zoneinfo import ZoneInfo


TIMEZONE = "America/Toronto"
LATITUDE = 45.4215
LONGITUDE = -75.6972
# Standard airless elevation of the Sun's center at apparent sunrise and sunset.
HORIZON = -50 / 60
HOURS = [
    "الشروق", "البكور", "الغدوة", "الضحى", "الهاجرة", "الظهيرة",
    "الرواح", "العصر", "القصر", "الأصيل", "العشي", "الغروب",
]


def horizons_url(start, end):
    params = {
        "COMMAND": "10",
        "EPHEM_TYPE": "OBSERVER",
        "CENTER": "coord@399",
        "COORD_TYPE": "GEODETIC",
        "SITE_COORD": f"{LONGITUDE},{LATITUDE},0",
        "START_TIME": start.strftime("%Y-%m-%d %H:%M:%S"),
        "STOP_TIME": end.strftime("%Y-%m-%d %H:%M:%S"),
        "STEP_SIZE": "86400",
        "QUANTITIES": "4,42",
        "APPARENT": "AIRLESS",
        "ANG_FORMAT": "HMS",
        "TIME_DIGITS": "SECONDS",
        "CSV_FORMAT": "YES",
    }
    query = urlencode({"format": "json", **{key: f"'{value}'" for key, value in params.items()}})
    return f"https://ssd.jpl.nasa.gov/api/horizons.api?{query}"


def clock(seconds):
    return f"{seconds // 3600:02}:{seconds // 60 % 60:02}:{seconds % 60:02}"


def hours_to_degrees(value):
    hours, minutes, seconds = map(float, value.lstrip("+-").split())
    magnitude = 15 * (hours + minutes / 60 + seconds / 3600)
    return -magnitude if value.startswith("-") else magnitude


def parse_positions(payload, start):
    if payload.get("error"):
        raise ValueError(payload["error"])
    _, start_marker, table = payload["result"].partition("$$SOE")
    table, end_marker, _ = table.partition("$$EOE")
    if not (start_marker and end_marker):
        raise ValueError("Horizons returned no ephemeris table")

    positions = []
    for index, row in enumerate(csv.reader(table.strip().splitlines(), skipinitialspace=True)):
        timestamp, _, _, azimuth, elevation, hour_angle, *_ = row
        expected = start + timedelta(seconds=index)
        if timestamp.removesuffix(".000") != expected.strftime("%Y-%b-%d %H:%M:%S"):
            raise ValueError(f"Unexpected Horizons timestamp: {timestamp}")
        positions.append({
            "time": clock(index),
            "azimuth": float(azimuth),
            "elevation": float(elevation),
            "hourAngle": round(hours_to_degrees(hour_angle), 6),
        })
    if len(positions) != 86401:
        raise ValueError("Expected 86,400 seconds plus the following midnight")
    return positions


def daylight_bounds(positions):
    crossings = []
    for index, (before, after) in enumerate(zip(positions, positions[1:])):
        low = before["elevation"]
        high = after["elevation"]
        if (low < HORIZON) != (high < HORIZON):
            fraction = (HORIZON - low) / (high - low)
            crossings.append((round(index + fraction), high > low))
    if [rising for _, rising in crossings] != [True, False]:
        raise ValueError("Expected one sunrise followed by one sunset")
    return crossings[0][0], crossings[1][0]


def download(day):
    zone = ZoneInfo(TIMEZONE)
    start = datetime.combine(day, time.min, zone).astimezone(timezone.utc)
    end = datetime.combine(day + timedelta(days=1), time.min, zone).astimezone(timezone.utc)
    if end - start != timedelta(days=1):
        raise ValueError("This export format requires a 24-hour local day")

    url = horizons_url(start, end)
    with urlopen(url, timeout=120) as response:
        positions = parse_positions(json.load(response), start)
    sunrise, sunset = daylight_bounds(positions)
    return {
        "city": "أوتاوا، كندا",
        "date": day.isoformat(),
        "timezone": TIMEZONE,
        "demo": False,
        "source": "NASA JPL Horizons (DE441)",
        "sourceUrl": url,
        "coordinates": {"latitude": LATITUDE, "longitude": LONGITUDE, "heightKm": 0},
        "sampleIntervalSeconds": 1,
        "sunrise": clock(sunrise),
        "sunset": clock(sunset),
        "hours": [
            {"name": name, "start": clock(sunrise + round(index * (sunset - sunrise) / 12))}
            for index, name in enumerate(HOURS)
        ],
        "prayers": [],
        "positions": positions,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("date", type=date.fromisoformat, help="Ottawa date (YYYY-MM-DD)")
    dataset = download(parser.parse_args().date)
    positions = dataset.pop("positions")
    header = json.dumps(dataset, ensure_ascii=False, indent=2)
    rows = ",\n".join("    " + json.dumps(position, ensure_ascii=False) for position in positions)
    print(header[:-2] + ',\n  "positions": [\n' + rows + "\n  ]\n}")


if __name__ == "__main__":
    main()

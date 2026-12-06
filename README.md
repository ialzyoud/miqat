# miqat

Miqat ships a [NASA JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) solar ephemeris for Ottawa on December 6, 2026. The browser loads one JSON file and interpolates the minute samples against Ottawa local time. On other dates, the dashboard opens the saved trajectory in preview mode. Use the JSON file picker to load a different day's dataset.

The export contains azimuth, airless elevation, and local apparent hour angle in degrees. The exporter derives sunrise and sunset from the solar center crossing −50 arcminutes of airless elevation and divides the interval into twelve equal daylight hours. Prayer times require their own source. The [U.S. Naval Observatory daily table](https://aa.usno.navy.mil/api/rstt/oneday?date=2026-12-06&coords=45.4215,-75.6972&tz=-5) provides a separate reference for sunrise and sunset.

Use this command to export another 24-hour local date for Ottawa.

```sh
python3 scripts/download-ottawa-solar.py 2026-12-07 > ottawa-2026-12-07.json
```

Import the resulting JSON in the browser or replace `data/solar.json` to change the published date. The exporter currently requires a day without a daylight saving time transition.

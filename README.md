# miqat

Miqat is an Arabic and English solar clock. It loads one [NASA JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) ephemeris for Ottawa on December 6, 2026 and displays solar elevation, azimuth, and local apparent hour angle to two decimal places. The dataset contains 86,401 one-second samples including the following midnight. Each dashboard tick reads the corresponding JPL position.

The dashboard follows Ottawa local time on the dataset date. Select any of the twelve seasonal hours to explore the day. On other dates, the dashboard opens the saved trajectory in preview mode, where Play advances from the selected time at real-time speed.

The exporter derives sunrise and sunset from the solar center crossing −50 arcminutes of airless elevation and divides the interval into twelve equal daylight hours. The [U.S. Naval Observatory daily table](https://aa.usno.navy.mil/api/rstt/oneday?date=2026-12-06&coords=45.4215,-75.6972&tz=-5) provides a separate reference for sunrise and sunset.

Use this command to export another 24-hour local date for Ottawa.

```sh
python3 scripts/download-ottawa-solar.py 2026-12-07 > ottawa-2026-12-07.json
```

Replace `data/solar.json` to change the published date. The exporter currently requires a day without a daylight saving time transition.

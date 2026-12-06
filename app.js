const $ = id => document.getElementById(id);
const ordinals = [
  'الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة',
  'السابعة', 'الثامنة', 'التاسعة', 'العاشرة', 'الحادية عشرة', 'الثانية عشرة',
];
const validTime = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value);
let data;
let previewTime = null;
let replayStartedAt = null;
let refreshTimer;

function seconds(value) {
  const [hours, minutes, seconds = 0] = value.split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds;
}

function formatClock(time) {
  return [Math.floor(time / 3600), Math.floor(time / 60) % 60, time % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

function formatAngle(value) {
  const magnitude = Math.abs(value).toFixed(2);
  return `${value < 0 && magnitude !== '0.00' ? '−' : ''}${magnitude}°`;
}

function prepare(dataset) {
  if (!dataset || !/^\d{4}-\d{2}-\d{2}$/.test(dataset.date) || typeof dataset.timezone !== 'string'
      || !Array.isArray(dataset.positions) || dataset.positions.length < 2
      || !Array.isArray(dataset.hours) || dataset.hours.length !== ordinals.length
      || !validTime(dataset.sunrise) || !validTime(dataset.sunset)) {
    throw Error('Invalid solar dataset');
  }

  const sunrise = seconds(dataset.sunrise);
  const sunset = seconds(dataset.sunset);
  if (sunrise >= sunset) throw Error('Invalid daylight bounds');

  const positions = dataset.positions.map((row, index) => {
    const isMidnightBoundary = row?.time === '24:00:00' && index === dataset.positions.length - 1;
    if ((!validTime(row?.time) && !isMidnightBoundary)
        || !Number.isFinite(row.elevation) || Math.abs(row.elevation) > 90
        || !Number.isFinite(row.hourAngle) || Math.abs(row.hourAngle) > 180
        || !Number.isFinite(row.azimuth) || row.azimuth < 0 || row.azimuth >= 360) {
      throw Error('Invalid solar position');
    }
    return { ...row, at: seconds(row.time) };
  });
  const hours = dataset.hours.map(row => {
    if (!validTime(row?.start)) throw Error('Invalid seasonal hour');
    return seconds(row.start);
  });

  if (positions.some((row, index) => index > 0 && row.at <= positions[index - 1].at)
      || hours.some((start, index) => index > 0 && start <= hours[index - 1])) {
    throw Error('Times must be strictly increasing');
  }
  if (positions[0].at > sunrise || positions[positions.length - 1].at < sunset
      || hours[0] !== sunrise || hours[hours.length - 1] >= sunset) {
    throw Error('Incomplete daylight coverage');
  }

  const clock = new Intl.DateTimeFormat('en-CA', {
    timeZone: dataset.timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  return { date: dataset.date, sunrise, sunset, positions, hours, clock };
}

function localTime() {
  const parts = Object.fromEntries(data.clock.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    at: seconds(`${parts.hour}:${parts.minute}:${parts.second}`),
  };
}

function interpolateAngle(before, after, fraction, minimum) {
  const delta = (after - before + 540) % 360 - 180;
  return (before + delta * fraction - minimum + 360) % 360 + minimum;
}

function positionAt(time) {
  const { positions } = data;
  let low = 0;
  let high = positions.length - 1;
  if (time < positions[low].at || time > positions[high].at) return null;

  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (positions[middle].at <= time) low = middle;
    else high = middle;
  }

  const before = positions[low];
  const after = positions[high];
  if (time === before.at) return before;
  if (time === after.at) return after;

  const fraction = (time - before.at) / (after.at - before.at);
  return {
    elevation: before.elevation + fraction * (after.elevation - before.elevation),
    hourAngle: interpolateAngle(before.hourAngle, after.hourAngle, fraction, -180),
    azimuth: interpolateAngle(before.azimuth, after.azimuth, fraction, 0),
  };
}

function plotX(time) {
  return 14 + 572 * (time - data.sunrise) / (data.sunset - data.sunrise);
}

function plotY(elevation) {
  const fraction = (elevation - data.plotMinimum) / (data.plotPeak - data.plotMinimum);
  return 140 - 118 * Math.max(0, fraction);
}

function drawDay() {
  const { sunrise, sunset, positions, hours } = data;
  const daylight = positions.filter(row => row.at > sunrise && row.at < sunset);
  const risePosition = positionAt(sunrise);
  const setPosition = positionAt(sunset);
  daylight.unshift({ ...risePosition, at: sunrise });
  daylight.push({ ...setPosition, at: sunset });
  data.plotMinimum = Math.min(risePosition.elevation, setPosition.elevation);
  data.plotPeak = daylight.reduce((peak, row) => Math.max(peak, row.elevation), data.plotMinimum + 1);
  const path = daylight.map((row, index) =>
    `${index ? 'L' : 'M'}${plotX(row.at)} ${plotY(row.elevation)}`).join(' ');
  $('trail').setAttribute('d', path);
  $('area').setAttribute('d', `${path}V140H14Z`);

  $('marks').replaceChildren(...[...hours, sunset].map(start => {
    const mark = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    mark.setAttribute('cx', plotX(start));
    mark.setAttribute('cy', 140);
    mark.setAttribute('r', 2);
    mark.setAttribute('fill', '#ae894d');
    return mark;
  }));

  $('hours').replaceChildren(...hours.map((start, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = index + 1;
    button.setAttribute('aria-label', `الساعة ${ordinals[index]} · Hour ${index + 1}`);
    button.title = formatClock(start);
    button.onclick = () => {
      previewTime = start;
      replayStartedAt = null;
      render();
    };
    return button;
  }));

  for (const [id, at] of [['sunrise', sunrise], ['sunset', sunset]]) {
    $(id).dateTime = formatClock(at);
    $(id).textContent = formatClock(Math.round(at / 60) * 60).slice(0, 5);
    $(id).title = $(id).dateTime;
  }

  const duration = Math.round((sunset - sunrise) / hours.length);
  $('duration').textContent = `${Math.floor(duration / 60)}m ${duration % 60}s`;
}

function setBilingual(id, english, arabic) {
  const element = $(id);
  const label = `${english} · ${arabic}`;
  if (element.textContent === label) return;
  const first = document.createElement('span');
  first.lang = 'en';
  first.textContent = english;
  const second = document.createElement('span');
  second.dir = 'rtl';
  second.textContent = arabic;
  element.replaceChildren(first, ' · ', second);
}

function replayTime() {
  const elapsed = Math.floor((performance.now() - replayStartedAt) / 1000);
  return Math.min(data.sunset, previewTime + elapsed);
}

function render() {
  const now = localTime();
  const availableToday = now.date === data.date;
  if (!availableToday && previewTime === null) {
    previewTime = Math.floor((data.hours[4] + data.hours[5]) / 2);
  }
  const live = previewTime === null;
  const time = live ? now.at : replayStartedAt !== null ? replayTime() : previewTime;
  if (replayStartedAt !== null && time === data.sunset) {
    replayStartedAt = null;
    previewTime = time;
  }
  const replaying = replayStartedAt !== null;
  setBilingual('mode', live ? 'Current time' : 'Day preview', live ? 'الوقت الحالي' : 'استعراض اليوم');
  $('clock').dateTime = formatClock(time);
  $('clock').textContent = $('clock').dateTime;
  $('live').hidden = live || !availableToday;
  $('replay').hidden = live;
  setBilingual('replay', replaying ? 'Pause' : 'Play', replaying ? 'إيقاف مؤقت' : 'تشغيل');

  const daylight = time >= data.sunrise && time < data.sunset;
  const hour = daylight ? data.hours.findIndex((start, index) =>
    start <= time && time < (data.hours[index + 1] ?? data.sunset)) : -1;
  $('season-ar').textContent = hour >= 0 ? `الساعة ${ordinals[hour]}`
    : time < data.sunrise ? 'قبل الشروق' : 'بعد الغروب';
  $('season-en').textContent = hour >= 0 ? `Hour ${hour + 1} of ${data.hours.length}`
    : time < data.sunrise ? 'Before sunrise' : 'After sunset';
  Array.from($('hours').children).forEach((button, index) => {
    button.setAttribute('aria-pressed', String(index === hour));
  });

  const position = positionAt(time);
  $('elevation').textContent = position ? formatAngle(position.elevation) : '—';
  $('azimuth').textContent = position ? formatAngle(position.azimuth) : '—';
  $('angle').textContent = position ? formatAngle(position.hourAngle) : '—';
  if (position) {
    const earlier = positionAt(time - 1) ?? position;
    const later = positionAt(time + 1) ?? position;
    const change = later.elevation - earlier.elevation;
    if (change > 0) setBilingual('trend', '↑ Rising', 'صعود');
    else if (change < 0) setBilingual('trend', '↓ Falling', 'هبوط');
    else setBilingual('trend', 'Steady', 'ثابت');
  }
  $('trend').hidden = !position;

  $('trajectory').toggleAttribute('data-playing', live || replaying);
  const marker = $('sun');
  const showMarker = position && time >= data.sunrise && time <= data.sunset;
  marker.setAttribute('visibility', showMarker ? 'visible' : 'hidden');
  if (showMarker) {
    marker.style.transform = `translate(${plotX(time)}px, ${plotY(position.elevation)}px)`;
  }
}

async function loadDay() {
  const response = await fetch('./data/solar.json');
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  data = prepare(await response.json());
  $('date').dateTime = data.date;
  $('date').textContent = new Intl.DateTimeFormat('en-CA', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${data.date}T00:00:00Z`));
  drawDay();
  render();
  $('dashboard').hidden = false;
  $('load-status').hidden = true;
  $('live').onclick = () => {
    previewTime = null;
    replayStartedAt = null;
    render();
  };
  $('replay').onclick = () => {
    if (replayStartedAt === null) {
      if (previewTime === data.sunset) previewTime = data.sunrise;
      replayStartedAt = performance.now();
      clearInterval(refreshTimer);
      refreshTimer = setInterval(render, 1000);
    } else {
      previewTime = replayTime();
      replayStartedAt = null;
    }
    render();
  };
  refreshTimer = setInterval(render, 1000);
}

loadDay().catch(() => {
  setBilingual('load-status', 'Solar data unavailable', 'بيانات الشمس غير متاحة');
});

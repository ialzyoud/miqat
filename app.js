const $ = id => document.getElementById(id);
const slider = $('slider');
const validTime = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value);

function seconds(value) {
  const [hours, minutes, seconds = 0] = value.split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds;
}

function format(time) {
  return [Math.floor(time / 3600), Math.floor(time / 60) % 60, time % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

let data;
let live = false;

function prepare(dataset) {
  if (!dataset || typeof dataset.city !== 'string' || typeof dataset.source !== 'string'
      || typeof dataset.demo !== 'boolean' || !/^\d{4}-\d{2}-\d{2}$/.test(dataset.date)
      || typeof dataset.timezone !== 'string'
      || !Array.isArray(dataset.positions) || dataset.positions.length < 2
      || !Array.isArray(dataset.hours) || dataset.hours.length !== 12
      || !Array.isArray(dataset.prayers)) {
    throw Error('Invalid dataset');
  }

  if (!validTime(dataset.sunrise) || !validTime(dataset.sunset)) throw Error('Invalid daylight');
  const sunrise = seconds(dataset.sunrise);
  const sunset = seconds(dataset.sunset);
  if (sunrise >= sunset) throw Error('Invalid daylight');

  const positions = dataset.positions.map((row, index) => {
    const isMidnightBoundary = row?.time === '24:00:00' && index === dataset.positions.length - 1;
    if ((!validTime(row?.time) && !isMidnightBoundary)
        || !Number.isFinite(row.elevation) || Math.abs(row.elevation) > 90
        || !Number.isFinite(row.hourAngle) || Math.abs(row.hourAngle) > 180) {
      throw Error('Invalid solar position');
    }
    return { ...row, at: seconds(row.time) };
  });

  function prepareSchedule(rows, key) {
    return rows.map(row => {
      if (!validTime(row?.[key]) || typeof row.name !== 'string') throw Error('Invalid schedule');
      return { ...row, at: seconds(row[key]) };
    });
  }

  const hours = prepareSchedule(dataset.hours, 'start');
  const prayers = prepareSchedule(dataset.prayers, 'time');
  for (const rows of [positions, hours, prayers]) {
    if (rows.some((row, index) => index > 0 && row.at <= rows[index - 1].at)) {
      throw Error('Times must be strictly increasing');
    }
  }

  if (positions[0].at > sunrise || positions[positions.length - 1].at < sunset
      || hours[0].at !== sunrise || hours[hours.length - 1].at >= sunset) {
    throw Error('Incomplete daylight coverage');
  }

  const clock = new Intl.DateTimeFormat('en-CA', {
    timeZone: dataset.timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });

  return { ...dataset, sunrise, sunset, positions, hours, prayers, clock };
}

function localTime() {
  const parts = Object.fromEntries(data.clock.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    at: seconds(`${parts.hour}:${parts.minute}:${parts.second}`),
  };
}

function positionAt(time) {
  const positions = data.positions;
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
  // Interpolate through the shortest arc across the midnight ±180° boundary.
  const delta = (after.hourAngle - before.hourAngle + 540) % 360 - 180;
  return {
    elevation: before.elevation + fraction * (after.elevation - before.elevation),
    hourAngle: (before.hourAngle + fraction * delta + 540) % 360 - 180,
  };
}

function plotX(time) {
  return 20 + 300 * (time - data.sunrise) / (data.sunset - data.sunrise);
}

function plotY(elevation) {
  return 146 - 118 * Math.max(0, elevation) / data.peakElevation;
}

function drawDay() {
  const { sunrise, sunset, positions, hours } = data;
  const daylight = positions.filter(row => row.at > sunrise && row.at < sunset);
  daylight.unshift({ ...positionAt(sunrise), at: sunrise });
  daylight.push({ ...positionAt(sunset), at: sunset });
  data.peakElevation = daylight.reduce((peak, row) => Math.max(peak, row.elevation), 1);
  $('trail').setAttribute('d', daylight.map((row, index) =>
    `${index ? 'L' : 'M'}${plotX(row.at)} ${plotY(row.elevation)}`).join(' '));

  $('marks').replaceChildren(...hours.map(hour => {
    const mark = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    mark.setAttribute('cx', plotX(hour.at));
    mark.setAttribute('cy', 146);
    mark.setAttribute('r', 2);
    mark.setAttribute('fill', '#ddbc7e');
    return mark;
  }));

  $('hours').replaceChildren(...hours.map((hour, index) => {
    const button = document.createElement('button');
    button.textContent = `${index + 1} · ${hour.name} ${hour.start}`;
    button.onclick = () => {
      live = false;
      slider.value = hour.at;
      render();
    };
    return button;
  }));

  $('prayers').replaceChildren(...data.prayers.map(prayer => {
    const row = document.createElement('div');
    const name = document.createElement('span');
    name.textContent = prayer.name;
    row.append(name, document.createElement('span'));
    return row;
  }));
}

function load(dataset, followClock = false) {
  data = prepare(dataset);
  live = followClock && localTime().date === data.date;
  $('place').textContent = `${data.city} · ${data.date}`;
  slider.min = data.sunrise;
  slider.max = data.sunset;
  slider.step = 1;
  slider.value = data.hours[3].at;
  drawDay();
  render();
}

function render() {
  if (!data) return;
  const now = localTime();
  const time = live ? now.at : Number(slider.value);
  const stale = live && now.date !== data.date;
  const { demo, sunrise, sunset, hours, prayers } = data;
  const notice = [
    demo && 'بيانات توضيحية فقط — ليست مواقيت صلاة معتمدة.',
    stale && 'لا توجد بيانات لهذا اليوم.',
    live ? 'الوقت الحالي' : 'وضع الاستعراض',
    data.source,
  ].filter(Boolean).join(' · ');
  if ($('notice').textContent !== notice) $('notice').textContent = notice;

  $('clock').textContent = format(time);
  if (live) slider.value = Math.max(sunrise, Math.min(sunset, time));
  const daylight = !stale && time >= sunrise && time <= sunset;
  const hour = daylight && time < sunset ? hours.filter(row => row.at <= time).length - 1 : -1;
  $('period').textContent = stale ? 'البيانات غير متاحة'
    : hour >= 0 ? `وقت ${hours[hour].name}`
    : time < sunrise ? 'قبل الشروق' : 'بعد الغروب';
  $('hour').textContent = hour >= 0 ? `الساعة ${hour + 1} من 12` : '—';
  Array.from($('hours').children).forEach((button, index) => button.classList.toggle('active', index === hour));

  const position = stale ? null : positionAt(time);
  $('angle').textContent = position ? `${position.hourAngle.toFixed(2)}°` : '—';
  $('elevation').textContent = position ? `${position.elevation.toFixed(2)}°` : '—';
  $('sun').style.display = position && daylight ? '' : 'none';
  if (position && daylight) {
    $('sun').setAttribute('cx', plotX(time));
    $('sun').setAttribute('cy', plotY(position.elevation));
  }

  const next = stale ? undefined : prayers.find(row => row.at > time);
  if (next) {
    $('next').textContent = `صلاة ${next.name}`;
    $('remaining').textContent = `${next.time} · متبقي ${format(next.at - time)}`;
  } else {
    $('next').textContent = stale || !prayers.length ? 'مواقيت الصلاة غير متاحة'
      : 'لا توجد صلاة قادمة في بيانات اليوم';
    $('remaining').textContent = '—';
  }
  Array.from($('prayers').children).forEach((row, index) => {
    row.classList.toggle('active', prayers[index] === next);
    row.lastElementChild.textContent = stale ? '—' : prayers[index].time;
  });
}

slider.oninput = () => {
  live = false;
  render();
};
$('live').onclick = () => {
  live = true;
  render();
};
$('import').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    load(JSON.parse(await file.text()));
  } catch (error) {
    live = false;
    $('notice').textContent = `تعذر تحميل البيانات: ${error.message}`;
  }
};
fetch('./data/solar.json').then(response => {
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  return response.json();
}).then(dataset => {
  if (!data) load(dataset, true);
}).catch(error => {
  if (!data) $('notice').textContent = `تعذر تحميل البيانات: ${error.message}`;
});
setInterval(() => {
  if (live) render();
}, 1000);

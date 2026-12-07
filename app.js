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
  const prayers = (dataset.prayers ?? []).filter(row => prayerNames.includes(row?.name) && validTime(row.time))
    .map(row => ({ name: row.name, at: seconds(row.time), time: row.time })).sort((a,b) => a.at - b.at);
  const fajr = dataset.nextDayPrayers?.find(row => row.name === 'الفجر' && validTime(row.time));
  const tomorrow = new Date(dataset.date + 'T00:00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const nextFajr = fajr && dataset.nextDayDate === tomorrow.toISOString().slice(0,10)
    ? {name: 'الفجر', time: fajr.time, at: 86400 + seconds(fajr.time)} : null;
  return { date: dataset.date, city: dataset.city, names: dataset.hours.map(row => row.name),
    sunrise, sunset, positions, hours, clock, prayers, nextFajr };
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

const prayerNames = ['الفجر','الظهر','العصر','المغرب','العشاء'];
const prayerIcons = ['☾','☀','◐','◒','☽'];

function arcPoint(progress, radius = 212) {
  const angle = Math.PI * (1 - progress);
  return [260 + radius * Math.cos(angle), 230 - radius * Math.sin(angle)];
}

function svg(tag, attrs, label = '') {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  node.textContent = label;
  return node;
}

function drawDay() {
  const {sunrise,sunset,hours} = data;
  hours.forEach((start,index) => {
    const group = svg('g',{});
    const first = arcPoint((index + .05)/12);
    const last = arcPoint((index + .95)/12);
    const [x,y] = arcPoint((index + .5)/12,190);
    group.append(svg('path',{d:'M'+first+' A212 212 0 0 1 '+last}),svg('text',{x,y},index+1));
    $('sectors').append(group);
  });
  for (const prayer of data.prayers) {
    if (!['الظهر','العصر','المغرب'].includes(prayer.name) || prayer.at < sunrise || prayer.at > sunset) continue;
    const progress = (prayer.at - sunrise)/(sunset - sunrise);
    const [cx,cy] = arcPoint(progress);
    const [x,y] = arcPoint(progress,157);
    $('events').append(svg('circle',{cx,cy,r:4}),svg('text',{x,y},prayer.name));
  }
  prayerNames.forEach((name,index) => {
    const row = document.createElement('li');
    row.className = 'row';
    const icon = document.createElement('i');
    icon.setAttribute('aria-hidden','true');
    icon.textContent = prayerIcons[index];
    const badge = document.createElement('small');
    const value = document.createElement('bdi');
    value.textContent = data.prayers.find(prayer => prayer.name === name)?.time ?? '—';
    row.append(icon,name,badge,value);
    $('schedule').append(row);
  });
  $('hours').replaceChildren(...hours.map((start, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    const number = document.createElement('em');
    number.textContent = index + 1;
    const name = document.createElement('b');
    name.textContent = data.names[index];
    const interval = document.createElement('small');
    interval.textContent = formatClock(start).slice(0,5)+' – '+formatClock(hours[index+1] ?? sunset).slice(0,5);
    button.append(number,name,interval);
    button.setAttribute('aria-label', `${data.names[index]} · Hour ${index + 1}`);
    button.title = formatClock(start);
    button.onclick = () => {
      previewTime = dayIndex*DAY + start;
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
  const label = `${arabic} · ${english}`;
  if (element.textContent === label) return;
  const first = document.createElement('span');
  first.lang = 'en';
  first.textContent = english;
  const second = document.createElement('span');
  second.dir = 'rtl';
  second.textContent = arabic;
  element.replaceChildren(second, ' · ', first);
}

const DAY = 86400;
const days = new Map();
let baseDay;
let dayIndex = 0;
let timeline = [];
let nightKey = '';
let edgeSunsets = {};
let edgeSunrises = {};

function selectDay(index) {
  data = days.get(index);
  dayIndex = index;
  $('date').dateTime = data.date;
  $('date').textContent = new Intl.DateTimeFormat('ar-EG', {
    weekday:'long', month:'long', day:'numeric', year:'numeric', timeZone:'UTC',
  }).format(new Date(data.date+'T00:00:00Z'));
  for (const id of ['schedule','events','sectors']) $(id).replaceChildren();
  drawDay();
}

function nightEvents(startDay) {
  const evening = days.get(startDay);
  const morning = days.get(startDay+1);
  const start = startDay*DAY + (evening?.sunset ?? (validTime(edgeSunsets[startDay]) ? seconds(edgeSunsets[startDay]) : NaN));
  const end = (startDay+1)*DAY + (morning?.sunrise ?? (validTime(edgeSunrises[startDay+1]) ? seconds(edgeSunrises[startDay+1]) : NaN));
  const prayer = (index,name) => timeline.find(row => row.day === index && row.name === name)?.absolute;
  const maghrib = prayer(startDay,'المغرب');
  const fajr = prayer(startDay+1,'الفجر');
  const isha = prayer(startDay,'العشاء');
  const span = fajr - maghrib;
  const division = ratio => span > 0 ? Math.round(maghrib + ratio*span) : undefined;
  const events = [
    ['المغرب',maghrib,true],['الشفق'],['الغسق'],['صلاة العشاء',isha,true],
    ['انقضاء الثلث الأول',division(1/3)],['منتصف الليل الشرعي',division(.5)],
    ['بداية الثلث الأخير',division(2/3)],['وقت السحر'],['صلاة الفجر',fajr,true]
  ].sort((a,b)=>(a[1] ?? Infinity)-(b[1] ?? Infinity));
  return {start,end,events,maghrib,fajr,isha,first:division(1/3),last:division(2/3)};
}

function wallClock(at) {
  return Number.isFinite(at) ? formatClock((at % DAY + DAY) % DAY) : '—';
}

function renderNight(at, startDay) {
  const n = nightEvents(startDay);
  const complete = Number.isFinite(n.start) && Number.isFinite(n.end);
  const timed = n.events.filter(event => Number.isFinite(event[1]));
  const key = String(startDay);
  if (nightKey !== key) {
    nightKey = key;
    $('night-grid').replaceChildren(...n.events.map(([name,time,prayer]) => {
      const card = document.createElement('article');
      card.classList.toggle('prayer-event',Boolean(prayer));
      const stamp = document.createElement('bdi');
      stamp.textContent = wallClock(time);
      card.append(name,stamp,document.createElement('small'));
      return card;
    }));
    $('night-arc').replaceChildren();
    if (complete) {
      const path = 'M48 230 A212 212 0 0 1 472 230';
      $('night-arc').append(svg('path',{d:path,fill:'none',stroke:'#36505A','stroke-width':8}),
        svg('path',{id:'elapsed',d:path,pathLength:1,fill:'none',stroke:'#998451','stroke-width':8}));
      timed.forEach(([name,time,prayer],index) => {
        if(time<n.start || time>n.end) return;
        const progress=(time-n.start)/(n.end-n.start);
        const [cx,cy]=arcPoint(progress);
        const [x,y]=arcPoint(progress,185);
        const mark=svg('circle',{cx,cy,r:4,fill:prayer?'#A9D8BE':'#E1C184'});
        mark.append(svg('title',{},name+' '+wallClock(time)));
        $('night-arc').append(mark,svg('text',{x,y},index+1));
      });
    }
    $('night-arc').append(svg('text',{x:64,y:254},'المغرب'),svg('text',{x:455,y:254},'الشروق'));
  }
  n.events.forEach(([name,time],index) => {
    const card=$('night-grid').children[index];
    card.firstChild.textContent = Number.isFinite(time) ? (index+1)+' · '+name : name;
    const active = at===time || (name==='بداية الثلث الأخير' && at>=n.last && at<n.fajr)
      || (name==='صلاة الفجر' && at>=n.fajr && at<n.end);
    card.classList.toggle('active',active);
    card.classList.toggle('passed',at>time);
    card.lastChild.textContent = !Number.isFinite(time) ? 'غير متاح' : active ? 'الآن' : at>time ? 'مضى' : 'قادم';
  });
  let period='الليل';
  if(at>=n.fajr) period='بين الفجر والشروق';
  else if(at>=n.last) period='الثلث الأخير من الليل';
  else if(at>=n.first) period='الثلث الثاني من الليل';
  else if(at>=n.maghrib && Number.isFinite(n.first)) period='الثلث الأول من الليل';
  const exact=timed.find(event=>event[1]===at);
  const soon=[['العشاء',n.isha],['الفجر',n.fajr]].find(([,t])=>t>at && t-at<=300);
  $('season-ar').textContent=period;
  $('detail').textContent=at===n.start?'غربت الشمس وبدأ الليل':exact?'حان وقت '+exact[0]:soon?'اقترب وقت صلاة '+soon[0]:'نحن الآن في '+period;
  $('range').textContent=wallClock(n.start)+' — '+wallClock(n.end);
  const values=[['طول الليل إلى الفجر',n.fajr-n.maghrib],['من الغروب إلى الشروق',n.end-n.start],
    ['المنقضي من الليل',at-n.start],['المتبقي للفجر',Math.max(0,n.fajr-at)],['المتبقي للشروق',n.end-at]];
  $('night-summary').replaceChildren(...values.map(([name,value])=>{
    const cell=document.createElement('div');
    const number=document.createElement('bdi');
    number.textContent=Number.isFinite(value)?formatClock(value):'—';
    cell.append(name,number);
    return cell;
  }));
  const progress=complete?(at-n.start)/(n.end-n.start):null;
  if(complete) $('elapsed').setAttribute('stroke-dasharray',progress+' 1');
  return progress;
}

function replayTime() {
  const elapsed = Math.floor((performance.now() - replayStartedAt) / 1000);
  return Math.min((Math.max(...days.keys())+1)*DAY-1, previewTime + elapsed);
}

function render() {
  const now = localTime();
  const today = Math.round((Date.parse(now.date)-Date.parse(baseDay))/86400000);
  const availableToday = days.has(today);
  if (!availableToday && previewTime === null) previewTime = days.get(0).hours[4];
  const live = previewTime === null;
  const absolute = live ? today*DAY+now.at : replayStartedAt !== null ? replayTime() : previewTime;
  const index = Math.floor(absolute/DAY);
  if(index !== dayIndex) selectDay(index);
  const time = absolute-index*DAY;
  if(replayStartedAt !== null && absolute === (Math.max(...days.keys())+1)*DAY-1) {
    previewTime=absolute;
    replayStartedAt=null;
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
  $('season-ar').textContent = daylight ? 'وقت '+data.names[hour] : 'الليل';
  $('detail').textContent = daylight ? 'الساعة '+ordinals[hour]+' من ساعات النهار الاثنتي عشرة' : 'الشمس تحت الأفق';
  $('range').textContent = daylight ? formatClock(data.hours[hour])+' — '+formatClock(data.hours[hour+1] ?? data.sunset) : '';
  Array.from($('hours').children).forEach((button,index) => {
    button.setAttribute('aria-pressed',String(index === hour));
    $('sectors').children[index].setAttribute('class', index === hour ? 'active' :
      time >= (data.hours[index+1] ?? data.sunset) ? 'elapsed' : '');
  });
  renderPrayers(time);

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
  $('meridian').textContent = !position ? '—' : position.hourAngle < 0 ? 'قبل الزوال' : position.hourAngle > 0 ? 'بعد الزوال' : 'عند الزوال';
  $('trend').hidden = !position;

  const modeChanged = document.body.classList.contains('night') === daylight;
  $('trajectory').toggleAttribute('data-playing', !modeChanged && (live || replaying));
  const marker = $('sun');
  const night = !daylight;
  document.body.classList.toggle('night',night);
  $('night-summary').hidden = $('night-grid').hidden = !night;
  $('night-arc').setAttribute('visibility',night?'visible':'hidden');
  $('grid-title').textContent=night?'مواقيت ومراحل الليل':'ساعات النهار';
  $('dial-title').textContent=night?'الوقت الحالي من الليل':'ساعة النهار';
  $('dial-en').textContent=night?'NIGHT CLOCK':'DAYLIGHT CLOCK';
  $('preview-night').textContent=night?'استعراض النهار':'استعراض الليل';
  $('trajectory').setAttribute('aria-label',night?'تقدّم الليل بين الغروب والشروق':'تقدّم النهار بين الشروق والغروب');
  if(night && position && position.elevation<0) $('trend').textContent='الشمس تحت الأفق';
  if(time===data.sunrise) $('detail').textContent='أشرقت الشمس وبدأ النهار';
  const progress=night ? renderNight(absolute,time<data.sunrise?index-1:index)
    : (time-data.sunrise)/(data.sunset-data.sunrise);
  const visible=progress!==null;
  for(const element of [marker,$('hand')]) element.setAttribute('visibility',visible?'visible':'hidden');
  if(visible) {
    const [x,y]=arcPoint(progress);
    marker.style.transform = `translate(${x}px, ${y}px)`;
    $('hand').style.transform = `rotate(${180*progress}deg)`;
  }

}

function renderPrayers(time) {
  const next = data.prayers.find(row => row.at > time) ?? data.nextFajr;
  const absolute=dayIndex*DAY+time;
  const previous=timeline.filter(row=>row.absolute<=absolute).at(-1);
  const bar=$('prayer-progress');
  bar.hidden=!(next && previous);
  if(!bar.hidden) bar.value=(absolute-previous.absolute)/(dayIndex*DAY+next.at-previous.absolute);
  const current = data.prayers.find(row => row.at === time);
  $('next').textContent = next ? 'صلاة '+next.name : 'المواقيت غير متاحة';
  $('when').textContent = next ? next.time : '';
  $('countdown').textContent = next ? formatClock(next.at-time) : '';
  $('prayer-note').textContent = current ? 'حان وقت صلاة '+current.name :
    next ? (next.at-time <= 300 ? 'اقترب وقت صلاة '+next.name : 'الوقت المتبقي') :
    data.prayers.length ? 'موعد الفجر التالي غير متاح' : 'لا تتوفر مواقيت صلاة لهذا اليوم.';
  Array.from($('schedule').children).forEach((row,index) => {
    const prayer = data.prayers.find(entry => entry.name === prayerNames[index]);
    const upcoming = Boolean(prayer && prayer === next);
    row.classList.toggle('upcoming',upcoming);
    row.querySelector('small').textContent = upcoming ? 'القادمة' : prayer && prayer.at <= time ? '✓' : '';
  });
}

$('settings').onclick = () => $('options').showModal();
$('show-azimuth').onchange = event => { $('extra').hidden = !event.target.checked; };
$('fullscreen').hidden = !document.fullscreenEnabled;
$('fullscreen').onclick = async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
};
document.addEventListener('fullscreenchange', () => {
  $('fullscreen').setAttribute('aria-label',document.fullscreenElement ? 'إنهاء ملء الشاشة' : 'ملء الشاشة');
});

async function loadDay() {
  const response = await fetch('./data/solar.json');
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  const primary=await response.json();
  baseDay=primary.date;
  let context={};
  try {
    const auxiliary=await fetch('./data/night.json');
    if(auxiliary.ok) {
      const candidate=await auxiliary.json();
      if(candidate.date===baseDay && candidate.timezone===primary.timezone) context=candidate;
    }
  } catch { /* The primary solar day can still be displayed independently. */ }
  edgeSunsets=context.edgeSunsets ?? {};
  edgeSunrises=context.edgeSunrises ?? {};
  for(const [date,rows] of Object.entries(context.prayers ?? {})) {
    const day=Math.round((Date.parse(date)-Date.parse(baseDay))/86400000);
    for(const row of rows) if(validTime(row.time)) timeline.push({...row,day,absolute:day*DAY+seconds(row.time)});
  }
  timeline.sort((a,b)=>a.absolute-b.absolute);
  for(const item of [primary,...(context.adjacentDays ?? [])]) {
    const day=Math.round((Date.parse(item.date)-Date.parse(baseDay))/86400000);
    const tomorrow=new Date(Date.parse(item.date)+86400000).toISOString().slice(0,10);
    days.set(day,prepare({...item,prayers:context.prayers?.[item.date] ?? item.prayers,
      nextDayDate:tomorrow,nextDayPrayers:context.prayers?.[tomorrow] ?? item.nextDayPrayers}));
  }
  selectDay(0);
  $('city').textContent=data.city;
  $('preview-night').onclick=()=>{
    const night=document.body.classList.contains('night');
    previewTime=night?dayIndex*DAY+data.hours[4]:days.has(dayIndex+1)?dayIndex*DAY+data.sunset:days.get(0).sunset;
    replayStartedAt=null;
    render();
  };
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

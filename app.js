const $=id=>document.getElementById(id);
const seconds=s=>{const [h,m,q=0]=s.split(':').map(Number);return h*3600+m*60+q};
const format=s=>[Math.floor(s/3600),Math.floor(s/60)%60,Math.floor(s)%60].map(x=>String(x).padStart(2,'0')).join(':');
const svg=(tag,attrs)=>{const e=document.createElementNS('http://www.w3.org/2000/svg',tag);Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));return e};
let data,live=false;
function validate(d){
 if(!d||typeof d.city!=='string'||typeof d.source!=='string'||typeof d.demo!=='boolean'||!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||!Array.isArray(d.positions)||d.positions.length<2||!Array.isArray(d.hours)||d.hours.length!==12||!Array.isArray(d.prayers)||!d.prayers.length)throw Error('Invalid dataset');
 const validTime=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(s);
 if(!validTime(d.sunrise)||!validTime(d.sunset)||seconds(d.sunrise)>=seconds(d.sunset))throw Error('Invalid daylight');
 for(const [rows,key] of [[d.positions,'time'],[d.hours,'start'],[d.prayers,'time']])if(rows.some((r,i)=>!validTime(r[key])||(i&&seconds(r[key])<=seconds(rows[i-1][key]))))throw Error('Unsorted or invalid times');
 if(d.positions.some(r=>!Number.isFinite(r.elevation)||!Number.isFinite(r.hourAngle)||Math.abs(r.elevation)>90||Math.abs(r.hourAngle)>180)||[...d.hours,...d.prayers].some(r=>typeof r.name!=='string'))throw Error('Invalid records');
 if(seconds(d.positions[0].time)>seconds(d.sunrise)||seconds(d.positions.at(-1).time)<seconds(d.sunset)||d.hours[0].start!==d.sunrise||seconds(d.hours.at(-1).start)>=seconds(d.sunset))throw Error('Incomplete daylight coverage');
 new Intl.DateTimeFormat('en-GB',{timeZone:d.timezone}).format();
 return d;
}
function local(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:data.timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date());const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,time:seconds(p.hour+':'+p.minute+':'+p.second)}}
function load(d){data=validate(d);live=false;$('place').textContent=d.city+' · '+d.date;$('slider').min=seconds(d.sunrise);$('slider').max=seconds(d.sunset);$('slider').value=seconds(d.hours[3].start);$('slider').step=1;render();}
function render(){if(!data)return;const now=local();let t=live?now.time:Number($('slider').value);const stale=live&&now.date!==data.date;
 $('notice').textContent=(data.demo?'بيانات توضيحية فقط — ليست مواقيت صلاة معتمدة. ': '')+(stale?'لا توجد بيانات لهذا اليوم. ':'')+(live?'الوقت الحالي':'وضع الاستعراض')+' · '+data.source;
 $('clock').textContent=format(t);if(live)$('slider').value=Math.max(seconds(data.sunrise),Math.min(seconds(data.sunset),t));
 const start=seconds(data.sunrise),end=seconds(data.sunset),day=t>=start&&t<end&&!stale;
 const idx=day?data.hours.findLastIndex(h=>seconds(h.start)<=t):-1;
 $('period').textContent=stale?'البيانات غير متاحة':idx>=0?'وقت '+data.hours[idx].name:t<start?'قبل الشروق':'بعد الغروب';
 $('hour').textContent=idx>=0?'الساعة '+(idx+1)+' من 12':'—';
 const pts=data.positions;const max=Math.max(1,...pts.map(p=>p.elevation));const x=s=>20+300*(s-start)/(end-start),y=e=>146-118*Math.max(0,e)/max;
 const daylight=pts.filter(p=>seconds(p.time)>=start&&seconds(p.time)<=end);
 $('trail').setAttribute('d',daylight.map((p,i)=>(i?'L':'M')+x(seconds(p.time))+' '+y(p.elevation)).join(' '));
 $('marks').replaceChildren(...data.hours.map(h=>svg('circle',{cx:x(seconds(h.start)),cy:146,r:2,fill:'#ddbc7e'})));
 const pos=!stale&&t>=seconds(pts[0].time)&&t<=seconds(pts.at(-1).time)?pts.findLast(p=>seconds(p.time)<=t):null;
 $('angle').textContent=pos?pos.hourAngle.toFixed(2)+'°':'—';$('elevation').textContent=pos?pos.elevation.toFixed(2)+'°':'—';
 $('sun').style.display=pos&&t>=start&&t<=end?'':'none';if(pos){$('sun').setAttribute('cx',x(seconds(pos.time)));$('sun').setAttribute('cy',y(pos.elevation))}
 const next=stale?null:data.prayers.find(p=>seconds(p.time)>t);
 $('next').textContent=next?'صلاة '+next.name:stale?'البيانات غير متاحة':'لا توجد صلاة قادمة في بيانات اليوم';
 $('remaining').textContent=next?next.time+' · متبقي '+format(seconds(next.time)-t):'—';
 $('prayers').replaceChildren(...data.prayers.map(p=>{const e=document.createElement('div');e.className=p===next?'active':'';const a=document.createElement('span'),b=document.createElement('span');a.textContent=p.name;b.textContent=stale?'—':p.time;e.append(a,b);return e}));
 $('hours').replaceChildren(...data.hours.map((h,i)=>{const b=document.createElement('button');b.className=i===idx?'active':'';b.textContent=(i+1)+' · '+h.name+' '+h.start;b.onclick=()=>{live=false;$('slider').value=seconds(h.start);render()};return b}));
}
$('slider').oninput=()=>{live=false;render()};$('live').onclick=()=>{live=true;render()};
$('import').onchange=async e=>{try{load(JSON.parse(await e.target.files[0].text()))}catch(err){$('notice').textContent='تعذر تحميل البيانات: '+err.message}};
fetch('./data/demo.json').then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.json()}).then(load).catch(e=>$('notice').textContent='تعذر تحميل البيانات: '+e.message);
setInterval(()=>{if(live)render()},1000);

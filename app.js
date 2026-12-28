'use strict';
let holes = [];
let byId = new Map();
let records = Object.create(null);
let user;
let completionDays = [];
let rigAssignments;
const revisions = new Map();
const memos = new Map();
const savingMemos = new Set();
const editableRoles = new Set(['editor','admin']);
const roleName = {admin:'관리자', editor:'편집 가능', viewer:'조회 전용', pending:'승인 대기', revoked:'접근 중지'};
const $ = id => document.getElementById(id);
const map = $('map');
const mapSurface = map.closest('.map-surface') || map;
const mapWrap = map.closest('.map-wrap');
const holePopup = $('hole-popup');
let popupTrigger = map;
const mainViews = {
  tracker: 'tracker-menu',
  'record-manager': 'records-menu',
  forecast: 'forecast-menu',
  mypage: 'mypage-menu',
};
let mainView = 'tracker';
let mainNavigationReady = false;
let pendingHomeAction = null;
const mainViewHashes = {tracker:'', 'record-manager':'#view-records', mypage:'#view-mypage', forecast:'#view-forecast'};
const overview = {zoom:1, x:353.5, y:398.5, selected:null};
const state = {...overview};
const dayInMilliseconds = 86400000;
const progressPercent = new Intl.NumberFormat('ko-KR', {
  style:'percent', minimumFractionDigits:1, maximumFractionDigits:1,
});
const projectDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit',
});
const timeline = $('timeline-date');
const rigDate = $('rig-date');
const dailyProgressPageSize = 10;
let dailyProgressLimit = dailyProgressPageSize;
let today = projectToday();
let firstDate = today;
let pastDate = null;
let viewport;
const pointers = new Map();
let gestureMoved = false;
let pending = [];
let inspectorId = null;
let rowNumber = 0;
const namespace = 'http://www.w3.org/2000/svg';
const fmtDate = date => date.split('-').slice(1).map(Number).join('/');
const typeOf = completionType;
const zoomLimit = 160;
const detailViewScale = 15;
const maximumRows = 100;
const editPageSize = 10;
let saving = false;
const entries = $('rows');
const entryTitle = $('entry-title').textContent;
const entryHelp = $('entry-help').textContent;
let editing = null;
let historyLimit = 8;
let usersRequest = 0;

function draw(layer, tag, attrs, label) {
  const element = document.createElementNS(namespace, tag);
  for (const [attr, value] of Object.entries(attrs)) element.setAttribute(attr, value);
  if (label) element.textContent = label;
  layer.append(element);
  return element;
}
function project(hole) {
  return {x:viewport.width/2+(hole.x-state.x)*viewport.scale, y:viewport.height/2+(hole.y-state.y)*viewport.scale};
}
function numberFits(length, size) {
  return size*1.75 >= length*6+3;
}
function projectToday() {
  const parts = projectDateFormat.formatToParts(new Date());
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
}
function dayNumber(date) {
  return Date.parse(date + 'T00:00:00Z') / dayInMilliseconds;
}
function dateAtDay(day) {
  return new Date(day * dayInMilliseconds).toISOString().slice(0, 10);
}
function canEditRecords() {
  return editableRoles.has(user?.role) && (!pastDate || mainView === 'record-manager');
}
function completionOnDate(id) {
  const date = records[id];
  return date && date <= (pastDate || today) ? date : '';
}
function incompleteLabel(id) {
  return pastDate || records[id] ? '기준일 미완료' : '미등록';
}
function renderMetrics() {
  const selectedDate = pastDate || today;
  const completed = {h:0, cip:0};
  const daily = {h:0, cip:0};
  for (const [id, date] of Object.entries(records)) {
    if (date > selectedDate) continue;
    const kind = typeOf(id);
    completed[kind]++;
    if (date === selectedDate) daily[kind]++;
  }
  $('h-completed').textContent = completed.h;
  $('cip-completed').textContent = completed.cip;
  $('completed').textContent = completed.h + completed.cip;
  const count = daily.h + daily.cip;
  $('timeline-summary').textContent = count
    ? `선택일 완료 ${count}개 · H파일 ${daily.h}개 · 철근망 ${daily.cip}개`
    : '선택일 완료 기록 없음';
}
function renderRigProgress(selectedDate) {
  const rigRows = CompletionTools.rigProgress(rigAssignments, records, selectedDate).map(({label, h, cip}) => {
    const row = document.createElement('tr');
    if (label === '합계') row.className = 'progress-total';
    const name = document.createElement('th');
    name.scope = 'row';
    name.textContent = label;
    if (label !== '합계') {
      const allocation = document.createElement('span');
      allocation.className = 'rig-allocation';
      allocation.textContent = `(${h.planned + cip.planned}공)`;
      name.append(allocation);
    }
    row.append(name);
    row.insertCell().textContent = h.daily + cip.daily;
    for (const {daily, cumulative, planned} of [h, cip]) {
      row.insertCell().textContent = daily;
      const count = row.insertCell();
      count.append(`${cumulative} / ${planned}`);
      const percentage = document.createElement('span');
      percentage.className = 'progress-rate';
      percentage.textContent = planned ? progressPercent.format(cumulative / planned) : '—';
      count.append(percentage);
    }
    return row;
  });
  $('rig-progress').replaceChildren(...rigRows);
}
function renderDailyProgress() {
  const dailyRows = completionDays.slice(0, dailyProgressLimit).map(({date, total, h, cip}) => {
    const row = document.createElement('tr');
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = CompletionTools.displayDate(date);
    row.append(heading);
    row.insertCell().textContent = total;
    row.insertCell().textContent = h.length;
    row.insertCell().textContent = cip.length;
    return row;
  });
  $('daily-progress').replaceChildren(...dailyRows);
  $('daily-progress-empty').hidden = dailyRows.length !== 0;
  const more = $('daily-progress-more');
  const remaining = completionDays.length - dailyRows.length;
  more.hidden = remaining === 0;
  more.textContent = `더보기 · ${remaining}일 남음`;
}
$('daily-progress-more').onclick = () => {
  const firstNewIndex = dailyProgressLimit;
  dailyProgressLimit += dailyProgressPageSize;
  renderDailyProgress();
  const heading = $('daily-progress').rows[firstNewIndex]?.cells[0];
  if (heading) {
    heading.tabIndex = -1;
    heading.focus();
  }
};

function renderTimeline() {
  const selectedDate = pastDate || today;
  timeline.value = dayNumber(selectedDate);
  rigDate.value = selectedDate;
  const label = pastDate ? selectedDate : selectedDate + ' · 오늘';
  $('timeline-selected').textContent = label;
  timeline.setAttribute('aria-valuetext', label);
  $('timeline-prev').disabled = selectedDate === firstDate;
  $('timeline-next').disabled = !pastDate;
  $('timeline-today').disabled = !pastDate;
  $('tracker').classList.toggle('historical-view', Boolean(pastDate));
  renderMetrics();
  renderRigProgress(selectedDate);
}
function refreshTimeline() {
  today = projectToday();
  firstDate = today;
  for (const date of Object.values(records)) {
    if (date < firstDate) firstDate = date;
  }
  if (pastDate && pastDate < firstDate) pastDate = firstDate;
  if (pastDate && pastDate >= today) pastDate = null;
  timeline.min = dayNumber(firstDate);
  timeline.max = dayNumber(today);
  rigDate.min = firstDate;
  rigDate.max = today;
  timeline.disabled = firstDate === today;
  renderTimeline();
}
function selectTimelineDay(day) {
  const date = dateAtDay(day);
  pastDate = date < today ? date : null;
  renderTimeline();
  render();
}
timeline.oninput = () => selectTimelineDay(timeline.valueAsNumber);
rigDate.onchange = () => {
  if (rigDate.validity.valid) selectTimelineDay(dayNumber(rigDate.value));
  else rigDate.value = pastDate || today;
};
$('timeline-prev').onclick = () => selectTimelineDay(timeline.valueAsNumber - 1);
$('timeline-next').onclick = () => selectTimelineDay(timeline.valueAsNumber + 1);
$('timeline-today').onclick = () => selectTimelineDay(Number(timeline.max));

function checkProjectDate() {
  if (projectToday() === today) return;
  refreshTimeline();
  render();
}
function renderInspector() {
  const hole = byId.get(state.selected);
  $('detail').disabled = !hole;
  if (!hole || holePopup.hidden) return;
  const canEdit = canEditRecords();
  const kind = typeOf(hole.id);
  const rigIndex = rigAssignments.byHole.get(hole.id);
  const label = kind === 'h' ? 'H파일' : '철근망';
  $('selected-kind').textContent = rigIndex === undefined ? label : `${label} · ${rigIndex + 1}호기`;
  $('selected-number').textContent = hole.id;
  const date = completionOnDate(hole.id);
  $('selected-status').textContent = date ? '타설 완료' : incompleteLabel(hole.id);
  $('selected-status').classList.toggle('done', Boolean(date));
  $('selected-status').classList.toggle('cip-completion', kind === 'cip');
  $('selected-date').textContent = date || '기준일까지 완료일 없음';
  $('memo-form').hidden = !canEdit;
  $('memo-readonly').hidden = canEdit;
  $('memo-label').textContent = pastDate ? '현재 메모' : '메모';
  $('memo-text').textContent = memos.get(hole.id)?.memo || '등록된 메모 없음';
  const memo = $('hole-memo');
  const isSaving = savingMemos.has(hole.id);
  memo.readOnly = isSaving;
  $('save-memo').disabled = isSaving;
  if (inspectorId !== hole.id) {
    inspectorId = hole.id;
    memo.value = memos.get(hole.id)?.memo || '';
    setMessage('memo-message', isSaving ? '메모를 저장하는 중입니다.' : '');
  }
  positionHolePopup(hole);
}
function positionHolePopup(hole) {
  const {x, y} = project(hole);
  const inset = 8;
  const maxLeft = mapWrap.clientWidth - holePopup.offsetWidth - inset;
  const maxTop = viewport.height - holePopup.offsetHeight - inset;
  const left = x + 12 <= maxLeft ? x + 12 : x - holePopup.offsetWidth - 12;
  holePopup.style.left = `${Math.max(inset, Math.min(maxLeft, left))}px`;
  holePopup.style.top = `${Math.max(inset, Math.min(maxTop, y + 12))}px`;
}
function closeHolePopup(restoreFocus = false) {
  if (holePopup.hidden) return;
  holePopup.hidden = true;
  inspectorId = null;
  if (restoreFocus) popupTrigger.focus({preventScroll:true});
}
function selectHole(id, {zoom = false, trigger = map} = {}) {
  if (saving || !byId.has(id)) return;
  state.selected = id;
  if (zoom && viewport) {
    state.x = byId.get(id).x;
    state.y = byId.get(id).y;
    state.zoom = Math.min(zoomLimit, detailViewScale / (viewport.scale / state.zoom));
  }
  popupTrigger = trigger;
  holePopup.hidden = false;
  render();
  $('close-hole-popup').focus({preventScroll:true});
}
const strengthBadgeWidth = 40;
const strengthColors = {30:{line:'#782ba5', fill:'#f6edf9'},35:{line:'#0068af', fill:'#e9f5ff'}};
const strengthBoundaries = [
  {before:'5-1', after:'5-2', beforeStrength:35, afterStrength:30},
  {before:'172-1', after:'173', beforeStrength:30, afterStrength:35},
  {before:'221', after:'221-1', beforeStrength:35, afterStrength:30},
  {before:'317-1', after:'317-2', beforeStrength:30, afterStrength:35}
];
function strengthBadge(layer, x, y, strength) {
  const color = strengthColors[strength];
  draw(layer,'rect',{x:x-strengthBadgeWidth/2,y:y-7.5,width:strengthBadgeWidth,height:15,rx:4,fill:color.fill,stroke:color.line,'stroke-width':.9});
  draw(layer,'text',{x,y:y+3.8,'text-anchor':'middle','font-size':11,'font-weight':680,fill:color.line},strength+'MPa');
}
function drawStrengthOverlay(scene, zoomPercent, size) {
  if (zoomPercent < 500 || !holes.length) return;
  const layer = draw(scene,'g',{'data-strength-view':'detail','pointer-events':'none','aria-hidden':'true'});
  for (const boundarySpec of strengthBoundaries) {
    const before = byId.get(boundarySpec.before);
    const after = byId.get(boundarySpec.after);
    if (!before || !after) continue;
    const middle = {x:(before.x+after.x)/2,y:(before.y+after.y)/2};
    const mid = project(middle);
    if (mid.x < 0 || mid.x > viewport.width || mid.y < 0 || mid.y > viewport.height) continue;
    const step = Math.hypot(after.x-before.x,after.y-before.y);
    const tx = (after.x-before.x)/step;
    const ty = (after.y-before.y)/step;
    const outward = tx*(after.ny+before.ny) - ty*(after.nx+before.nx);
    const direction = outward > 0 ? 1 : -1;
    const nx = -ty*direction, ny = tx*direction;
    const gap = size+30;
    const x = mid.x-nx*gap, y = mid.y-ny*gap;
    const boundary = draw(layer,'g',{'data-strength-boundary':before.id+'/'+after.id});
    draw(boundary,'line',{x1:mid.x+nx*8,y1:mid.y+ny*8,x2:x-nx*17,y2:y-ny*17,
      stroke:'var(--guide)','stroke-width':1.2,'stroke-dasharray':'4 3'});
    const sides = [[-1,boundarySpec.beforeStrength],[1,boundarySpec.afterStrength]];
    for (const [sign,strength] of sides) {
      const dx=tx*sign, dy=ty*sign;
      const color = strengthColors[strength].line;
      const tipX=x+dx*26, tipY=y+dy*26;
      draw(boundary,'line',{x1:x+dx*2,y1:y+dy*2,x2:tipX,y2:tipY,stroke:color,'stroke-width':1.2});
      draw(boundary,'polyline',{points:`${tipX-dx*5-dy*3},${tipY-dy*5+dx*3} ${tipX},${tipY} ${tipX-dx*5+dy*3},${tipY-dy*5-dx*3}`,fill:'none',stroke:color,'stroke-width':1.2});
      const textOffset = 33 + strengthBadgeWidth/2*Math.abs(tx);
      strengthBadge(boundary,x+dx*textOffset,y+dy*textOffset,strength);
    }
  }
}

function render() {
  const {width,height} = map.getBoundingClientRect();
  if (!width || !height) return;
  const verticalPadding = Math.min(110, height * .4);
  viewport = {width,height,scale:Math.min((width-64)/707,(height-verticalPadding)/797)*state.zoom};
  map.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const scene = document.createDocumentFragment();
  const atMinimumZoom = state.zoom === overview.zoom;
  const zoomPercent = Math.round(state.zoom * 100);
  const referenceInterval = zoomPercent <= 150 ? 20 : zoomPercent <= 250 ? 10 : 5;
  const detail = viewport.scale >= 4;
  const size = Math.max(1,1.39*viewport.scale);
  // Keep cage labels hidden until a full ID such as 215-1 fits.
  const showCipLabels = numberFits(5, size);
  const selectedDate = pastDate || today;
  const coordinates = holes.map(hole => ({...hole, ...project(hole), date:completionOnDate(hole.id)}));
  const visible = coordinates
    .filter(hole => hole.x>=-size && hole.x<=width+size && hole.y>=-size && hole.y<=height+size)
    .map(hole => {
      const hFile = typeOf(hole.id) === 'h';
      const firstHole = hole.id === '1';
      const referenceNumber = hFile && (firstHole || Number(hole.id) % referenceInterval === 0);
      const showLabel = referenceNumber || (detail && (hFile || showCipLabels) &&
        (Boolean(hole.date) || hole.id === state.selected || viewport.scale >= 10));
      const numberOnScreen = !firstHole || (hole.x >= 7 && hole.x <= width - 7 &&
        hole.y >= 7 && hole.y <= height - 7);
      const showDate = detail && showLabel && Boolean(hole.date) && numberFits(hole.id.length, size) && numberOnScreen;
      return {...hole, firstHole, hFile, showLabel, showDate};
    });
  const points = coordinates.map(h => `${h.x},${h.y}`).join(' ');
  draw(scene,'polygon',{points,fill:'none',stroke:'var(--outline)','stroke-width':1.5,'stroke-linejoin':'round'});
  const completionOrder = hole => hole.date === selectedDate ? 2 : Number(Boolean(hole.date));
  // Draw selected-day completions above nearby holes at overview scale.
  const ordered = [...visible].sort((a, b) => completionOrder(a) - completionOrder(b));
  for (const hole of ordered) {
    const done = Boolean(hole.date);
    const selected = state.selected === hole.id;
    const {hFile, showLabel, showDate} = hole;
    const cipCompletion = done && !hFile;
    const completionClass = cipCompletion ? 'cip-completion' : '';
    const outline = selected ? 1.75 : done ? (cipCompletion && !detail ? .7 : 1.1) : detail ? (hFile ? 1.2 : .8) : .55;
    const fill = done ? 'var(--done-fill)' : hFile ? 'var(--h-fill)' : 'var(--hole-fill)';
    const stroke = selected ? 'var(--teal)' : done ? 'var(--done-edge)' : hFile ? 'var(--h-edge)' : 'var(--hole-edge)';
    if (selected) draw(scene, 'circle', {cx:hole.x, cy:hole.y, r:size+5, fill:'none', stroke:'var(--teal)', 'stroke-width':2, 'pointer-events':'none'});
    const node = draw(scene,'circle',{cx:hole.x,cy:hole.y,r:size*.95,fill,stroke,'stroke-width':outline,class:completionClass,'data-hole':hole.id,opacity:done||selected||detail?1:.55});
    if (showLabel) {
      draw(node, 'title', {}, showDate ? `${hole.id} · ${hole.date}` : hole.id);
    }
    if (hole.date === selectedDate) {
      draw(scene, 'circle', {cx:hole.x, cy:hole.y, r:size+1.4, class:'timeline-marker', 'pointer-events':'none'});
    }
    if (showDate) {
      draw(scene,'text',{x:hole.x,y:hole.y+4,'text-anchor':'middle','font-size':11,'font-weight':700,fill:'var(--done-number-ink)',class:completionClass,'pointer-events':'none','data-number':hole.id},hole.id);
    }
  }
  const occupied = [];
  const labelOffsets = [0, 17, 34, 51, 68].map(stagger => size + 13 + stagger);
  const labelHoles = [...visible].sort((a, b) => Number(b.firstHole) - Number(a.firstHole) ||
    (Number(b.id === state.selected) - Number(a.id === state.selected)) ||
    (detail ? completionOrder(b) - completionOrder(a) : 0));
  for (const hole of labelHoles) {
    const {date, firstHole, hFile, showLabel, showDate} = hole;
    if (!showLabel) continue;
    const label = showDate ? fmtDate(date) : hole.id;
    const boxWidth = Math.max(25,label.length*6.3+8);
    // Keep hole 1 readable when its usual label position falls outside the drawing.
    const offsets = firstHole ? [...labelOffsets, -labelOffsets[0]] : labelOffsets;
    for (const offset of offsets) {
      let x = hole.x + hole.nx*offset;
      let y = hole.y + hole.ny*offset;
      if (offset < 0) {
        x = Math.max(2 + boxWidth / 2, Math.min(width - 2 - boxWidth / 2, x));
        y = Math.max(10, Math.min(height - 10, y));
      }
      const left = x-boxWidth/2;
      const top = y-8;
      if (left<2 || left+boxWidth>width-2 || top<2 || top+16>height-2) continue;
      if (occupied.some(box => left < box.left+box.w+2 && left+boxWidth+2 > box.left && top < box.top+18 && top+18 > box.top)) continue;
      occupied.push({left,top,w:boxWidth});
      const labelLayer = showDate && !hFile
        ? draw(scene, 'g', {class:'cip-completion'}) : scene;
      const color = showDate ? 'var(--done-edge)' : 'var(--hole-edge)';
      const start = size * .93 * Math.sign(offset);
      draw(labelLayer,'line',{x1:hole.x+hole.nx*start,y1:hole.y+hole.ny*start,x2:x,y2:y,stroke:color,'stroke-width':1,'pointer-events':'none'});
      draw(labelLayer,'rect',{x:left,y:top,width:boxWidth,height:16,rx:3,fill:showDate?'var(--done-label-fill)':'var(--label-fill)',stroke:color,'stroke-width':.65,'pointer-events':'none'});
      draw(labelLayer,'text',{x,y:y+4,'text-anchor':'middle','font-size':11,'font-weight':650,fill:showDate?'var(--done-label-ink)':'var(--label-ink)','pointer-events':'none','data-label-for':hole.id},label);
      break;
    }
  }
  drawStrengthOverlay(scene, zoomPercent, size);
  map.replaceChildren(scene);
  const choice = byId.get(state.selected);
  $('selection').classList.toggle('visible',Boolean(choice));
  $('selection').textContent = choice ? `${choice.id} · ${typeOf(choice.id)==='h'?'H파일':'철근망'} · ${completionOnDate(choice.id) || incompleteLabel(choice.id)}` : '';
  $('zoom-value').textContent = zoomPercent + '%';
  $('overview').setAttribute('aria-pressed', String(atMinimumZoom && state.x === overview.x && state.y === overview.y));
  renderInspector();
}
function setView(detail) {
  if (!viewport) return;
  const hole = byId.get(state.selected);
  if (detail) {
    if (!hole) return;
    state.zoom = Math.min(zoomLimit, detailViewScale / (viewport.scale/state.zoom));
    state.x = hole.x;
    state.y = hole.y;
  } else {
    Object.assign(state,{zoom:overview.zoom, x:overview.x, y:overview.y});
  }
  render();
}
function zoomBy(factor,x=viewport.width/2,y=viewport.height/2,previousX=x,previousY=y) {
  const next = Math.max(1,Math.min(zoomLimit,state.zoom*factor));
  const centerX = viewport.width/2, centerY = viewport.height/2;
  const ratio = state.zoom/next;
  state.x += ((previousX-centerX)-(x-centerX)*ratio)/viewport.scale;
  state.y += ((previousY-centerY)-(y-centerY)*ratio)/viewport.scale;
  state.zoom = next;
  render();
}
$('overview').onclick=()=>setView(false);
$('detail').onclick=()=>setView(true);
$('zoom-in').onclick=()=>zoomBy(1.5);
$('zoom-out').onclick=()=>zoomBy(1/1.5);
$('close-hole-popup').onclick = () => closeHolePopup(true);
mapWrap.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || holePopup.hidden) return;
  event.preventDefault();
  closeHolePopup(true);
});
new ResizeObserver(() => {
  if (!holePopup.hidden && viewport && byId.has(state.selected)) positionHolePopup(byId.get(state.selected));
}).observe(holePopup);
$('hole-search').onsubmit=event=>{
  event.preventDefault();
  if (saving) return;
  const input = $('hole-query');
  const id = input.value.trim();
  if (!byId.has(id)) {
    input.setAttribute('aria-invalid', 'true');
    $('search-message').className = 'message error';
    $('search-message').textContent = id ? `${id}: 도면에 없는 홀 번호입니다. 예: 213 또는 213-1` : '찾을 홀 번호를 입력하세요.';
    input.focus();
    return;
  }
  input.removeAttribute('aria-invalid');
  selectHole(id, {zoom:true, trigger:input});
  $('search-message').className = 'message';
  $('search-message').textContent = `${id}번 홀을 선택했습니다. 홀 상세에서 완료일과 메모를 확인하세요.`;
};
function mapPoint(event) {
  const box=map.getBoundingClientRect();
  return {x:event.clientX-box.left,y:event.clientY-box.top};
}
map.addEventListener('wheel',event=>{
  if (!event.deltaY) return;
  event.preventDefault();
  const {x,y}=mapPoint(event);
  zoomBy(event.deltaY<0?1.2:1/1.2,x,y);
},{passive:false});
// Keep Safari's page gestures from taking over touches that start on the drawing.
mapSurface.addEventListener('touchstart',event=>{
  if (event.cancelable) event.preventDefault();
},{passive:false});
mapSurface.addEventListener('pointerdown',event=>{
  if ((event.pointerType!=='touch' && event.button!==0) || pointers.size>=2) return;
  const active = pointers.values().next().value;
  if (active && (event.pointerType!=='touch' || active.type!=='touch')) return;
  mapSurface.setPointerCapture(event.pointerId);
  gestureMoved=Boolean(active);
  pointers.set(event.pointerId,{...mapPoint(event),type:event.pointerType,hole:event.target.closest('[data-hole]')?.dataset.hole});
});
function pinchFrame(a,b) {
  return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.hypot(a.x-b.x,a.y-b.y)};
}
mapSurface.addEventListener('pointermove',event=>{
  const previous=pointers.get(event.pointerId);
  if (!previous) return;
  const next=mapPoint(event);
  const other=[...pointers.entries()].find(([id])=>id!==event.pointerId)?.[1];
  if (other) {
    const from=pinchFrame(previous,other), to=pinchFrame(next,other);
    Object.assign(previous,next);
    if (from.distance>1 && to.distance>1) zoomBy(to.distance/from.distance,to.x,to.y,from.x,from.y);
    return;
  }
  const dx=next.x-previous.x,dy=next.y-previous.y;
  if (!gestureMoved && Math.hypot(dx,dy)<4) return;
  gestureMoved=true;
  Object.assign(previous,next);
  state.x-=dx/viewport.scale;
  state.y-=dy/viewport.scale;
  map.classList.add('dragging');
  render();
});
function endGesture(event) {
  if (event.type==='lostpointercapture' && event.target!==mapSurface) return;
  const point=pointers.get(event.pointerId);
  if (!point) return;
  pointers.delete(event.pointerId);
  if (event.type==='pointerup' && !gestureMoved && !pointers.size) {
    if (point.hole) selectHole(point.hole);
    else closeHolePopup();
  }
  if (!pointers.size) map.classList.remove('dragging');
}
for (const type of ['pointerup','pointercancel','lostpointercapture']) mapSurface.addEventListener(type,endGesture);
map.addEventListener('keydown',event=>{
  if(event.key==='+' || event.key==='=') zoomBy(1.5);
  else if(event.key==='-') zoomBy(1/1.5);
  else if(event.key.startsWith('Arrow')) {
    const shift=30/viewport.scale;
    state.x += event.key==='ArrowRight'?shift:event.key==='ArrowLeft'?-shift:0;
    state.y += event.key==='ArrowDown'?shift:event.key==='ArrowUp'?-shift:0;
    render();
  } else return;
  event.preventDefault();
});
new ResizeObserver(render).observe(map);
const wideLayout = matchMedia('(min-width: 850px) and (orientation: landscape)');
const timelinePanel = timeline.closest('.map-timeline');
const drawing = map.closest('.drawing');
function fitWideMap() {
  if (!wideLayout.matches || !$('tracker').getClientRects().length) return;
  // Measure the controls and surrounding layout separately from the SVG height.
  const timelineBottom = timelinePanel.getBoundingClientRect().bottom + window.scrollY;
  const surroundingHeight = timelineBottom - map.getBoundingClientRect().height;
  const height = Math.floor(window.innerHeight - surroundingHeight - 8);
  drawing.style.setProperty('--wide-map-height', `${height}px`);
}
const drawingChromeObserver = new ResizeObserver(fitWideMap);
for (const selector of ['.site-header', '.tracker-summary', '.drawing-toolbar', '.map-navigation', '.map-footer', '.map-timeline']) {
  drawingChromeObserver.observe(document.querySelector(selector));
}
window.addEventListener('resize', fitWideMap);

function addRow() {
  const row=document.createElement('tr');
  const number=++rowNumber;
  row.innerHTML = `<td data-label="완료일"><input type="date" name="date" autocomplete="off" aria-label="완료일 ${number}"></td>
    <td data-label="홀 번호"><input name="hole" aria-label="홀 번호 ${number}" placeholder="예: 213, 213-1" autocomplete="off" maxlength="2000"></td>
    <td><button class="remove" type="button" aria-label="행 ${number} 삭제">×</button></td>`;
  const date = row.querySelector('[name=date]');
  date.value = projectToday();
  date.addEventListener('click', () => {
    if (typeof date.showPicker === 'function') {
      try { date.showPicker(); } catch { /* Keep the native date control available when opening is restricted. */ }
    }
  });
  row.querySelector('button').onclick = () => {
    if (saving) return;
    const next = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    if (next) next.querySelector('[name=date]').focus();
    else addRow().querySelector('[name=date]').focus();
  };
  entries.append(row);
  return row;
}
function setMessage(id, text, kind = '') {
  const target = $(id);
  target.textContent = text;
  target.className = 'message ' + kind;
}
function message(text, kind) {
  setMessage('message', text, kind);
}
async function api(path, {body, method} = {}) {
  const options = {method, body:body === undefined ? undefined : JSON.stringify(body),
    headers:body === undefined ? undefined : {'content-type':'application/json'}};
  const response = await (PagesAuth ? PagesAuth.request(path, options) : fetch(path, options));
  if (response.status === 401 && PagesAuth?.hasSession()) {
    PagesAuth.clear();
    location.reload();
  }
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '요청을 처리할 수 없습니다.');
  return data;
}
function applyRecords(rows) {
  for (const item of rows) {
    if (item.date === null) delete records[item.id];
    else records[item.id] = item.date;
    revisions.set(item.id,item.revision);
  }
  completionDays = CompletionTools.group(records);
  renderDailyProgress();
  renderHistory();
  refreshTimeline();
}
function recordHoleButton(id, label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'record-hole';
  button.textContent = id;
  button.setAttribute('aria-label', `${label} ${id} 도면에서 보기`);
  button.onclick = () => navigateMainView('tracker', () => {
    if (pastDate && records[id] > pastDate) {
      selectTimelineDay(Math.min(dayNumber(records[id]), dayNumber(today)));
    }
    map.scrollIntoView({block:'center'});
    selectHole(id, {zoom:true});
  });
  return button;
}
const historyPopup = $('completion-history');
const historyLabels = {h:'H파일', cip:'철근망'};
const historyTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});
let historyLatest = new Map();
let historyRequest = 0;
let activeHistory;
let historyCloseTimer;


function historyTimestamp(savedAt) {
  const time = document.createElement('time');
  const instant = new Date(savedAt * 1000);
  time.dateTime = instant.toISOString();
  const [date, clock] = historyTime.format(instant).split(' ');
  time.textContent = `${CompletionTools.displayDate(date)} ${clock}`;
  return time;
}
function updateHistoryButton(button) {
  const {date} = button.dataset;
  const latest = historyLatest.get(date);
  button.replaceChildren();
  button.setAttribute('aria-label', `${CompletionTools.displayDate(date)} 이력`);
  const compact = button.classList.contains('history-card-audit');
  const metadata = compact ? document.createElement('span') : button;
  if (compact) metadata.className = 'history-card-audit-meta';
  if (!latest) {
    metadata.textContent = '—';
  } else {
    const name = document.createElement('strong');
    name.textContent = latest.name;
    const time = historyTimestamp(latest.savedAt);
    button.setAttribute('aria-label', `${CompletionTools.displayDate(date)} 이력, ${latest.name}, ${time.textContent}`);
    metadata.append(name, time);
  }
  if (compact) {
    const action = document.createElement('span');
    action.className = 'history-card-audit-action';
    action.textContent = '이력 보기 ›';
    action.setAttribute('aria-hidden', 'true');
    button.append(metadata, action);
  }
}
async function refreshHistoryLatest() {
  const request = ++historyRequest;
  try {
    const {latest} = await api('/api/completion-history');
    if (request !== historyRequest) return;
    historyLatest = new Map(latest.map(item => [item.date, item]));
  } catch {
    // The records table stays usable while the history service is unavailable.
    if (request !== historyRequest) return;
  }
  for (const button of $('history-list').querySelectorAll('.history-trigger')) updateHistoryButton(button);
}
function closeCompletionHistory(restoreFocus = false) {
  clearTimeout(historyCloseTimer);
  if (!activeHistory) return;
  const {button} = activeHistory;
  activeHistory = null;
  button.setAttribute('aria-expanded', 'false');
  historyPopup.hidden = true;
  if (restoreFocus) button.focus({preventScroll:true});
}
function scheduleHistoryClose() {
  if (activeHistory && !activeHistory.pinned) {
    clearTimeout(historyCloseTimer);
    historyCloseTimer = setTimeout(closeCompletionHistory, 150);
  }
}
function positionCompletionHistory(button) {
  const anchor = button.getBoundingClientRect();
  const left = Math.max(8, Math.min(anchor.right - historyPopup.offsetWidth, innerWidth - historyPopup.offsetWidth - 8));
  const below = anchor.bottom + 5;
  const above = anchor.top - historyPopup.offsetHeight - 5;
  const top = below + historyPopup.offsetHeight <= innerHeight - 8 ? below : Math.max(8, above);
  historyPopup.style.left = `${left}px`;
  historyPopup.style.top = `${top}px`;
}
async function showCompletionHistory(button, {pin = false, focus = false} = {}) {
  clearTimeout(historyCloseTimer);
  if (activeHistory?.button === button) {
    if (pin && activeHistory.pinned) closeCompletionHistory(focus);
    else if (pin) {
      activeHistory.pinned = true;
      if (focus) historyPopup.focus();
    }
    return;
  }
  if (activeHistory?.pinned && !pin) return;
  closeCompletionHistory();
  const selection = {button, pinned:pin};
  activeHistory = selection;
  const {date} = button.dataset;
  $('completion-history-scope').textContent = `${CompletionTools.displayDate(date)} · H파일 / 철근망`;
  const list = $('completion-history-events');
  const status = $('completion-history-status');
  list.replaceChildren();
  status.textContent = '이력을 불러오는 중입니다.';
  button.setAttribute('aria-expanded', 'true');
  historyPopup.hidden = false;
  historyPopup.scrollTop = 0;
  positionCompletionHistory(button);
  if (focus) historyPopup.focus();
  try {
    const {history} = await api('/api/completion-history?' + new URLSearchParams({date}));
    if (activeHistory !== selection) return;
    status.textContent = history.length ? '' : '표시할 이력이 없습니다.';
    for (const {name, savedAt, changes} of history) {
      const item = document.createElement('li');
      const heading = document.createElement('div');
      const author = document.createElement('strong');
      author.textContent = name;
      heading.append(author, historyTimestamp(savedAt));
      const detail = document.createElement('p');
      detail.textContent = CompletionTools.historyLines(date, changes).join('\n');
      item.append(heading, detail);
      list.append(item);
    }
  } catch {
    if (activeHistory !== selection) return;
    status.textContent = '이력을 불러오지 못했습니다. 다시 열어 주세요.';
  }
  positionCompletionHistory(button);
}
function historyButton(date, {compact = false} = {}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = compact ? 'history-trigger history-card-audit' : 'history-trigger';
  button.dataset.date = date;
  button.setAttribute('aria-controls', historyPopup.id);
  button.setAttribute('aria-expanded', 'false');
  updateHistoryButton(button);
  button.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'touch') showCompletionHistory(button);
  });
  button.addEventListener('pointerleave', scheduleHistoryClose);
  button.onclick = event => showCompletionHistory(button, {pin:true, focus:event.detail === 0});
  return button;
}
historyPopup.addEventListener('pointerenter', () => clearTimeout(historyCloseTimer));
historyPopup.addEventListener('pointerleave', scheduleHistoryClose);
document.addEventListener('pointerdown', event => {
  if (activeHistory && !historyPopup.contains(event.target) && !event.target.closest('.history-trigger')) closeCompletionHistory();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && activeHistory) closeCompletionHistory(historyPopup.contains(document.activeElement));
});
const historyPanel = $('record-manager');
const historyList = $('history-list');
const historyCards = $('history-cards');
historyList.addEventListener('scroll', () => closeCompletionHistory());
window.addEventListener('scroll', () => {
  if (historyPanel.classList.contains('history-compact')) closeCompletionHistory();
});
window.addEventListener('resize', () => closeCompletionHistory());
// Use the record panel's available content width, not device type or orientation.
new ResizeObserver(([entry]) => {
  const width = entry.contentRect.width;
  if (!width) return; // The record manager is hidden on the other views.
  const compact = width < 800;
  if (compact !== historyPanel.classList.contains('history-compact')) closeCompletionHistory();
  historyPanel.classList.toggle('history-compact', compact);
  historyList.tabIndex = compact ? -1 : 0;
}).observe(historyPanel);

function historyNumbers(ids, label) {
  const numbers = document.createElement('div');
  numbers.className = 'record-holes';
  numbers.append(...ids.map(id => recordHoleButton(id, label)));
  return numbers;
}

function historyCard(date, categories) {
  const card = document.createElement('article');
  card.className = 'history-card';
  const heading = document.createElement('header');
  heading.className = 'history-card-header';
  const dateTitle = document.createElement('h3');
  dateTitle.textContent = CompletionTools.displayDate(date);
  dateTitle.tabIndex = -1;
  const total = document.createElement('strong');
  total.className = 'history-card-total';
  total.textContent = `총 ${categories.reduce((sum, [, ids]) => sum + ids.length, 0)}개`;
  heading.append(dateTitle, total);
  card.append(heading);
  const content = document.createElement('div');
  content.className = 'history-card-body';
  for (const [kind, ids] of categories) {
    const label = historyLabels[kind];
    const category = document.createElement('section');
    category.className = `history-card-category history-card-${kind}`;
    const title = document.createElement('h4');
    title.textContent = label;
    const count = document.createElement('span');
    count.textContent = `${ids.length}개`;
    title.append(count);
    category.append(title, historyNumbers(ids, label));
    content.append(category);
  }
  card.append(content, historyButton(date, {compact:true}));
  return card;
}

function renderHistory() {
  closeCompletionHistory();
  const groups = completionDays;
  $('history-count').textContent = `${groups.length}일 · ${Object.keys(records).length}개 홀`;
  const table = $('history-table');
  for (const body of [...table.tBodies]) body.remove();
  historyCards.replaceChildren();
  table.hidden = !groups.length;
  historyCards.hidden = !groups.length;
  $('history-empty').hidden = Boolean(groups.length);
  for (const {date, h, cip} of groups.slice(0, historyLimit)) {
    const categories = [['h', h], ['cip', cip]].filter(([, ids]) => ids.length);
    historyCards.append(historyCard(date, categories));
    const body = table.createTBody();
    for (const [index, [kind, ids]] of categories.entries()) {
      const row = body.insertRow();
      if (index === 0) {
        const day = document.createElement('th');
        day.scope = 'rowgroup';
        day.rowSpan = categories.length;
        day.textContent = CompletionTools.displayDate(date);
        row.append(day);
      }
      const label = historyLabels[kind];
      row.insertCell().textContent = label;
      row.insertCell().textContent = `${ids.length}개`;
      row.insertCell().append(historyNumbers(ids, label));
      if (index === 0) {
        const historyCell = row.insertCell();
        historyCell.rowSpan = categories.length;
        historyCell.append(historyButton(date));
      }
    }
  }
  const remaining = groups.length - historyLimit;
  $('history-more').hidden = remaining <= 0;
  $('history-more').textContent = `더보기 · ${Math.max(0, remaining)}일 남음`;
}
$('history-more').onclick = () => {
  const top = historyList.scrollTop;
  const previousLimit = historyLimit;
  historyLimit += 8;
  renderHistory();
  if (historyPanel.classList.contains('history-compact')) {
    // Keep the next date in view when the button moves down the page.
    const nextCard = historyCards.children[previousLimit];
    if (nextCard) {
      nextCard.querySelector('h3').focus({preventScroll:true});
      nextCard.scrollIntoView({block:'start', behavior:'auto'});
    }
  } else {
    historyList.scrollTop = top;
    historyList.scrollBy({top:240, behavior:'smooth'});
  }
};
function openEntryDialog(focusTarget) {
  closeCompletionHistory();
  $('record-message').textContent = '';
  $('entries').showModal();
  focusTarget.focus();
}
function appendEditPage() {
  const start = entries.rows.length;
  for (const {date, h, cip} of editing.groups.slice(start, start + editPageSize)) {
    const ids = [...h, ...cip];
    for (const id of ids) editing.ids.add(id);
    const row = addRow();
    const dateField = row.querySelector('[name=date]');
    dateField.value = date;
    dateField.setAttribute('aria-label', `${date} 완료일`);
    const holeField = row.querySelector('[name=hole]');
    holeField.value = ids.join(', ');
    holeField.setAttribute('aria-label', `${date} 홀 번호`);
    holeField.removeAttribute('maxlength');
  }
  const remaining = editing.groups.length - entries.rows.length;
  $('edit-more').hidden = remaining === 0;
  $('edit-more').textContent = `더보기 · ${remaining}일 남음`;
  return entries.rows[start]?.querySelector('[name=hole]');
}
$('edit-records').onclick = () => {
  if (saving || $('entries').open || !canEditRecords()) return;
  const groups = completionDays;
  editing = {
    groups,
    ids: new Set(),
    dates: {...records},
    revisions: new Map(revisions),
    draftRows: [...entries.rows],
  };
  entries.replaceChildren();
  entries.closest('table').classList.replace('entry-table', 'record-edit-table');
  $('entry-title').textContent = '타설기록 수정';
  $('entry-help').textContent = '날짜별 홀 번호를 쉼표로 구분하세요. 목록에서 뺀 홀은 삭제되며, 한 번에 최대 100개 홀의 기록을 변경할 수 있습니다.';
  $('add').hidden = true;
  $('save-records').textContent = '수정 저장';
  $('save-records').hidden = groups.length === 0;
  $('entry-table-shell').hidden = groups.length === 0;
  message(groups.length ? '' : '수정할 타설기록이 없습니다.');
  const first = appendEditPage();
  openEntryDialog(first || $('close-entry'));
};
$('edit-more').onclick = () => {
  if (editing && !saving) appendEditPage()?.focus();
};
function closeEntryDialog() {
  $('entries').close();
  if (!editing) return;
  entries.replaceChildren(...editing.draftRows);
  entries.closest('table').classList.replace('record-edit-table', 'entry-table');
  editing = null;
  $('entry-title').textContent = entryTitle;
  $('entry-help').textContent = entryHelp;
  $('add').hidden = false;
  $('edit-more').hidden = true;
  $('save-records').textContent = '기록 저장';
  $('save-records').hidden = false;
  $('entry-table-shell').hidden = false;
  message('');
}
$('new-record').onclick = () => {
  if (saving || !canEditRecords()) return;
  if (!entries.rows.length) addRow();
  openEntryDialog(entries.querySelector('[name=date]'));
};
$('close-entry').onclick = () => {
  if (!saving) closeEntryDialog();
};
$('entries').addEventListener('cancel', event => {
  event.preventDefault();
  if (!saving) closeEntryDialog();
});
async function writeRecords() {
  if (saving || !canEditRecords()) return;
  saving = true;
  const items = pending;
  $('bulk-fields').disabled = true;
  $('add').disabled = true;
  $('close-entry').disabled = true;
  message('기록을 저장하는 중입니다.');
  try {
    const data = await api('/api/completions', {method:'POST', body:{items, editing:Boolean(editing)}});
    applyRecords(data.records);
    if (mainView === 'record-manager') refreshHistoryLatest();
    const updated = items.filter(item => item.date !== null);
    if (updated.length) state.selected = updated.at(-1).id;
    if (updated.length && viewport?.scale >= 4) {
      const hole = byId.get(state.selected);
      state.x = hole.x;
      state.y = hole.y;
    }
    const wasEditing = Boolean(editing);
    if (!wasEditing) {
      entries.replaceChildren();
      addRow();
    }
    message('');
    closeEntryDialog();
    if (wasEditing) $('edit-records').focus();
    const removed = items.length - updated.length;
    const saved = updated.length ? `${updated.length}개 홀의 타설완료일을 저장했습니다.` : '';
    const deleted = removed ? `${removed}개 홀의 기록을 삭제했습니다.` : '';
    $('record-message').textContent = [saved, deleted].filter(Boolean).join(' ');
    render();
  } catch (error) {
    message(error.message, 'error');
  } finally {
    pending = [];
    saving = false;
    $('bulk-fields').disabled = false;
    $('add').disabled = false;
    $('close-entry').disabled = false;
  }
}
function requestSave(items) {
  if (saving || $('confirm').open) return;
  pending = items;
  const dates = editing?.dates ?? records;
  const changed = items.filter(item => dates[item.id] && dates[item.id] !== item.date);
  if (changed.length) {
    $('changes').textContent = (editing ? items : changed).map(({id, date}) => {
      if (date === null) return `${id} (${dates[id]} 기록 삭제)`;
      if (!dates[id]) return `${id} (${date} 기록)`;
      return `${id} (${dates[id]} → ${date})`;
    }).join(', ');
    $('confirm').returnValue = 'cancel';
    $('confirm').showModal();
  } else writeRecords();
}
$('memo-form').onsubmit = async event => {
  event.preventDefault();
  const id = state.selected;
  if (!id || !canEditRecords() || savingMemos.has(id)) return;
  const field = $('hole-memo');
  const existing = memos.get(id);
  const memo = field.value.trim();
  if (memo === (existing?.memo || '')) {
    field.value = memo;
    setMessage('memo-message', memo ? '저장되었습니다.' : '', 'ok');
    return;
  }
  savingMemos.add(id);
  renderInspector();
  setMessage('memo-message', '메모를 저장하는 중입니다.');
  try {
    const data = await api('/api/hole-memos', {method:'POST', body:{id, memo, expectedRevision:existing?.revision || 0}});
    memos.set(id, data.memo);
    if (state.selected === id) {
      field.value = data.memo.memo;
      setMessage('memo-message', '저장되었습니다.', 'ok');
    }
  } catch (error) {
    if (state.selected === id) {
      field.value = memo;
      setMessage('memo-message', error.message, 'error');
    }
  } finally {
    savingMemos.delete(id);
    if (state.selected === id) renderInspector();
  }
};
$('hole-memo').oninput = () => setMessage('memo-message', '');
$('add').onclick = () => {
  if (saving || editing) return;
  if (entries.rows.length >= maximumRows) return message('한 번에 최대 100개 행을 입력할 수 있습니다.', 'error');
  addRow().querySelector('[name=date]').focus();
};
entries.addEventListener('paste', event => {
  const cell = event.target.closest('td');
  if (!cell || cell.cellIndex >= completionFields.length || !event.clipboardData) return;
  const text = event.clipboardData.getData('text/plain');
  if (!text || (cell.cellIndex === completionFields.indexOf('hole') && !/[\t\r\n]/.test(text))) return;
  event.preventDefault();
  if (saving) return;
  const firstRow = cell.parentElement.sectionRowIndex;
  const available = (editing ? entries.rows.length : maximumRows) - firstRow;
  const {rows, error} = CompletionTools.parsePaste(text, cell.cellIndex, available, maximumRows);
  if (error) return message(error, 'error');
  if (!rows.length) return;
  rows.forEach((values, offset) => {
    const row = entries.rows[firstRow + offset] || addRow();
    for (const [name, value] of Object.entries(values)) {
      const field = row.querySelector(`[name=${name}]`);
      field.value = value;
      field.removeAttribute('aria-invalid');
    }
  });
  message(`${rows.length}개 행을 붙여넣었습니다. 내용을 확인한 뒤 기록을 저장하세요.`, 'ok');
});
$('entry-form').addEventListener('submit',event=>{
  event.preventDefault();
  if (saving || !canEditRecords()) return;
  const rows = [...entries.rows];
  const input = rows.map(row => {
    for (const field of row.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
    const date = row.querySelector('[name=date]').value;
    return {holes:row.querySelector('[name=hole]').value, date};
  });
  if (editing) {
    const {items, error, field, index} = CompletionTools.editItems(input, editing, byId, maximumRows);
    if (error) {
      const invalid = rows[index]?.querySelector(`[name=${field}]`);
      invalid?.setAttribute('aria-invalid', 'true');
      invalid?.focus();
      return message(error, 'error');
    }
    if (!items.length) return message('변경된 기록이 없습니다.');
    return requestSave(items);
  }
  const {items, errors} = CompletionTools.collect(input, byId, revisions, maximumRows);
  for (const error of errors) rows[error.index].querySelector(`[name=${error.field}]`).setAttribute('aria-invalid', 'true');
  if (errors.length || !items.length) {
    message(errors.map(error => `${error.index + 1}행 ${error.reason}`).join(' ') || '저장할 홀 번호와 타설완료일을 입력하세요.', 'error');
    entries.querySelector('[aria-invalid]')?.focus();
    return;
  }
  requestSave(items);
});
$('confirm').addEventListener('close',()=>{
  if($('confirm').returnValue==='apply') writeRecords();
  else pending=[];
});

function showGate(title,text,{signIn=false,reload=false}={}) {
  document.body.classList.toggle('login-open', signIn);
  $('gate-title').textContent=title;
  $('gate-title').hidden=!title;
  $('gate-text').textContent=text;
  $('google').hidden=!signIn;
  $('reload').hidden=!reload;
}
function showMainView(view) {
  closeHolePopup();
  closeCompletionHistory();
  mainView = view;
  for (const [panel, menu] of Object.entries(mainViews)) {
    const active = panel === view;
    $(panel).hidden = !active;
    if (active) $(menu).setAttribute('aria-current', 'page');
    else $(menu).removeAttribute('aria-current');
  }
  if (view === 'tracker') render();
  if (view === 'record-manager') refreshHistoryLatest();
  if (view === 'forecast') ForecastView.refresh(api);
  if (view === 'mypage' && user.role === 'admin') loadUsers();
}
// Use distinct fragment URLs and native hash navigation from the home view.
// A genuine same-document navigation gives Safari a visible Back entry.
function urlMainView() {
  return Object.keys(mainViewHashes).find(view => mainViewHashes[view] === location.hash) || 'tracker';
}
function initializeMainNavigation() {
  history.scrollRestoration = 'manual';
  mainNavigationReady = true;
  showMainView(urlMainView());
}
function navigateMainView(view, afterNavigate = () => window.scrollTo(0, 0)) {
  if (!mainNavigationReady || pendingHomeAction) return;
  const previous = urlMainView();
  if (view === 'tracker' && previous !== 'tracker') {
    if (history.state?.cipHomeEntry === true) {
      pendingHomeAction = afterNavigate;
      history.back();
      return;
    }
    // A directly opened bookmark has no known in-app home entry to traverse.
    history.replaceState({...history.state, cipHomeEntry:false}, '', location.pathname + location.search);
  } else if (view !== previous) {
    if (previous === 'tracker') {
      location.hash = mainViewHashes[view];
      history.replaceState({...history.state, cipHomeEntry:true}, '');
    } else {
      history.replaceState(history.state, '', mainViewHashes[view]);
    }
  }
  showMainView(view);
  afterNavigate();
}
window.addEventListener('hashchange', () => {
  if (!mainNavigationReady) return;
  const view = urlMainView();
  const afterNavigate = pendingHomeAction;
  pendingHomeAction = null;
  if (view !== mainView) {
    if ($('confirm').open && !saving) $('confirm').close('cancel');
    if ($('entries').open && !saving) closeEntryDialog();
    if (applicantDialog.open && !applicantFields.disabled) applicantDialog.close();
    showMainView(view);
    if (!afterNavigate) window.scrollTo(0, 0);
  }
  if (afterNavigate && view === 'tracker') afterNavigate();
});
for (const [view, menu] of Object.entries(mainViews)) {
  $(menu).onclick = () => navigateMainView(view);
}
// 본문의 '기록관리' 버튼: 화면 전환 뒤 제목으로 초점을 옮겨 읽기 위치를 알린다.
$('records-menu').addEventListener('click', () => $('history-title').focus({preventScroll:true}));
$('forecast-menu').addEventListener('click', () => $('forecast-title').focus({preventScroll:true}));
$('forecast-home').onclick = () => navigateMainView('tracker');
const applicantDialog = $('applicant-edit');
const applicantForm = $('applicant-edit-form');
const applicantFields = $('applicant-edit-fields');
let editingApplicant = null;

// Format domestic numbers without truncating international or invalid input.
function formatPhone(value) {
  const raw = String(value ?? '').trim();
  if (!/^[\d ()-]*$/.test(raw)) return raw;
  const digits = raw.replace(/\D/g, '');
  if (/^1\d{7}$/.test(digits)) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  if (!digits.startsWith('0') || digits.length > (digits.startsWith('02') ? 10 : 11)) return raw;
  const prefixLength = digits.startsWith('02') ? 2 : 3;
  if (digits.length <= prefixLength) return digits;
  const prefix = digits.slice(0, prefixLength);
  const rest = digits.slice(prefixLength);
  if (rest.length <= 4) return `${prefix}-${rest}`;
  const middleLength = rest.length === 8 ? 4 : 3;
  return `${prefix}-${rest.slice(0, middleLength)}-${rest.slice(middleLength)}`;
}
function attachPhoneFormatting(field) {
  field.addEventListener('input', () => {
    const raw = field.value;
    const formatted = formatPhone(raw);
    if (formatted === raw) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const digitsBefore = position => raw.slice(0, position).replace(/\D/g, '').length;
    const positionAfter = count => {
      if (!count) return 0;
      let seen = 0;
      for (let index = 0; index < formatted.length; index++) {
        if (/\d/.test(formatted[index]) && ++seen === count) return index + 1;
      }
      return formatted.length;
    };
    field.value = formatted;
    if (start !== null && end !== null) {
      field.setSelectionRange(start === raw.length ? formatted.length : positionAfter(digitsBefore(start)),
        end === raw.length ? formatted.length : positionAfter(digitsBefore(end)));
    }
  });
}
attachPhoneFormatting($('registration-form').elements.namedItem('phone'));
attachPhoneFormatting(applicantForm.elements.namedItem('phone'));

function renderApplicantProfile(profile, account) {
  profile.replaceChildren();
  if (account.applicant) {
    const name = document.createElement('strong');
    name.textContent = account.applicant;
    const company = document.createElement('div');
    company.textContent = account.company;
    const phone = document.createElement('div');
    phone.textContent = formatPhone(account.phone);
    profile.append(name, company, phone);
  }
  const email = document.createElement('div');
  email.textContent = account.email;
  profile.append(email);
}
function openApplicantEditor(account, profile) {
  editingApplicant = {account, profile};
  for (const name of ['company', 'applicant', 'phone']) {
    applicantForm.elements.namedItem(name).value = name === 'phone' ? formatPhone(account.phone) : account[name] ?? '';
  }
  $('applicant-edit-email').textContent = account.email;
  $('applicant-edit-status').textContent = '';
  applicantDialog.showModal();
}
$('cancel-applicant-edit').onclick = () => applicantDialog.close();
applicantDialog.addEventListener('cancel', event => {
  if (applicantFields.disabled) event.preventDefault();
});
applicantDialog.addEventListener('close', () => { editingApplicant = null; });
applicantForm.onsubmit = async event => {
  event.preventDefault();
  if (!editingApplicant || applicantFields.disabled) return;
  const {account, profile} = editingApplicant;
  const body = {subject:account.subject, ...Object.fromEntries(new FormData(applicantForm))};
  const status = $('applicant-edit-status');
  status.textContent = '';
  applicantFields.disabled = true;
  try {
    const {profile:saved} = await api('/api/users/profile', {method:'POST', body});
    Object.assign(account, saved);
    if (profile.isConnected) renderApplicantProfile(profile, account);
    applicantDialog.close();
    if (await loadUsers()) {
      $('users-status').textContent = `${account.email} 계정의 신청자 정보를 저장했습니다.`;
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    applicantFields.disabled = false;
  }
};
async function loadUsers() {
  const request = ++usersRequest;
  const status=$('users-status');
  const users=$('users');
  status.textContent='계정 목록을 불러오는 중입니다.';
  try {
    const data=await api('/api/users');
    if (request !== usersRequest) return false;
    const pendingCount = data.users.filter(account => account.role === 'pending').length;
    $('pending-count').hidden = !pendingCount;
    $('pending-count').textContent = pendingCount;
    $('pending-count').setAttribute('aria-label', `승인 대기 ${pendingCount}건`);
    $('approvals-count').textContent = `승인 대기 ${pendingCount}건`;
    users.replaceChildren();
    for (const account of data.users) {
      const row=users.insertRow();
      const profile = row.insertCell();
      renderApplicantProfile(profile, account);
      if (account.role === 'admin') {
        row.insertCell().textContent = roleName.admin;
        row.insertCell().textContent = '—';
        continue;
      }
      const role=document.createElement('select');
      role.setAttribute('aria-label',`${account.email} 권한`);
      const awaitingApproval = account.role === 'pending';
      if (awaitingApproval) {
        role.add(new Option('대기', 'pending', true, true));
      }
      for (const [value, label] of [['viewer', 'View'], ['editor', 'Edit'], ['revoked', 'Block']]) {
        role.add(new Option(label, value, value === account.role, value === account.role));
      }
      row.insertCell().append(role);
      const apply=document.createElement('button');
      apply.type = 'button';
      apply.className = 'header-action';
      function updateAction() {
        apply.disabled = role.value === account.role;
        apply.textContent = awaitingApproval
          ? (role.value === 'revoked' ? '접근 중지' : '승인')
          : '저장';
      }
      updateAction();
      role.onchange = updateAction;
      apply.onclick = async () => {
        const selectedRole = role.value;
        apply.disabled = true;
        role.disabled = true;
        try {
          await api('/api/users', {method:'POST', body:{subject:account.subject, role:selectedRole}});
          if (await loadUsers()) {
            const action = awaitingApproval ? '승인했습니다' : '변경했습니다';
            status.textContent = selectedRole === 'revoked'
              ? `${account.email} 계정의 접근을 중지했습니다.`
              : `${account.email} 계정을 ${roleName[selectedRole]} 권한으로 ${action}.`;
          }
        } catch (error) {
          status.textContent = error.message;
        } finally {
          role.disabled = false;
          updateAction();
        }
      };
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'header-action';
      edit.textContent = '수정';
      edit.setAttribute('aria-label', `${account.email} 신청자 정보 수정`);
      edit.onclick = () => openApplicantEditor(account, profile);
      const actions = document.createElement('div');
      actions.className = 'approval-actions';
      actions.append(apply, edit);
      row.insertCell().append(actions);
    }
    status.textContent=data.users.length?'':'승인을 요청한 계정이 아직 없습니다.';
    return true;
  } catch (error) {
    if (request === usersRequest) status.textContent=error.message;
    return false;
  }
}
function showPendingApproval() {
  $('registration').hidden = true;
  $('gate').hidden = false;
  showGate('관리자 승인 대기', '권한이 부여되면 다시 확인을 누르세요.', {reload:true});
}
$('registration-form').onsubmit = async event => {
  event.preventDefault();
  const fields = $('registration-fields');
  if (fields.disabled) return;
  const form = event.currentTarget;
  const body = Object.fromEntries(new FormData(form));
  const status = $('registration-status');
  status.textContent = '';
  fields.disabled = true;
  try {
    await api('/api/registration', {method:'POST', body});
    form.reset();
    showPendingApproval();
    $('reload').focus();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    fields.disabled = false;
  }
};
$('refresh-users').onclick=loadUsers;
$('reload').onclick=()=>location.reload();
$('google').onclick = async () => {
  if (!PagesAuth) {
    location.assign('/auth/google');
    return;
  }
  $('google').disabled = true;
  try {
    await PagesAuth.signIn();
  } catch {
    $('gate-text').textContent = '로그인을 시작하지 못했습니다. 브라우저에서 이 사이트의 저장 공간을 허용하고 다시 시도하세요.';
    $('google').disabled = false;
  }
};
window.addEventListener('pageshow', () => { $('google').disabled = false; });
$('logout').onclick=async ()=>{
  try {
    await api('/api/logout',{method:'POST'});
    if (PagesAuth) {
      PagesAuth.clear();
      location.replace(location.pathname);
    } else {
      location.assign('/');
    }
  } catch (error) {
    alert(error.message);
  }
};
async function load() {
  let loginError;
  try {
    await PagesAuth?.completeSignIn();
  } catch (error) {
    PagesAuth.clear();
    loginError = error.message;
  }
  try {
    ({user}=await api('/api/me'));
    if (!user) {
      PagesAuth?.clear();
      if (!loginError && new URLSearchParams(location.search).get('login') === 'failed') {
        loginError = '로그인을 완료하지 못했습니다. 다시 시도하세요.';
      }
      showGate('', loginError || '처음 로그인하면 사용신청과 관리자 승인 후 이용할 수 있습니다.',{signIn:true});
      return;
    }
    $('site-header').hidden=false;
    $('account').hidden=false;
    const name = user.applicant || user.email;
    const company = user.company || '미등록';
    const displayName = user.role === 'admin'
      ? `${name.replace(/(?:\s*\(admin\))+\s*$/i, '')}(ADMIN)`
      : name;
    $('account-name').textContent = displayName;
    $('account-name').title = displayName;
    $('account-company').textContent = company;
    $('account-company').title = company;
    $('profile-name').textContent = displayName;
    $('profile-company').textContent = company;
    const profileRole = $('profile-role');
    profileRole.textContent = roleName[user.role];
    profileRole.closest('div').hidden = user.role === 'admin';
    if (user.role === 'pending') {
      if (user.needsRegistration) {
        document.body.classList.remove('login-open');
        $('gate').hidden = true;
        $('registration-email').textContent = user.email;
        $('registration').hidden = false;
      } else {
        showPendingApproval();
      }
      return;
    }
    if (user.role === 'revoked') {
      showGate('접근이 중지된 계정입니다.', '권한이 부여되면 다시 확인을 누르세요.', {reload:true});
      return;
    }
    const data=await api('/api/holes');
    holes=data.holes;
    byId=new Map(holes.map(hole=>[hole.id,hole]));
    rigAssignments = CompletionTools.assignRigs(holes);
    const planned = {h: 0, cip: 0};
    for (const {id} of holes) planned[typeOf(id)]++;
    $('total').textContent = holes.length.toLocaleString('ko-KR');
    $('h-total').textContent = planned.h;
    $('cip-total').textContent = planned.cip;
    for (const [id, revision] of Object.entries(data.deletedRevisions || {})) revisions.set(id, revision);
    for (const memo of data.memos || []) memos.set(memo.id, memo);
    applyRecords(data.records);
    $('gate').hidden=true;
    document.body.classList.remove('gate-open', 'login-open');
    $('header-title').hidden = true;
    $('tracker-menu').hidden = false;
    $('records-menu').hidden = false;
    $('mypage-menu').hidden = false;
    if (editableRoles.has(user.role)) {
      $('new-record').hidden=false;
      $('edit-records').hidden=false;
    }
    if (user.role==='admin') {
      $('approvals').hidden = false;
      loadUsers();
    }
    initializeMainNavigation();
    window.addEventListener('focus', checkProjectDate);
    window.setInterval(checkProjectDate, 60000);
  } catch (error) {
    showGate('현황을 불러오지 못했습니다.',error.message,{reload:true});
  }
}
load();



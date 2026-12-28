'use strict';

const ForecastView = (() => {
  const $ = id => document.getElementById(id);
  const number = value => Number(value).toLocaleString('ko-KR');
  const dateText = value => value ? value.replaceAll('-', '.') : '—';
  const dayLabel = value => ['일','월','화','수','목','금','토'][new Date(value+'T00:00:00Z').getUTCDay()];
  const percent = item => item.total ? (100 * item.completed / item.total).toFixed(1) : '0.0';
  const difference = (current, previous) => current && previous
    ? Math.round((Date.parse(current) - Date.parse(previous)) / 86400000) : null;
  const changeText = days => days === null ? '비교 없음' : !days ? '변동 없음' : Math.abs(days) + '일 ' + (days < 0 ? '단축' : '지연');
  const direction = days => days === null || !days ? '' : days < 0 ? ' earlier' : ' later';
  const statusText = item => item.status === 'calendar' ? '공휴일 달력 범위 초과'
    : item.status === 'insufficient' ? '예측 보류' : dateText(item.baseline);
  const effective = item => item?.aiAnalysis?.baseline ? {...item,...item.aiAnalysis} : item;
  const hasAI = item => Boolean(item?.aiAnalysis?.baseline);
  const sourceText = item => item.source === 'scheduled' ? '주간 자동 저장' : '소급 계산';
  let snapshots = [], selected = -1, requestId = 0;
  const set = (id, value) => { $(id).textContent = value; };
  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function renderHistory() {
    $('forecast-history-body').replaceChildren(...snapshots.map((item, index) => {
      const row = make('tr', index === selected ? 'forecast-selected' : '');
      const dateCell = make('td');
      const button = make('button', 'forecast-history-button', dateText(item.cutoff));
      button.type = 'button';
      button.setAttribute('aria-pressed', String(index === selected));
      button.setAttribute('aria-label', dateText(item.cutoff) + ' ' + dayLabel(item.cutoff) + '요일 전망 조회');
      button.onclick = () => {
        select(index);
        $('forecast-title').scrollIntoView({block:'start'});
        $('forecast-week').focus({preventScroll:true});
      };
      dateCell.append(button, make('small', 'forecast-small', (hasAI(item)?'AI · ':'통계 · ')+sourceText(item)));
      const countCell = make('td');
      countCell.append(make('strong', '', number(item.completed) + '공'), make('small', 'forecast-small', percent(item) + '%'));
      const finishCell = make('td');
      finishCell.append(make('strong', '', statusText(effective(item))));
      const days = difference(effective(item).baseline, effective(snapshots[index-1])?.baseline);
      if (days !== null) finishCell.append(make('small','forecast-small'+direction(days),changeText(days)));
      row.append(dateCell,countCell,finishCell);
      return row;
    }).reverse());
  }
  function select(index) {
    if (!snapshots[index]) return;
    selected = index;
    const item = snapshots[index];
    const days = difference(effective(item).baseline, effective(snapshots[index-1])?.baseline);
    $('forecast-week').value = String(index);
    $('forecast-prev').disabled = index === 0;
    $('forecast-next').disabled = index === snapshots.length - 1;
    $('forecast-latest').disabled = index === snapshots.length - 1;
    const ai = item.aiAnalysis;
    const projection = effective(item);
    set('forecast-date', statusText(projection));
    set('forecast-date-label', item.status === 'complete' ? '실제 전체 타설 완료일' : hasAI(item) ? 'AI 전체 타설 예상 완료일' : '전체 타설 예상 완료일');
    $('forecast-delta').className = 'forecast-delta' + direction(days);
    const mixed = index>0 && hasAI(item)!==hasAI(snapshots[index-1]);
    set('forecast-delta',days===null?'전주 비교 없음':'전주 대비 '+changeText(days)+(mixed?' (산정 방식 다름)':''));
    const caption = item.status === 'complete' ? '전체 타설 완료'
      : item.status === 'calendar' ? '공식 월력요항 추가 확인 필요'
      : item.status === 'insufficient' ? '두 공종의 동시 시공 실적이 부족합니다.'
      : '동시 시공 이후 '+number(item.sampleDays)+'작업일 평균 · 휴일 제외';
    set('forecast-caption',(hasAI(item)?'AI 생산성 가중 평균 · 휴일 제외 · '+(ai.source==='reconstructed'?'소급 분석':'주간 분석'):caption+' · '+sourceText(item)));
    $('forecast-statistical').hidden = !hasAI(item);
    set('forecast-statistical','통계 기준 '+statusText(item));
    set('forecast-ai-status',hasAI(item)?'분석 완료':(index===snapshots.length-1?'분석 대기':'분석 기록 없음'));
    set('forecast-ai-summary',hasAI(item)?ai.summary:'현재는 기존 통계적 공정전망을 표시합니다.');
    $('forecast-ai-detail').hidden = !hasAI(item);
    set('forecast-ai-change',hasAI(item)?ai.change:'');
    $('forecast-ai-risks').replaceChildren(...(hasAI(item)?ai.risks.map(r=>make('li','',r)):[]));
    set('forecast-ai-limits',hasAI(item)?ai.limitations:'');
    set('forecast-percent',percent(item)+'%');
    $('forecast-progress').value = Number(percent(item));
    set('forecast-count',number(item.completed)+' / '+number(item.total)+'공 완료');
    set('forecast-remaining','잔여 '+number(Math.max(0,item.total-item.completed))+'공');
    set('forecast-weekly-count',number(item.weeklyCompleted)+'공');
    set('forecast-weekly-days',item.weeklyDays===null?'작업일 확인 필요':'작업 가능 '+number(item.weeklyDays)+'일');
    for (const key of ['optimistic','baseline','conservative']) {
      set('forecast-'+key,dateText(projection[key]));
    }
    $('forecast-revision').hidden = !item.revised;
    if (item.revised) {
      set('forecast-revised-date', statusText(item.revised));
      set('forecast-revised-count','누적 '+number(item.revised.completed)+'공 · 원본 전망은 그대로 보존됩니다.');
    }
    renderHistory();
  }
  async function refresh(api) {
    const currentRequest = ++requestId;
    const currentWeek = snapshots[selected]?.cutoff;
    const wasLatest = selected < 0 || selected === snapshots.length-1;
    $('forecast-status').textContent = '공정전망을 불러오는 중입니다.';
    $('forecast-content').hidden = true;
    $('forecast-retry').hidden = true;
    try {
      const data = await api('/api/forecasts');
      if (currentRequest !== requestId) return;
      snapshots = Array.isArray(data?.snapshots) ? data.snapshots : [];
      snapshots.sort((a,b)=>a.cutoff.localeCompare(b.cutoff));
      if (!snapshots.length) {
        set('forecast-status','아직 집계할 주간 타설 실적이 없습니다. 첫 주간 집계 시점 이후 전망이 생성됩니다.');
        return;
      }
      $('forecast-week').replaceChildren(...snapshots.map((item,index)=>{
        const option = make('option','',dateText(item.cutoff)+' ('+dayLabel(item.cutoff)+')'+(index===snapshots.length-1?' · 최신':''));
        option.value = String(index); return option;
      }).reverse());
      const oldIndex = snapshots.findIndex(item=>item.cutoff===currentWeek);
      select(wasLatest || oldIndex < 0 ? snapshots.length-1 : oldIndex);
      $('forecast-status').textContent = '';
      $('forecast-content').hidden = false;
    } catch (error) {
      if (currentRequest !== requestId) return;
      set('forecast-status',error.message || '공정전망을 불러오지 못했습니다.');
      $('forecast-retry').hidden = false;
      $('forecast-retry').onclick = () => refresh(api);
    }
  }
  $('forecast-week').onchange = event => select(Number(event.target.value));
  $('forecast-prev').onclick = () => select(selected-1);
  $('forecast-next').onclick = () => select(selected+1);
  $('forecast-latest').onclick = () => select(snapshots.length-1);
  return {refresh};
})();

FMIVIS.chart = (() => {
  const C = FMIVIS.config;
  const MUTED = '#59636e', GRID = '#e3e8ee';
  const BASE_ALPHA = 0.55, DIM_ALPHA = 0.15;

  let u = null;
  let ids = [];
  let curModel = null, curQdef = null, curRangeHours = 24;
  let focusedSi = null;
  let store = null;
  let wrapEl, chartEl, tooltipEl;
  let downX = null, downY = null;
  let userZoomed = false;   // drag-zoom in effect; minute updates must not reset it

  const fmtShort = new Intl.DateTimeFormat('fi-FI', {
    timeZone: 'Europe/Helsinki', weekday: 'short', hour: '2-digit', minute: '2-digit',
  });
  const fmtLong = new Intl.DateTimeFormat('fi-FI', {
    timeZone: 'Europe/Helsinki', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const tickHour = new Intl.DateTimeFormat('fi-FI', {
    timeZone: 'Europe/Helsinki', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const tickDay = new Intl.DateTimeFormat('fi-FI', {
    timeZone: 'Europe/Helsinki', weekday: 'short', day: 'numeric', month: 'numeric',
  });

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  }

  function init(wrap, chartDiv, tooltip, store_) {
    wrapEl = wrap;
    chartEl = chartDiv;
    tooltipEl = tooltip;
    store = store_;
    new ResizeObserver(() => { if (u) u.setSize(size()); }).observe(wrapEl);
  }

  function size() {
    return { width: chartEl.clientWidth, height: chartEl.clientHeight };
  }

  function build(model, qid, rangeHours) {
    curModel = model;
    curQdef = C.QUANTITIES.find(q => q.id === qid);
    curRangeHours = rangeHours;
    const slice = FMIVIS.data.chartData(model, qid);
    ids = slice.ids;
    focusedSi = null;
    if (u) { u.destroy(); u = null; }
    tooltipEl.hidden = true;

    const isPoints = curQdef.mode === 'points';
    const series = [{}].concat(ids.map(id => {
      const st = model.stationsById.get(id);
      const color = C.colorFor(st.lat, 1);
      const s = {
        stroke: color,
        width: 1,
        alpha: BASE_ALPHA,
        spanGaps: true,          // 10-min stations must bridge nulls on the 1-min union grid
        points: { show: false },
      };
      if (isPoints) {
        s.paths = () => null;
        s.points = { show: true, size: 5, width: 0, fill: color };
      }
      return s;
    }));

    const scales = { x: { time: true } };
    if (curQdef.scale) {
      scales.y = { range: () => curQdef.scale.slice() };
    } else if (curQdef.min0) {
      scales.y = { range: (u_, mn, mx) => [0, mx == null ? 1 : mx * 1.05 + 1e-3] };
    }

    const axes = [
      {
        stroke: MUTED, grid: { stroke: GRID, width: 1 }, ticks: { stroke: GRID },
        // 24 h Helsinki-local tick labels; day name at midnight boundaries
        values: (u_, splits) => splits.map(ts => {
          const d = new Date(ts * 1000);
          const hm = tickHour.format(d);
          return hm === '00.00' ? tickDay.format(d) : hm;
        }),
      },
      {
        stroke: MUTED, grid: { stroke: GRID, width: 1 }, ticks: { stroke: GRID },
        size: 56,
        label: curQdef.label + (curQdef.unit && curQdef.unit !== 'code' ? ` (${curQdef.unit})` : ''),
      },
    ];
    if (qid === 'wd_10min') {
      axes[1].splits = () => [0, 90, 180, 270, 360];
      axes[1].values = () => ['N', 'E', 'S', 'W', 'N'];
    }

    const opts = Object.assign(size(), {
      tzDate: ts => uPlot.tzDate(new Date(ts * 1000), 'Europe/Helsinki'),
      legend: { show: false },
      focus: { alpha: 1 },       // disable built-in dimming; emphasis is applied manually
      cursor: {
        focus: { prox: 24 },
        hover: { skip: [null, undefined], prox: 50 },   // snap per-series idx across cadence gaps
        points: { show: false },
        y: false,
        drag: { x: true, y: false },
      },
      scales, axes, series,
      hooks: {
        setSeries: [(u_, si) => {
          focusedSi = si;
          store.setHovered(si == null ? null : ids[si - 1], 'chart');
        }],
        setCursor: [() => updateTooltip()],
        setSelect: [u_ => { if (u_.select.width > 0) userZoomed = true; }],
      },
    });

    userZoomed = false;
    u = new uPlot(opts, slice.data, chartEl);
    u.over.addEventListener('dblclick', () => { userZoomed = false; });

    u.over.addEventListener('mousedown', e => { downX = e.clientX; downY = e.clientY; });
    u.over.addEventListener('mouseup', e => {
      if (downX != null && Math.abs(e.clientX - downX) < 4 && Math.abs(e.clientY - downY) < 4
          && store.hoveredId != null) {
        store.togglePin(store.hoveredId);
      }
      downX = downY = null;
    });
    u.over.addEventListener('mouseleave', () => { tooltipEl.hidden = true; });

    applyEmphasis(store);
  }

  // shape-preserving update for auto-refresh; false when the chart must be rebuilt
  // (quantity or range switched, or the station set changed)
  function setData(model, qid, rangeHours) {
    if (!u || qid !== (curQdef && curQdef.id) || rangeHours !== curRangeHours) return false;
    const slice = FMIVIS.data.chartData(model, qid);
    if (slice.ids.length !== ids.length || slice.ids.some((id, i) => id !== ids[i])) return false;
    curModel = model;
    u.setData(slice.data, !userZoomed);   // keep a drag-zoomed x-window in place
    return true;
  }

  function applyEmphasis(s) {
    if (!u) return;
    const any = s.hoveredId != null || s.pinnedIds.size > 0;
    for (let i = 1; i < u.series.length; i++) {
      const id = ids[i - 1];
      const ser = u.series[i];
      if (id === s.hoveredId) { ser.alpha = 1; ser.width = 2.5; }
      else if (s.pinnedIds.has(id)) { ser.alpha = 1; ser.width = 2; }
      else { ser.alpha = any ? DIM_ALPHA : BASE_ALPHA; ser.width = 1; }
    }
    u.redraw(false);

    if (s.hoverSource !== 'chart') {
      const idx = s.hoveredId == null ? -1 : ids.indexOf(s.hoveredId);
      const si = idx < 0 ? null : idx + 1;
      if (si !== focusedSi) {
        focusedSi = si;
        u.setSeries(si, { focus: true });   // our setSeries hook no-ops via store equality guard
      }
    }
    updateTooltip();   // pin/unpin changes the row set; no-ops when cursor is off the chart
  }

  // nearest non-null reading of series si around the cursor (10-min stations
  // sit on a 1-min union grid, so the exact cursor idx is usually null)
  function valueAt(si) {
    const arr = u.data[si];
    let idx = (u.cursor.idxs && u.cursor.idxs[si] != null) ? u.cursor.idxs[si] : u.cursor.idx;
    if (arr[idx] == null) {
      for (let k = 1; k < 90; k++) {
        if (arr[idx - k] != null) { idx = idx - k; break; }
        if (arr[idx + k] != null) { idx = idx + k; break; }
      }
    }
    return arr[idx] == null ? null : arr[idx];
  }

  function updateTooltip() {
    if (!u || u.cursor.idx == null) { tooltipEl.hidden = true; return; }
    const hoveredId = focusedSi == null ? null : ids[focusedSi - 1];
    const rowIds = new Set(store.pinnedIds);
    if (hoveredId != null) rowIds.add(hoveredId);
    const rows = [];
    for (const id of rowIds) {
      const si = ids.indexOf(id) + 1;
      if (si < 1) continue;   // pinned station no longer in the model
      rows.push({ id, st: curModel.stationsById.get(id), val: valueAt(si) });
    }
    if (!rows.length) { tooltipEl.hidden = true; return; }
    // value-descending matches the vertical order of the lines at the cursor
    rows.sort((a, b) => (b.val ?? -Infinity) - (a.val ?? -Infinity));
    const unit = curQdef.unit && curQdef.unit !== 'code' ? ' ' + curQdef.unit : '';
    const when = (curRangeHours >= 48 ? fmtLong : fmtShort).format(new Date(u.data[0][u.cursor.idx] * 1000));
    tooltipEl.innerHTML = rows.map(r =>
      `<div class="tt-row${r.id === hoveredId ? ' tt-hot' : ''}">` +
      `<span class="tt-dot" style="background:${C.colorFor(r.st.lat, 1)}"></span>` +
      `<span class="tt-name">${esc(r.st.name)}</span>` +
      `<span class="tt-val">${r.val == null ? '–' : r.val.toFixed(curQdef.decimals) + unit}</span></div>`
    ).join('') + `<div class="tt-when">${when}</div>`;
    tooltipEl.hidden = false;

    const or = u.over.getBoundingClientRect();
    const wr = wrapEl.getBoundingClientRect();
    let x = or.left - wr.left + u.cursor.left + 14;
    let y = or.top - wr.top + u.cursor.top + 14;
    const tw = tooltipEl.offsetWidth, th = tooltipEl.offsetHeight;
    if (x + tw > wr.width - 4) x = or.left - wr.left + u.cursor.left - tw - 10;
    if (y + th > wr.height - 4) y = or.top - wr.top + u.cursor.top - th - 10;
    tooltipEl.style.left = x + 'px';
    tooltipEl.style.top = y + 'px';
  }

  return { init, build, setData, applyEmphasis, getU: () => u };
})();

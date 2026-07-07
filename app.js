(() => {
  const C = FMIVIS.config;
  const $ = id => document.getElementById(id);

  const store = {
    hoveredId: null,
    hoverSource: null,
    pinnedIds: new Set(),
    quantity: C.DEFAULT_QUANTITY,
    rangeIdx: C.DEFAULT_RANGE,
    model: null,
    subs: [],
    on(f) { this.subs.push(f); },
    emit() { for (const f of this.subs) f(this); },
    setHovered(id, src) {
      if (id === this.hoveredId) return;
      this.hoveredId = id;
      this.hoverSource = src;
      this.emit();
    },
    togglePin(id) {
      if (this.pinnedIds.has(id)) this.pinnedIds.delete(id);
      else this.pinnedIds.add(id);
      this.emit();
    },
  };

  // ---- controls ----
  const qSel = $('quantity');
  for (const q of C.QUANTITIES) {
    const o = document.createElement('option');
    o.value = q.id;
    o.textContent = q.unit && q.unit !== 'code' ? `${q.label} (${q.unit})` : q.label;
    qSel.appendChild(o);
  }
  qSel.value = store.quantity;
  qSel.addEventListener('change', () => {
    store.quantity = qSel.value;
    renderView();   // client-side re-slice, no network
  });

  const rangesEl = $('ranges');
  C.RANGES.forEach((r, i) => {
    const b = document.createElement('button');
    b.textContent = r.label;
    b.addEventListener('click', () => {
      if (store.rangeIdx === i) return;
      store.rangeIdx = i;
      updateRangeButtons();
      load(true);
    });
    rangesEl.appendChild(b);
  });
  function updateRangeButtons() {
    [...rangesEl.children].forEach((b, i) => b.classList.toggle('active', i === store.rangeIdx));
    $('rangenote').hidden = C.RANGES[store.rangeIdx].timestep === 'data';
  }

  // ---- fetch + refresh ----
  // Minute polls (at second :POLL_AT_SECOND) fetch only a ~20 min tail and merge it
  // into the current model; a full-window refetch runs every FULL_REFRESH_MS to pick
  // up late corrections and station-set changes, and to trim the window back to size.
  let controller = null;
  let tickTimer = null;
  let lastFullAt = 0;      // last successful full load
  let fullAttemptAt = 0;   // last full-load attempt: bounds retry cost after failures

  async function load(showOverlay) {
    const range = C.RANGES[store.rangeIdx];
    if (controller) controller.abort();
    const my = controller = new AbortController();
    fullAttemptAt = Date.now();
    if (showOverlay) {
      $('overlaymsg').textContent = `Fetching all stations, ${range.label}…`;
      $('overlay').hidden = false;
    }
    try {
      const model = await FMIVIS.data.fetchWindow(range, my.signal);
      store.model = model;
      lastFullAt = Date.now();
      hideBanner();
      applyModel(model);
    } catch (err) {
      if (err.name === 'AbortError') return;
      my.abort();   // cancel remaining parallel chunk fetches
      showBanner('Could not load FMI data: ' + err.message
        + (store.model ? ` — showing data fetched at ${stampStr(store.model.fetchedAt)}` : ''));
    } finally {
      if (my === controller) {
        controller = null;
        $('overlay').hidden = true;
      }
    }
  }

  // minute poll: merge the tail in place; failures stay silent (next tick retries),
  // only full loads surface the banner
  async function pollTail() {
    const model = store.model;
    const range = C.RANGES[store.rangeIdx];
    const my = controller = new AbortController();
    try {
      const sinceMs = model.times[model.times.length - 1] * 1000 - C.TAIL_OVERLAP_MS;
      const rows = await FMIVIS.data.fetchTail(range, sinceMs, my.signal);
      if (my !== controller || !rows.length) return;
      if (!FMIVIS.data.mergeTail(model, rows)) {
        await load(false);   // unseen station or non-appendable time: rebuild
        return;
      }
      applyModel(model);
    } catch (err) {
      if (err.name !== 'AbortError') console.warn('Tail poll failed, retrying next minute:', err);
    } finally {
      if (my === controller) controller = null;
    }
  }

  function applyModel(model) {
    if (!FMIVIS.chart.setData(model, store.quantity, C.RANGES[store.rangeIdx].hours)) {
      renderView();
    } else {
      FMIVIS.map.renderStations(model, store.quantity);
      updateCount();
    }
    updateStamp();
  }

  function scheduleTick() {
    clearTimeout(tickTimer);
    let delay = C.POLL_AT_SECOND * 1000 - Date.now() % 60000;
    if (delay <= 0) delay += 60000;
    tickTimer = setTimeout(tick, delay);
  }

  async function tick() {
    if (!document.hidden && !controller) {   // skip while hidden or mid-fetch, stay armed
      const m = store.model;
      const rangeMatches = m && m.range === C.RANGES[store.rangeIdx];
      const needFull = !m || !rangeMatches || Date.now() - lastFullAt >= C.FULL_REFRESH_MS;
      if (needFull && Date.now() - fullAttemptAt >= C.FULL_RETRY_MS) {
        await load(false);
      } else if (rangeMatches) {
        // between full-load retries the cheap tail keeps the chart live; if the
        // range is out of sync (failed switch) tails would mislabel data, so skip
        await pollTail();
      }
    }
    scheduleTick();
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && store.model && Date.now() - store.model.fetchedAt > 60 * 1000) {
      clearTimeout(tickTimer);
      tick();   // catch up now; tick re-arms the schedule
    }
  });

  // ---- rendering ----
  function renderView() {
    const m = store.model;
    if (!m) return;
    FMIVIS.chart.build(m, store.quantity, C.RANGES[store.rangeIdx].hours);
    FMIVIS.map.renderStations(m, store.quantity);
    FMIVIS.map.applyEmphasis(store, m);
    updateCount();
  }

  function updateCount() {
    const m = store.model;
    const qdef = C.QUANTITIES.find(q => q.id === store.quantity);
    $('stationcount').textContent =
      `${m.hasData[store.quantity].size}/${m.order.length} stations report ${qdef.label.toLowerCase()}`;
  }

  const stampFmt = new Intl.DateTimeFormat('fi-FI', {
    timeZone: 'Europe/Helsinki', hour: '2-digit', minute: '2-digit',
  });
  function stampStr(ms) { return stampFmt.format(new Date(ms)); }
  function updateStamp() { $('updated').textContent = 'updated ' + stampStr(store.model.fetchedAt); }

  function showBanner(msg) { $('bannermsg').textContent = msg; $('banner').hidden = false; }
  function hideBanner() { $('banner').hidden = true; }
  $('retry').addEventListener('click', () => load(true));

  // ---- pinned chips ----
  function renderChips() {
    const el = $('chips');
    el.innerHTML = '';
    const m = store.model;
    if (!m) return;
    for (const id of store.pinnedIds) {
      const st = m.stationsById.get(id);
      if (!st) continue;
      const chip = document.createElement('span');
      chip.className = 'chip';
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = C.colorFor(st.lat, 1);
      const name = document.createElement('span');
      name.textContent = st.name;
      const x = document.createElement('button');
      x.textContent = '×';
      x.title = 'Unpin';
      x.addEventListener('click', () => store.togglePin(id));
      chip.addEventListener('pointerenter', () => store.setHovered(id, 'chip'));
      chip.addEventListener('pointerleave', () => store.setHovered(null, 'chip'));
      chip.append(dot, name, x);
      el.appendChild(chip);
    }
  }

  // ---- subscribers ----
  store.on(s => FMIVIS.chart.applyEmphasis(s));
  store.on(s => FMIVIS.map.applyEmphasis(s, s.model));
  let chipSig = '';
  store.on(s => {
    const sig = [...s.pinnedIds].join(',');
    if (sig !== chipSig) { chipSig = sig; renderChips(); }
  });

  // ---- boot ----
  FMIVIS.store = store;
  FMIVIS.map.init($('mapcard'), store);
  FMIVIS.chart.init($('chartwrap'), $('chart'), $('tooltip'), store);
  updateRangeButtons();
  load(true);
  scheduleTick();
})();

FMIVIS.data = (() => {
  const C = FMIVIS.config;

  // The server limits request cost by time span x parameter count (RequestLimitError),
  // and the limit is tighter for data older than the ~3-day memory cache: with our
  // full param list 48 h chunks pass only for recent data, 24 h chunks pass at any age.
  // Long windows are fetched as parallel <=24 h chunks; the fixed-timestep grid is
  // aligned to round wall-clock times server-side, so chunks merge seamlessly.
  const CHUNK_HOURS = 24;

  function stamp(ms) {
    return new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '');
  }

  function buildUrl(range, startMs, endMs) {
    const params = new URLSearchParams({
      producer: 'opendata',          // REQUIRED: omitting silently returns forecasts
      param: C.META_PARAMS.concat(C.QUANTITIES.map(q => q.id)).join(','),
      bbox: C.BBOX,
      // explicit endtime is REQUIRED: without it the API silently caps the window at 24 h
      starttime: stamp(startMs),
      endtime: stamp(endMs),
      timestep: range.timestep,
      format: 'json',
      groupareas: '0',               // REQUIRED: else stations collapse into stringified arrays
      precision: 'double',           // REQUIRED: else values rounded to integers
      tz: 'UTC',
      timeformat: 'epoch',
    });
    return C.BASE + '?' + params.toString();
  }

  async function fetchChunk(range, startMs, endMs, signal) {
    const res = await fetch(buildUrl(range, startMs, endMs), { signal });
    if (!res.ok) throw new Error('FMI request failed (HTTP ' + res.status + ')');
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error('Unexpected FMI response shape');
    return rows;
  }

  async function fetchWindow(range, signal) {
    const endMs = Date.now() + 5 * 60 * 1000;
    const startMs = endMs - range.hours * 3600 * 1000;
    const step = CHUNK_HOURS * 3600 * 1000;
    const bounds = [];
    for (let a = startMs; a < endMs; a += step) {
      bounds.push([a, Math.min(a + step, endMs)]);
    }
    const lists = await Promise.all(bounds.map(([a, b]) => fetchChunk(range, a, b, signal)));
    const rows = lists.flat();
    if (!rows.length) throw new Error('FMI returned no data');
    const model = transform(rows);
    model.range = range;   // ties the model to the RANGES entry it was fetched for
    return model;
  }

  // rows -> { times (sorted union of epochs), order (fmisids N->S),
  //           stationsById, cols[param] = Map(fmisid -> values[]), hasData[param] = Set }
  function transform(rows) {
    const qids = C.QUANTITIES.map(q => q.id);

    const timeSet = new Set();
    const stationsById = new Map();
    for (const r of rows) {
      timeSet.add(r.time);
      if (!stationsById.has(r.fmisid)) {
        stationsById.set(r.fmisid, {
          id: r.fmisid, name: r.stationname, lat: r.latitude, lon: r.longitude,
        });
      }
    }
    const times = Array.from(timeSet).sort((a, b) => a - b);
    const tIdx = new Map(times.map((t, i) => [t, i]));
    const order = Array.from(stationsById.keys())
      .sort((a, b) => stationsById.get(b).lat - stationsById.get(a).lat);

    const cols = {};
    const hasData = {};
    for (const q of qids) {
      cols[q] = new Map(order.map(id => [id, new Array(times.length).fill(null)]));
      hasData[q] = new Set();
    }
    for (const r of rows) {
      const i = tIdx.get(r.time);
      for (const q of qids) {
        const v = r[q];
        if (v != null) {
          cols[q].get(r.fmisid)[i] = v;
          hasData[q].add(r.fmisid);
        }
      }
    }

    for (const qdef of C.QUANTITIES) {
      if (!qdef.conv) continue;
      for (const arr of cols[qdef.id].values()) {
        for (let i = 0; i < arr.length; i++) {
          if (arr[i] != null) arr[i] = qdef.conv(arr[i]);
        }
      }
    }

    return { times, order, stationsById, cols, hasData, fetchedAt: Date.now() };
  }

  // one cheap request for the recent tail; merge the rows with mergeTail
  async function fetchTail(range, sinceMs, signal) {
    const endMs = Date.now() + 5 * 60 * 1000;
    return fetchChunk(range, sinceMs, endMs, signal);
  }

  // Merge a tail refetch into the model in place. Append-only by design: times only
  // extend to the right, overlap values are overwritten (late-arriving observations
  // fill in), and nothing is trimmed or removed until the next fetchWindow rebuild.
  // Returns false when an in-place merge isn't safe — an unseen station, or a time
  // missing from the grid before the current end — so the caller can fully reload.
  function mergeTail(model, rows) {
    const lastT = model.times[model.times.length - 1];
    const tIdx = new Map(model.times.map((t, i) => [t, i]));
    const fresh = new Set();
    for (const r of rows) {
      if (!model.stationsById.has(r.fmisid)) return false;
      if (!tIdx.has(r.time) && !fresh.has(r.time)) {
        if (r.time < lastT) return false;
        fresh.add(r.time);
      }
    }
    const newTimes = Array.from(fresh).sort((a, b) => a - b);
    for (const t of newTimes) {
      tIdx.set(t, model.times.length);
      model.times.push(t);
    }
    if (newTimes.length) {
      for (const q of Object.keys(model.cols)) {
        for (const arr of model.cols[q].values()) {
          for (let k = 0; k < newTimes.length; k++) arr.push(null);
        }
      }
    }
    for (const r of rows) {
      const i = tIdx.get(r.time);
      for (const qdef of C.QUANTITIES) {
        let v = r[qdef.id];
        if (v == null) continue;
        if (qdef.conv) v = qdef.conv(v);
        model.cols[qdef.id].get(r.fmisid)[i] = v;
        model.hasData[qdef.id].add(r.fmisid);
      }
    }
    model.fetchedAt = Date.now();
    return true;
  }

  // uPlot-shaped slice for one quantity; ids[i] maps series index i+1 -> fmisid.
  // ALL stations are included — no-data ones as all-null series that draw nothing —
  // so the series set stays stable across tail merges: a station's first report of
  // a quantity must not force a chart rebuild (which would reset the user's zoom).
  function chartData(model, qid) {
    return {
      data: [model.times, ...model.order.map(id => model.cols[qid].get(id))],
      ids: model.order,
    };
  }

  return { buildUrl, fetchWindow, fetchTail, mergeTail, chartData };
})();

FMIVIS.map = (() => {
  const H = 640, PAD = 10;
  let svg, dotsG, label, toPx, width;
  const circles = new Map();

  // Web Mercator with x in degrees and y in equivalent degree units -> locally conformal
  function mercY(latDeg) {
    return -Math.log(Math.tan(Math.PI / 4 + latDeg * Math.PI / 360)) * 180 / Math.PI;
  }

  function init(container, store) {
    const geom = window.FINLAND_GEOJSON;
    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    for (const poly of geom.coordinates) {
      for (const ring of poly) {
        for (const [lon, lat] of ring) {
          const y = mercY(lat);
          if (lon < xmin) xmin = lon;
          if (lon > xmax) xmax = lon;
          if (y < ymin) ymin = y;
          if (y > ymax) ymax = y;
        }
      }
    }
    const k = (H - 2 * PAD) / (ymax - ymin);
    width = Math.round((xmax - xmin) * k + 2 * PAD);
    toPx = (lon, lat) => [
      (lon - xmin) * k + PAD,
      (mercY(lat) - ymin) * k + PAD,
    ];

    const NS = 'http://www.w3.org/2000/svg';
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${H}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

    let d = '';
    for (const poly of geom.coordinates) {
      for (const ring of poly) {
        d += ring.map(([lon, lat], i) => {
          const [x, y] = toPx(lon, lat);
          return (i === 0 ? 'M' : 'L') + x.toFixed(1) + ',' + y.toFixed(1);
        }).join('') + 'Z';
      }
    }
    const land = document.createElementNS(NS, 'path');
    land.setAttribute('class', 'land');
    land.setAttribute('d', d);
    svg.appendChild(land);

    dotsG = document.createElementNS(NS, 'g');
    svg.appendChild(dotsG);

    label = document.createElementNS(NS, 'text');
    label.setAttribute('id', 'maplabel-text');
    label.setAttribute('display', 'none');
    svg.appendChild(label);

    svg.addEventListener('pointerover', e => {
      const id = e.target.dataset && e.target.dataset.fmisid;
      if (id) store.setHovered(Number(id), 'map');
    });
    svg.addEventListener('pointerout', e => {
      const id = e.target.dataset && e.target.dataset.fmisid;
      if (id) store.setHovered(null, 'map');
    });
    svg.addEventListener('click', e => {
      const id = e.target.dataset && e.target.dataset.fmisid;
      if (id) store.togglePin(Number(id));
    });

    container.appendChild(svg);
  }

  function renderStations(model, qid) {
    const NS = 'http://www.w3.org/2000/svg';
    const seen = new Set();
    for (const id of model.order) {
      const st = model.stationsById.get(id);
      let c = circles.get(id);
      if (!c) {
        c = document.createElementNS(NS, 'circle');
        const [x, y] = toPx(st.lon, st.lat);
        c.setAttribute('cx', x.toFixed(1));
        c.setAttribute('cy', y.toFixed(1));
        c.setAttribute('r', 4);
        c.setAttribute('class', 'stn');
        c.setAttribute('fill', FMIVIS.config.colorFor(st.lat, 1));
        c.dataset.fmisid = id;
        dotsG.appendChild(c);
        circles.set(id, c);
      }
      c.classList.toggle('nodata', !model.hasData[qid].has(id));
      seen.add(id);
    }
    for (const [id, c] of circles) {
      if (!seen.has(id)) {
        c.remove();
        circles.delete(id);
      }
    }
  }

  function applyEmphasis(s, model) {
    for (const [id, c] of circles) {
      const hot = id === s.hoveredId;
      const pin = s.pinnedIds.has(id);
      c.classList.toggle('hot', hot);
      c.classList.toggle('pinned', pin);
      c.setAttribute('r', hot ? 6.5 : pin ? 5.5 : 4);
      if (hot) dotsG.appendChild(c); // raise above neighbors
    }
    if (s.hoveredId != null && model && model.stationsById.has(s.hoveredId)) {
      const st = model.stationsById.get(s.hoveredId);
      const [x, y] = toPx(st.lon, st.lat);
      const left = x > width * 0.55;
      label.setAttribute('x', (left ? x - 10 : x + 10).toFixed(1));
      label.setAttribute('y', (y - 9).toFixed(1));
      label.setAttribute('text-anchor', left ? 'end' : 'start');
      label.textContent = st.name;
      label.removeAttribute('display');
    } else {
      label.setAttribute('display', 'none');
    }
  }

  return { init, renderStations, applyEmphasis };
})();

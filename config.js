window.FMIVIS = {};

FMIVIS.config = {
  BASE: 'https://opendata.fmi.fi/timeseries',
  BBOX: '19,59,32,71',
  META_PARAMS: ['fmisid', 'stationname', 'latitude', 'longitude', 'time'],
  POLL_AT_SECOND: 15,               // minute polls fire at :15, after fresh 1-min obs have landed
  TAIL_OVERLAP_MS: 20 * 60 * 1000,  // tail refetch reaches this far behind the newest sample (late arrivals)
  FULL_REFRESH_MS: 30 * 60 * 1000,  // full-window reconcile cadence
  FULL_RETRY_MS: 5 * 60 * 1000,     // min spacing between full-window attempts (failure backoff)

  // mode 'points' = no connecting lines (circular/categorical quantities)
  // conv = unit conversion applied once at ingest
  QUANTITIES: [
    { id: 'ws_10min',  label: 'Wind speed',       unit: 'm/s',  decimals: 1, min0: true },
    { id: 'wg_10min',  label: 'Wind gust',        unit: 'm/s',  decimals: 1, min0: true },
    { id: 'wd_10min',  label: 'Wind direction',   unit: '°',    decimals: 0, scale: [0, 360], mode: 'points' },
    { id: 't2m',       label: 'Temperature',      unit: '°C',   decimals: 1 },
    { id: 'td',        label: 'Dew point',        unit: '°C',   decimals: 1 },
    { id: 'rh',        label: 'Humidity',         unit: '%',    decimals: 0, scale: [0, 100] },
    { id: 'p_sea',     label: 'Pressure (sea level)', unit: 'hPa', decimals: 1 },
    { id: 'r_1h',      label: 'Rain (1 h)',       unit: 'mm',   decimals: 1, min0: true },
    { id: 'ri_10min',  label: 'Rain intensity',   unit: 'mm/h', decimals: 1, min0: true },
    { id: 'snow_aws',  label: 'Snow depth',       unit: 'cm',   decimals: 0, min0: true },
    { id: 'vis',       label: 'Visibility',       unit: 'km',   decimals: 1, min0: true, conv: v => v / 1000 },
    { id: 'n_man',     label: 'Cloud amount',     unit: '/8',   decimals: 0, scale: [0, 8] },
    { id: 'wawa',      label: 'Present weather',  unit: 'code', decimals: 0, min0: true, mode: 'points' },
  ],

  // timestep 'data' = native station cadence (some stations report every minute)
  RANGES: [
    { label: '6 h',  hours: 6,   timestep: 'data' },
    { label: '12 h', hours: 12,  timestep: 'data' },
    { label: '24 h', hours: 24,  timestep: 'data' },
    { label: '48 h', hours: 48,  timestep: 'data' },
    { label: '7 d',  hours: 168, timestep: '30' },
  ],
  DEFAULT_RANGE: 2,
  DEFAULT_QUANTITY: 'wg_10min',

  LAT_S: 59.5,
  LAT_N: 70.5,
};

// Latitude-encoded hue: south = warm orange, north = cool blue, so a front
// sweeping the country reads as a color gradient on both chart and map.
FMIVIS.config.colorFor = function (lat, alpha) {
  const c = FMIVIS.config;
  const t = Math.min(1, Math.max(0, (lat - c.LAT_S) / (c.LAT_N - c.LAT_S)));
  const hue = 25 + t * (215 - 25);
  return `hsla(${hue.toFixed(1)}, 65%, 45%, ${alpha})`;
};

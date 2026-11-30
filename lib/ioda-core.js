/*
 * IODA Report Studio — core library
 * ---------------------------------
 * One file shared by the browser dashboard (index.html) and the Node CLI
 * (cli/*.mjs). No dependencies. Plain script: in the browser it defines
 * `window.IODACore`; in Node it is `require()`-able.
 *
 * Pipeline:
 *   IODA API v2  ->  parseSeries  ->  analyzeSignal (baseline + drop segments)
 *     ->  buildCandidates (merge simultaneous drops)  ->  enrich (IODA alerts,
 *     platform-artifact check, related ASNs/regions, severity score)
 *     ->  buildPacket (evidence packet for the LLM)  ->  renderDraftBrief
 *     (deterministic Template F)  /  buildRecord (IODA documentation row)
 *
 * Every number in a packet is computed from IODA's own raw series or IODA's own
 * outage events. Nothing is estimated from chart images.
 */
(function (root) {
  'use strict';

  const VERSION = '0.3.0';
  const API = 'https://api.ioda.inetintel.cc.gatech.edu/v2';
  const DASH = 'https://ioda.inetintel.cc.gatech.edu';

  /* Signals the studio analyses. `minDrop` is the smallest relative fall that
   * can count as a drop; `k` is the robust z-score (MAD units) a value must
   * fall below the baseline median. Both must hold. Google traffic instead uses
   * IODA's own SARIMA forecast threshold, which already models daily cycles. */
  const SIGNALS = {
    bgp: {
      label: 'BGP (routing)', short: 'BGP', tag: 'BGP',
      unit: 'visible /24 address blocks',
      means: 'Routing visibility: how many of the location\'s address blocks are announced in global Internet routing tables.',
      mustNot: 'Internet users could still experience a loss in connectivity while BGP remains at normal levels.',
      minDrop: 0.03, k: 4,
    },
    'ping-slash24': {
      label: 'Active probing', short: 'Probing', tag: 'AP',
      unit: '/24 blocks answering pings',
      means: 'Reachability: how many of the location\'s address blocks answer IODA\'s pings.',
      mustNot: 'Not a percentage of people online.',
      minDrop: 0.10, k: 4,
    },
    'merit-nt': {
      label: 'Network telescope', short: 'Telescope', tag: 'Telescope',
      unit: 'unique source IPs in unsolicited traffic',
      means: 'Background traffic (scans, misconfigurations, malware) reaching Merit\'s network telescope from the location.',
      mustNot: 'Not a count of affected customers. Very noisy on its own.',
      minDrop: 0.40, k: 3,
    },
    gtr: {
      label: 'Google traffic', short: 'Google', tag: 'Google',
      unit: 'Google Search traffic',
      means: 'Google Search usage from the location; compared with expected traffic when a forecast is available.',
      mustNot: 'Not equivalent to users online. Can also move when only Google is blocked.',
      minDrop: 0.30, k: 4,
    },
  };
  const CORE_SIGNALS = ['bgp', 'ping-slash24', 'merit-nt', 'gtr'];

  const DEFAULTS = {
    baselineDays: 7,             // baseline = the N days before `from`
    maxPoints: 3000,             // per series, server-side downsampling cap
    gapSteps: 2,                 // undropped points tolerated inside one drop
    minSegmentMinutes: 20,       // shorter drops are ignored
    mergeToleranceMinutes: 30,   // drops this close in time are "simultaneous"
    artifactWindowMinutes: 20,   // +/- window for the platform-artifact check
    artifactCountryThreshold: 20,// >= this many countries with probing drops = possible measurement artifact
    maxArtifactChecks: 6,        // API calls are rate-sensitive; check the top N candidates
    relatedLimit: 8,             // ASNs / regions listed per candidate
  };

  const ENTITY_TYPES = ['country', 'region', 'asn'];

  /* ----------------------------------------------------------------- utils */

  const nowSec = () => Math.floor(Date.now() / 1000);
  const pad = (n) => String(n).padStart(2, '0');

  function fmtUTC(ts, withSeconds) {
    if (ts == null || !isFinite(ts)) return 'n/a';
    const d = new Date(ts * 1000);
    const base = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    return (withSeconds ? `${base}:${pad(d.getUTCSeconds())}` : base) + ' UTC';
  }
  // Country-to-zone mapping from the public-domain IANA tzdb zone.tab.
  // Omit multi-zone countries and network/region scopes rather than guessing.
  const SINGLE_ZONES = {"AD":"Europe/Andorra","AE":"Asia/Dubai","AF":"Asia/Kabul","AG":"America/Antigua","AI":"America/Anguilla","AL":"Europe/Tirane","AM":"Asia/Yerevan","AO":"Africa/Luanda","AS":"Pacific/Pago_Pago","AT":"Europe/Vienna","AW":"America/Aruba","AX":"Europe/Mariehamn","AZ":"Asia/Baku","BA":"Europe/Sarajevo","BB":"America/Barbados","BD":"Asia/Dhaka","BE":"Europe/Brussels","BF":"Africa/Ouagadougou","BG":"Europe/Sofia","BH":"Asia/Bahrain","BI":"Africa/Bujumbura","BJ":"Africa/Porto-Novo","BL":"America/St_Barthelemy","BM":"Atlantic/Bermuda","BN":"Asia/Brunei","BO":"America/La_Paz","BQ":"America/Kralendijk","BS":"America/Nassau","BT":"Asia/Thimphu","BW":"Africa/Gaborone","BY":"Europe/Minsk","BZ":"America/Belize","CC":"Indian/Cocos","CF":"Africa/Bangui","CG":"Africa/Brazzaville","CH":"Europe/Zurich","CI":"Africa/Abidjan","CK":"Pacific/Rarotonga","CM":"Africa/Douala","CO":"America/Bogota","CR":"America/Costa_Rica","CU":"America/Havana","CV":"Atlantic/Cape_Verde","CW":"America/Curacao","CX":"Indian/Christmas","CZ":"Europe/Prague","DJ":"Africa/Djibouti","DK":"Europe/Copenhagen","DM":"America/Dominica","DO":"America/Santo_Domingo","DZ":"Africa/Algiers","EE":"Europe/Tallinn","EG":"Africa/Cairo","EH":"Africa/El_Aaiun","ER":"Africa/Asmara","ET":"Africa/Addis_Ababa","FI":"Europe/Helsinki","FJ":"Pacific/Fiji","FK":"Atlantic/Stanley","FO":"Atlantic/Faroe","FR":"Europe/Paris","GA":"Africa/Libreville","GB":"Europe/London","GD":"America/Grenada","GE":"Asia/Tbilisi","GF":"America/Cayenne","GG":"Europe/Guernsey","GH":"Africa/Accra","GI":"Europe/Gibraltar","GM":"Africa/Banjul","GN":"Africa/Conakry","GP":"America/Guadeloupe","GQ":"Africa/Malabo","GR":"Europe/Athens","GS":"Atlantic/South_Georgia","GT":"America/Guatemala","GU":"Pacific/Guam","GW":"Africa/Bissau","GY":"America/Guyana","HK":"Asia/Hong_Kong","HN":"America/Tegucigalpa","HR":"Europe/Zagreb","HT":"America/Port-au-Prince","HU":"Europe/Budapest","IE":"Europe/Dublin","IL":"Asia/Jerusalem","IM":"Europe/Isle_of_Man","IN":"Asia/Kolkata","IO":"Indian/Chagos","IQ":"Asia/Baghdad","IR":"Asia/Tehran","IS":"Atlantic/Reykjavik","IT":"Europe/Rome","JE":"Europe/Jersey","JM":"America/Jamaica","JO":"Asia/Amman","JP":"Asia/Tokyo","KE":"Africa/Nairobi","KG":"Asia/Bishkek","KH":"Asia/Phnom_Penh","KM":"Indian/Comoro","KN":"America/St_Kitts","KP":"Asia/Pyongyang","KR":"Asia/Seoul","KW":"Asia/Kuwait","KY":"America/Cayman","LA":"Asia/Vientiane","LB":"Asia/Beirut","LC":"America/St_Lucia","LI":"Europe/Vaduz","LK":"Asia/Colombo","LR":"Africa/Monrovia","LS":"Africa/Maseru","LT":"Europe/Vilnius","LU":"Europe/Luxembourg","LV":"Europe/Riga","LY":"Africa/Tripoli","MA":"Africa/Casablanca","MC":"Europe/Monaco","MD":"Europe/Chisinau","ME":"Europe/Podgorica","MF":"America/Marigot","MG":"Indian/Antananarivo","MK":"Europe/Skopje","ML":"Africa/Bamako","MM":"Asia/Yangon","MO":"Asia/Macau","MP":"Pacific/Saipan","MQ":"America/Martinique","MR":"Africa/Nouakchott","MS":"America/Montserrat","MT":"Europe/Malta","MU":"Indian/Mauritius","MV":"Indian/Maldives","MW":"Africa/Blantyre","MZ":"Africa/Maputo","NA":"Africa/Windhoek","NC":"Pacific/Noumea","NE":"Africa/Niamey","NF":"Pacific/Norfolk","NG":"Africa/Lagos","NI":"America/Managua","NL":"Europe/Amsterdam","NO":"Europe/Oslo","NP":"Asia/Kathmandu","NR":"Pacific/Nauru","NU":"Pacific/Niue","OM":"Asia/Muscat","PA":"America/Panama","PE":"America/Lima","PH":"Asia/Manila","PK":"Asia/Karachi","PL":"Europe/Warsaw","PM":"America/Miquelon","PN":"Pacific/Pitcairn","PR":"America/Puerto_Rico","PW":"Pacific/Palau","PY":"America/Asuncion","QA":"Asia/Qatar","RE":"Indian/Reunion","RO":"Europe/Bucharest","RS":"Europe/Belgrade","RW":"Africa/Kigali","SA":"Asia/Riyadh","SB":"Pacific/Guadalcanal","SC":"Indian/Mahe","SD":"Africa/Khartoum","SE":"Europe/Stockholm","SG":"Asia/Singapore","SH":"Atlantic/St_Helena","SI":"Europe/Ljubljana","SJ":"Arctic/Longyearbyen","SK":"Europe/Bratislava","SL":"Africa/Freetown","SM":"Europe/San_Marino","SN":"Africa/Dakar","SO":"Africa/Mogadishu","SR":"America/Paramaribo","SS":"Africa/Juba","ST":"Africa/Sao_Tome","SV":"America/El_Salvador","SX":"America/Lower_Princes","SY":"Asia/Damascus","SZ":"Africa/Mbabane","TC":"America/Grand_Turk","TD":"Africa/Ndjamena","TF":"Indian/Kerguelen","TG":"Africa/Lome","TH":"Asia/Bangkok","TJ":"Asia/Dushanbe","TK":"Pacific/Fakaofo","TL":"Asia/Dili","TM":"Asia/Ashgabat","TN":"Africa/Tunis","TO":"Pacific/Tongatapu","TR":"Europe/Istanbul","TT":"America/Port_of_Spain","TV":"Pacific/Funafuti","TW":"Asia/Taipei","TZ":"Africa/Dar_es_Salaam","UG":"Africa/Kampala","UY":"America/Montevideo","VA":"Europe/Vatican","VC":"America/St_Vincent","VE":"America/Caracas","VG":"America/Tortola","VI":"America/St_Thomas","VN":"Asia/Ho_Chi_Minh","VU":"Pacific/Efate","WF":"Pacific/Wallis","WS":"Pacific/Apia","YE":"Asia/Aden","YT":"Indian/Mayotte","ZA":"Africa/Johannesburg","ZM":"Africa/Lusaka","ZW":"Africa/Harare"};
  function humanTime(ts, result) {
    if (ts == null || !Number.isFinite(ts)) return 'n/a';
    const d = new Date(ts * 1000);
    const format = zone => new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    const utc = format('UTC') + ' UTC';
    const zone = result.query.entityType === 'country' ? SINGLE_ZONES[String(result.query.entityCode).toUpperCase()] : null;
    if (!zone) return utc;
    try { return `${utc} (${format(zone)} local time, ${zone})`; } catch { return utc; }
  }
  function fmtDay(ts) {
    const d = new Date(ts * 1000);
    return `${d.getUTCDate()} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }
  function fmtDuration(sec) {
    if (sec == null || !isFinite(sec)) return 'n/a';
    if (sec < 3600) return `${Math.round(sec / 60)} min`;
    const h = sec / 3600;
    return h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days (${Math.round(h)} h)`;
  }
  const cleanName = (n) => String(n || '').replace(/\s*\(\)\s*$/, '');
  const pct = (r) => (r == null || !isFinite(r) ? 'n/a' : `${Math.round(r * 100)}%`);

  function median(arr) {
    const a = arr.filter((x) => x != null && isFinite(x)).sort((x, y) => x - y);
    if (!a.length) return null;
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function mad(arr, med) {
    const dev = arr.filter((x) => x != null && isFinite(x)).map((x) => Math.abs(x - med));
    const m = median(dev);
    return m == null ? null : 1.4826 * m;
  }
  function parseUTC(s) {
    // Accepts unix seconds, or ISO-ish "2026-10-27T17:30Z" / "2026-10-27 17:30" (treated as UTC).
    if (typeof s === 'number') return s;
    if (/^\d{9,11}$/.test(String(s).trim())) return Number(s);
    let t = String(s).trim().replace(' ', 'T');
    if (!/[zZ]|[+-]\d\d:?\d\d$/.test(t)) t += 'Z';
    const ms = Date.parse(t);
    if (isNaN(ms)) throw new Error(`Could not read the time "${s}". Use e.g. 2026-10-27T17:30Z.`);
    return Math.floor(ms / 1000);
  }
  function dashboardUrl(entityType, entityCode, from, until) {
    return `${DASH}/${entityType}/${encodeURIComponent(entityCode)}?from=${from}&until=${until}`;
  }

  /* ------------------------------------------------------------ API client */

  function makeClient(opts) {
    const o = opts || {};
    const doFetch = o.fetch || ((...a) => root.fetch(...a));
    const log = o.log || (() => {});
    async function get(path, params) {
      const q = new URLSearchParams();
      Object.entries(params || {}).forEach(([k, v]) => { if (v != null && v !== '') q.set(k, v); });
      const url = `${API}${path}${q.toString() ? '?' + q : ''}`;
      log(`GET ${url}`);
      let res;
      try { res = await doFetch(url, { signal: o.signal }); }
      catch (e) { const err = new Error(`Could not reach the IODA API (${e.message}).`); err.network = true; throw err; }
      let body;
      try { body = await res.json(); }
      catch (e) { throw new Error(`The IODA API answered HTTP ${res.status} without JSON for ${path}. Try a shorter time range.`); }
      if (!res.ok || body.error) throw new Error(`IODA API: ${body.error || 'HTTP ' + res.status} (${path})`);
      return { url, data: body.data };
    }
    return {
      get,
      searchEntities: (search, entityType, limit) => get('/entities/query', { search, entityType, limit: limit || 12 }),
      entity: (entityType, entityCode) => get('/entities/query', { entityType, entityCode }),
      countryOfAsn: (asn) => get('/entities/query', { entityType: 'country', relatedTo: `asn/${asn}` }),
      signals: (entityType, entityCode, from, until, maxPoints) =>
        get(`/signals/raw/${entityType}/${encodeURIComponent(entityCode)}`, { from, until, maxPoints }),
      events: (params) => get('/outages/events', Object.assign({ extendWindow: 0, limit: 2000 }, params)),
      summary: (params) => get('/outages/summary', Object.assign({ extendWindow: 0 }, params)),
    };
  }

  /* --------------------------------------------------------- series parsing */

  /* The raw-signals endpoint returns, per datasource, {from, step, values[]}.
   * Most values are numbers; `gtr-sarima` values are [{agg_values:{observed,
   * predicted, threshold}}]. We keep the four core signals and attach the
   * SARIMA forecast to Google traffic. Output is compact and JSON-safe so it
   * can be saved in case files. */
  function parseSeries(rawData) {
    const list = (rawData && rawData[0]) || [];
    const pick = (ds, subtype) =>
      list.find((s) => s.datasource === ds && (!subtype || s.subtype === subtype)) ||
      list.find((s) => s.datasource === ds);
    const out = {};
    for (const ds of CORE_SIGNALS) {
      const s = ds === 'gtr' ? pick('gtr', 'WEB_SEARCH') : pick(ds);
      if (!s || !Array.isArray(s.values)) continue;
      const entry = {
        ds, from: s.from, step: s.step, nativeStep: s.nativeStep, subtype: s.subtype || null,
        v: s.values.map((x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)),
      };
      if (ds === 'gtr') {
        const sar = pick('gtr-sarima', s.subtype);
        if (sar && Array.isArray(sar.values)) {
          const byTs = new Map();
          sar.values.forEach((x, i) => {
            const av = Array.isArray(x) && x[0] && x[0].agg_values;
            if (av) byTs.set(sar.from + i * sar.step, av);
          });
          entry.e = entry.v.map((_, i) => { const av = byTs.get(s.from + i * s.step); return av ? av.predicted : null; });
          entry.th = entry.v.map((_, i) => { const av = byTs.get(s.from + i * s.step); return av ? av.threshold : null; });
        }
      }
      out[ds] = entry; // Keep even entirely missing series for data-quality reporting.
    }
    return out;
  }

  const seriesPoints = (s) =>
    s.v.map((v, i) => ({ t: s.from + i * s.step, v, e: s.e ? s.e[i] : null, th: s.th ? s.th[i] : null }));

  /* -------------------------------------------------------- signal analysis */

  function analyzeSignal(series, from, until, cfg) {
    const c = Object.assign({}, DEFAULTS, cfg);
    const meta = SIGNALS[series.ds];
    const allPts = seriesPoints(series);
    const pts = allPts.filter((p) => p.v != null);
    const windowPts = allPts.filter((p) => p.t >= from && p.t <= until);
    const inWin = windowPts.filter((p) => p.v != null);
    const res = {
      ds: series.ds, label: meta.label, unit: meta.unit, step: series.step,
      method: null, baseline: null, status: 'ok', note: null,
      window: null, ratios: [], segments: [],
      missingSamples: windowPts.length - inWin.length, expectedSamples: windowPts.length,
    };
    if (inWin.length < 3) { res.status = 'no-data'; res.note = 'IODA has too few data points for this signal in the window.'; return res; }

    let basePts = pts.filter((p) => p.t < from);
    let baselineScope = `${c.baselineDays}-day median before the window`;
    if (basePts.length < 12) { basePts = inWin; baselineScope = 'median of the window itself (no earlier data)'; }

    const useForecast = series.ds === 'gtr' && inWin.some((p) => p.e != null && p.th != null);
    let ratioOf, isDrop;
    if (useForecast) {
      res.method = 'below IODA SARIMA forecast threshold';
      res.baseline = { scope: 'IODA SARIMA forecast for each half hour', median: median(basePts.map((p) => p.e)), mad: null, points: basePts.length };
      ratioOf = (p) => (p.v != null && p.e > 0 ? p.v / p.e : null);
      isDrop = (p) => p.th != null && p.e > 0 && p.v < p.th && p.v / p.e < 1 - meta.minDrop;
    } else {
      const med = median(basePts.map((p) => p.v));
      if (!med) { res.status = 'no-data'; res.note = 'Baseline is zero; this signal cannot be compared.'; return res; }
      const m = mad(basePts.map((p) => p.v), med) || 0;
      // A drop must be BOTH k robust deviations below the median AND minDrop under it.
      const thr = Math.min(med - meta.k * m, med * (1 - meta.minDrop));
      res.method = `below baseline median - ${meta.k}xMAD and >= ${Math.round(meta.minDrop * 100)}% under baseline`;
      res.baseline = { scope: baselineScope, median: med, mad: m, threshold: thr, points: basePts.length };
      ratioOf = (p) => p.v == null ? null : p.v / med;
      isDrop = (p) => p.v < thr;
    }

    res.ratios = windowPts.map((p) => ({ t: p.t, r: ratioOf(p) }));
    const minP = inWin.reduce((a, p) => { const r = ratioOf(p); return r != null && (a == null || r < a.r) ? { t: p.t, r, v: p.v } : a; }, null);
    const last = windowPts[windowPts.length - 1];
    res.window = { min: minP, latest: { t: last.t, r: ratioOf(last), v: last.v }, points: inWin.length };

    // Drop segments
    const minLen = Math.max(c.minSegmentMinutes * 60, series.step);
    let seg = null, gap = 0;
    const segs = [];
    for (let i = 0; i < windowPts.length; i++) {
      const p = windowPts[i];
      // Missing observations are neither zero nor evidence of recovery.
      if (p.v == null || ratioOf(p) == null || (useForecast && p.th == null)) {
        if (seg) { segs.push(seg); seg = null; gap = 0; }
        continue;
      }
      if (isDrop(p)) {
        const r = ratioOf(p);
        if (!seg) seg = { start: p.t, lastDrop: p.t, min: { t: p.t, r, v: p.v }, recovery: null };
        seg.lastDrop = p.t; seg.recovery = null; gap = 0;
        if (r != null && r < seg.min.r) seg.min = { t: p.t, r, v: p.v };
      } else if (seg) {
        gap++;
        if (gap === 1) seg.recovery = p.t;
        if (gap > c.gapSteps) { segs.push(seg); seg = null; gap = 0; }
      }
    }
    if (seg) { if (gap === 0) seg.recovery = null; segs.push(seg); }
    res.segments = segs
      .map((s) => {
        const ongoing = s.recovery == null || s.recovery <= s.lastDrop;
        const end = ongoing ? s.lastDrop + series.step : s.recovery;
        return { ds: series.ds, start: s.start, end, ongoing, duration: end - s.start, minRatio: s.min.r, minAt: s.min.t, minValue: s.min.v };
      })
      .filter((s) => s.duration >= minLen);
    return res;
  }

  // Display only: normalize each raw series by its own largest observation in
  // the selected window. Never feed this into detection or evidence packets.
  function chartSeries(result, mode = 'window') {
    return result.signals.filter(s => s.status === 'ok' || (mode === 'window' && result.series && result.series[s.ds])).map(s => {
      const raw = result.series && result.series[s.ds];
      if (mode !== 'window') return {...s, ratios: s.ratios || []};
      if (!raw) return {...s, ratios: []};
      const points = seriesPoints(raw).filter(p => p.t >= result.query.from && p.t <= result.query.until);
      const values = points.filter(p => Number.isFinite(p.v) && p.v >= 0).map(p => p.v);
      const peak = values.length ? Math.max(...values) : null;
      return {...s, ratios: points.map(p => ({t:p.t, r: !Number.isFinite(p.v) || p.v < 0 || !(peak > 0) ? null : p.v / peak}))};
    });
  }

  // Overlapping alert summaries are leads, not proof of a shared incident.
  function dedupeRelated(rows) {
    const unique = new Map();
    for (const row of rows || []) {
      if (row.code == null) continue;
      const key = String(row.code).replace(/^AS/i, '');
      if (!unique.has(key) || (row.score || 0) > (unique.get(key).score || 0)) unique.set(key, {...row, code:key});
    }
    return [...unique.values()];
  }
  function networkOverlapNote(cand) {
    const nets = dedupeRelated(cand.related?.asns);
    if (nets.length < 2) return '';
    return `Multiple distinct ASNs have alerts in the selected event window (${nets.map(a => 'AS' + a.code).join(', ')}). Possible overlapping or duplicate incident reports: keep the network identities separate and verify whether they share a cause before counting incidents.`;
  }

  /* ---------------------------------------------------- candidate outages */

  function buildCandidates(signalResults, cfg) {
    const c = Object.assign({}, DEFAULTS, cfg);
    const tol = c.mergeToleranceMinutes * 60;
    const segs = signalResults.flatMap((s) => s.segments).sort((a, b) => a.start - b.start);
    const clusters = [];
    for (const s of segs) {
      const cur = clusters[clusters.length - 1];
      if (cur && s.start <= cur.end + tol) { cur.segs.push(s); cur.end = Math.max(cur.end, s.end); }
      else clusters.push({ start: s.start, end: s.end, segs: [s] });
    }
    return clusters.map((cl, i) => {
      const bySignal = {};
      for (const s of cl.segs) {
        const b = bySignal[s.ds];
        if (!b) bySignal[s.ds] = Object.assign({}, s);
        else {
          b.start = Math.min(b.start, s.start); b.end = Math.max(b.end, s.end);
          b.ongoing = b.ongoing || s.ongoing; b.duration = b.end - b.start;
          if (s.minRatio < b.minRatio) { b.minRatio = s.minRatio; b.minAt = s.minAt; b.minValue = s.minValue; }
        }
      }
      const signals = CORE_SIGNALS.filter((ds) => bySignal[ds]).map((ds) => bySignal[ds]);
      const severity = signals.reduce((a, s) => a + (1 - Math.max(0, s.minRatio)) * (s.duration / 3600), 0);
      return {
        id: `C${i + 1}`, begin: cl.start, end: cl.end, duration: cl.end - cl.start,
        ongoing: signals.some((s) => s.ongoing), signals, signalCount: signals.length,
        severity: Math.round(severity * 100) / 100,
        iodaAlerts: {}, detector: {}, artifact: { checked: false }, related: { asns: [], regions: [] },
        classification: null,
      };
    });
  }

  /* Classification rule (v0.2.1):
   *  - suspected-artifact: an Active Probing-only candidate coincides with drops in
   *    >= artifactCountryThreshold other countries; this is a review flag, not proof.
   *  - corroborated: 2+ signals dropped together AND at least one of them is an
   *    infrastructure signal (BGP or active probing). Telescope + Google alone
   *    produced a false positive in validation (Ireland, 18 Oct 2026, 05:00 UTC).
   *  - needs-confirmation: everything else (1 signal, or no infrastructure signal).
   *    IODA's guidance: report only with an outside confirmation. */
  const INFRA_SIGNALS = ['bgp', 'ping-slash24'];
  function classify(cand) {
    if (cand.signalCount === 1 && cand.signals[0].ds === 'ping-slash24' && cand.artifact && cand.artifact.verdict === 'suspected-artifact') return 'suspected-artifact';
    const infra = cand.signals.some((s) => INFRA_SIGNALS.includes(s.ds));
    return cand.signalCount >= 2 && infra ? 'corroborated' : 'needs-confirmation';
  }
  const CLASS_LABEL = {
    'corroborated': 'Outage: 2+ IODA signals dropped together, incl. routing or probing',
    'needs-confirmation': 'Needs confirmation: 1 signal, or no routing/probing drop',
    'suspected-artifact': 'Possible Active Probing measurement glitch — verify',
  };

  function attachAlerts(cand, events, availableSignals, eventsChecked = true) {
    for (const ds of CORE_SIGNALS) {
      if (!availableSignals.includes(ds)) { cand.iodaAlerts[ds] = 'NA'; cand.detector[ds] = 'NA'; continue; }
      cand.iodaAlerts[ds] = eventsChecked ? events.some((e) => e.datasource === ds && e.start < cand.end && e.start + e.duration > cand.begin) : 'UNKNOWN';
      cand.detector[ds] = cand.signals.some((s) => s.ds === ds);
    }
  }

  /* --------------------------------------------------------- orchestration */

  /**
   * Run the whole pipeline for one entity and window.
   * @returns {Promise<object>} a "result" object: JSON-safe, can be saved as a case file.
   */
  async function investigate(params, opts) {
    const o = opts || {};
    const c = Object.assign({}, DEFAULTS, o.cfg);
    const progress = o.onProgress || (() => {});
    const api = makeClient({ fetch: o.fetch, signal: o.signal, log: o.log });
    const entityType = params.entityType;
    let entityCode = String(params.entityCode || '').trim();
    const from = parseUTC(params.from);
    const until = parseUTC(params.until);
    if (!ENTITY_TYPES.includes(entityType)) throw new Error(`Entity type must be one of ${ENTITY_TYPES.join(', ')}.`);
    if (!(until > from)) throw new Error('The end of the window must be after the start.');
    if (until - from > 45 * 86400) throw new Error('Keep the window to 45 days or less so the API can answer.');
    const baselineFrom = from - c.baselineDays * 86400;
    const requests = [];
    const track = (r) => { requests.push(r.url); return r.data; };

    progress('Looking up the entity');
    if (!entityCode) throw new Error('Enter a country, region or network.');
    if (entityType === 'asn') entityCode = entityCode.replace(/^AS\s*/i, '');
    if (entityType === 'country') {
      if (/^[a-z]{2}$/i.test(entityCode)) entityCode = entityCode.toUpperCase();
      else {
        const matches = track(await api.searchEntities(entityCode, 'country', 30)) || [];
        const exact = matches.find(e => cleanName(e.name).toLowerCase() === entityCode.toLowerCase());
        const found = exact || (matches.length === 1 ? matches[0] : null);
        if (!found) throw new Error('Choose a country from the suggestions or enter its two-letter code.');
        entityCode = String(found.code);
      }
    }
    let entity = { code: entityCode, name: entityCode, type: entityType, attrs: {} };
    try {
      const d = track(await api.entity(entityType, entityCode));
      if (d && d[0]) entity = { code: d[0].code, name: cleanName(d[0].name), type: d[0].type, attrs: d[0].attrs || {} };
    } catch (e) { /* name lookup is optional */ }
    let country = entityType === 'country' ? { code: entity.code, name: entity.name } : null;
    if (entityType === 'asn') {
      try { const d = track(await api.countryOfAsn(entityCode)); if (d && d[0]) country = { code: d[0].code, name: d[0].name }; } catch (e) { /* optional */ }
    }

    progress('Downloading raw signals');
    const raw = track(await api.signals(entityType, entityCode, baselineFrom, until, c.maxPoints));
    const series = parseSeries(raw);
    const available = Object.keys(series).filter(ds => series[ds].v.some(v => v != null));
    if (!Object.keys(series).length) throw new Error(`IODA returned no signal series for ${entityType} ${entityCode} in this window.`);

    progress('Analysing signals');
    const signals = CORE_SIGNALS.filter((ds) => series[ds]).map((ds) => analyzeSignal(series[ds], from, until, c));
    const candidates = buildCandidates(signals, c);

    progress('Fetching IODA outage events');
    let events = [], eventsChecked = false, eventsSource = null, summarySource = null;
    try {
      const response = await api.events({ entityType, entityCode, from, until });
      const d = track(response); eventsChecked = true; eventsSource = response.url;
      events = (d || []).map((e) => ({ datasource: e.datasource, method: e.method, start: e.start, duration: e.duration, score: e.score }));
    } catch (e) { /* events are optional */ }
    let severityScore = null;
    try {
      const response = await api.summary({ entityType, entityCode, from, until });
      const d = track(response); summarySource = response.url;
      if (d && d[0]) severityScore = { overall: d[0].scores.overall, bySource: d[0].scores, eventCount: d[0].event_cnt };
    } catch (e) { /* optional */ }

    candidates.forEach((cand) => attachAlerts(cand, events, available, eventsChecked));

    // Platform-artifact check: did many countries "drop" in the same minutes?
    const ranked = candidates.slice().sort((a, b) => b.severity - a.severity);
    const probingRanked = ranked.filter(cand => cand.signals.some(s => s.ds === 'ping-slash24')).slice(0, c.maxArtifactChecks);
    for (const [i, cand] of probingRanked.entries()) {
      progress(`Checking simultaneous Active Probing drops (${i + 1}/${probingRanked.length})`);
      try { cand.artifact = await checkArtifact(api, cand, entity, c, track); }
      catch (e) { cand.artifact = { checked: false, error: e.message }; }
      // Keep observed minima; simultaneous probing drops alone cannot prove a measurement fault.
    }

    // Related networks/regions for country-level candidates worth reporting.
    if (entityType === 'country') {
      const worth = ranked.filter((cd) => classify(cd) !== 'suspected-artifact').slice(0, c.maxArtifactChecks); // bounded enrichment; not all candidates may be checked
      for (const cand of worth) {
        progress(`Finding affected networks for ${cand.id}`);
        cand.related = await relatedFor(api, entity.code, cand, c, track);
      }
    }
    candidates.forEach((cand) => { cand.classification = classify(cand); });

    return {
      schema: 'ioda-report-studio-result/1',
      generator: `IODA Report Studio ${VERSION}`,
      generatedAt: new Date().toISOString(),
      query: { entityType, entityCode: entity.code, from, until, baselineFrom, baselineDays: c.baselineDays },
      config: c,
      entity, country,
      dashboardUrl: dashboardUrl(entityType, entity.code, from, until),
      requests,
      series,
      signals,
      events, eventsChecked, eventsSource, summarySource,
      severityScore,
      candidates,
    };
  }

  async function checkArtifact(api, cand, entity, c, track) {
    const w = c.artifactWindowMinutes * 60;
    const probing = cand.signals.filter(s => s.ds === 'ping-slash24');
    if (!probing.length) return { checked: false, reason: 'Active Probing did not drop' };
    const starts = probing.map((s) => s.start);
    const from = Math.min(...starts) - w;
    const until = Math.min(Math.max(...starts) + w, from + 6 * 3600);
    const response = await api.events({ entityType: 'country', from, until, limit: 5000 });
    const d = track(response);
    if (Array.isArray(d) && d.length >= 5000) return {checked:false, reason:'Comparison returned the API limit; country count may be incomplete'};
    let worst = { ds: 'ping-slash24', countries: 0, at: probing[0].start };
    for (const s of probing) {
      const set = new Set();
      for (const e of d || []) {
        if (e.datasource !== s.ds || typeof e.location !== 'string' || !e.location.startsWith('country/') || Math.abs(e.start - s.start) > w) continue;
        if (entity.type === 'country' && e.location === `country/${entity.code}`) continue;
        set.add(e.location);
      }
      if (set.size > worst.countries) worst = { ds: s.ds, countries: set.size, at: s.start };
    }
    return {
      checked: true, sourceUrl: response.url,
      maxSimultaneousCountries: worst.countries,
      datasource: worst.ds,
      at: worst.at,
      threshold: c.artifactCountryThreshold,
      verdict: worst.countries >= c.artifactCountryThreshold ? (cand.signalCount === 1 ? 'suspected-artifact' : 'review') : 'clear',
    };
  }

  async function relatedFor(api, countryCode, cand, c, track) {
    const out = { asns: [], regions: [], asnChecked: false, regionChecked: false, asnSource: null, regionSource: null };
    const q = { relatedTo: `country/${countryCode}`, from: cand.begin, until: cand.end, limit: c.relatedLimit };
    try {
      const response = await api.summary(Object.assign({ entityType: 'asn' }, q)); const d = track(response);
      out.asns = dedupeRelated((d || []).map((x) => ({ code: x.entity.code, name: cleanName(x.entity.name), org: (x.entity.attrs && x.entity.attrs.org) || '', score: Math.round(x.scores.overall) })));
      out.asnChecked = true; out.asnSource = response.url;
    } catch (e) { /* optional */ }
    try {
      const response = await api.summary(Object.assign({ entityType: 'region' }, q)); const d = track(response);
      out.regions = dedupeRelated((d || []).map((x) => ({ code: x.entity.code, name: x.entity.name, score: Math.round(x.scores.overall) })));
      out.regionChecked = true; out.regionSource = response.url;
    } catch (e) { /* optional */ }
    return out;
  }

  /* Default candidate for a brief: real (non-glitch) drops first, then the
   * most signals, then the largest depth x duration. */
  function pickFocus(result, wanted) {
    if (wanted) return result.candidates.find((c) => c.id === wanted) || null;
    const real = result.candidates.filter((c) => c.classification !== 'suspected-artifact');
    const pool = real.length ? real : result.candidates;
    return pool.slice().sort((a, b) => (b.signalCount - a.signalCount) || (b.severity - a.severity))[0] || null;
  }

  /* ------------------------------------------------------- evidence packet */

  function signalBrief(s) {
    const m = SIGNALS[s.ds];
    return {
      datasource: s.ds,
      name: m.label,
      measures: m.means,
      unit: m.unit,
      mustNotBeReadAs: m.mustNot,
      status: s.status,
      baseline: s.baseline ? { scope: s.baseline.scope, median: round(s.baseline.median), percentOfNormal: 100 } : null,
      missingSamples: s.missingSamples ?? null, expectedSamples: s.expectedSamples ?? null,
      detectionRule: s.method,
      lowestInWindow: s.window && s.window.min ? { atUTC: fmtUTC(s.window.min.t), percentOfBaseline: Math.round(s.window.min.r * 100) } : null,
      latestInWindow: s.window && s.window.latest.r != null ? { atUTC: fmtUTC(s.window.latest.t), percentOfBaseline: Math.round(s.window.latest.r * 100) } : null,
      dataStepMinutes: Math.round(s.step / 60),
    };
  }
  const round = (x) => (x == null ? null : Math.round(x * 100) / 100);

  function candidateTimeline(cand, events) {
    const items = [];
    for (const s of cand.signals) {
      const m = SIGNALS[s.ds];
      items.push({ t: s.start, utc: fmtUTC(s.start), what: `${m.label} starts to fall below its normal level`, tag: 'IODA-DATA', source: 'S1' });
      items.push({ t: s.minAt, utc: fmtUTC(s.minAt), what: `${m.label} reaches its lowest point: ${pct(s.minRatio)} of normal`, tag: 'IODA-DATA', source: 'S1' });
      if (s.minGlitch) items.push({ t: s.minGlitch.at, utc: fmtUTC(s.minGlitch.at), what: `${m.label} reads ${pct(s.minGlitch.rawMinRatio)} of normal, but ${s.minGlitch.countries} other countries dropped in the same minutes (historical detector exclusion; cause unverified); this reading was excluded in that version`, tag: 'IODA-ALERT', source: 'S2' });
      items.push(s.ongoing
        ? { t: s.end, utc: fmtUTC(s.end), what: `${m.label} has no observed recovery for this drop`, tag: 'IODA-DATA', source: 'S1' }
        : { t: s.end, utc: fmtUTC(s.end), what: `${m.label} back above the drop threshold`, tag: 'IODA-DATA', source: 'S1' });
    }
    for (const e of events) {
      if (e.start < cand.end && e.start + e.duration > cand.begin) {
        items.push({ t: e.start, utc: fmtUTC(e.start), what: `IODA's automatic detector opens a ${SIGNALS[e.datasource] ? SIGNALS[e.datasource].label : e.datasource} alert (logged length ${fmtDuration(e.duration)})`, tag: 'IODA-ALERT', source: 'S2' });
      }
    }
    return items.sort((a, b) => a.t - b.t).map(({ t, ...rest }) => rest);
  }

  function interpretations(cand) {
    const has = (ds) => cand.signals.some((s) => s.ds === ds);
    const out = [];
    if (cand.classification === 'suspected-artifact') {
      out.push(`At the same minutes, ${cand.artifact.maxSimultaneousCountries} other countries showed a ${SIGNALS[cand.artifact.datasource].label} drop. This is a possible measurement issue or shared network disruption; the country count alone does not establish which.`);
      return out;
    }
    if (cand.artifact.verdict === 'review') out.push('Active Probing dropped in many countries at once. Investigate shared network failures and measurement issues; other signal evidence is retained.');
    for (const s of cand.signals.filter((x) => x.minGlitch)) {
      out.push(`${SIGNALS[s.ds].label}'s single lowest reading (${pct(s.minGlitch.rawMinRatio)}) landed on a minute when ${s.minGlitch.countries} other countries also dropped. The historical detector excluded that reading; current rules require verification before exclusion. The saved result quotes (${pct(s.minRatio)}).`);
    }
    if (has('bgp') && has('ping-slash24')) out.push('Routing visibility and active probing both declined. These are distinct network measurements; they do not establish which networks or people lost service or why.');
    else if (has('ping-slash24') && !has('bgp')) out.push('Active probing declined without a qualifying routing drop in the Studio detector. Routing visibility and reachability are different measurements; the cause is unknown.');
    else if (has('bgp') && !has('ping-slash24')) out.push('Routing visibility declined without a qualifying probing drop in the Studio detector. The effect on users is unknown. Widespread routing changes can reflect real network events or changes to measurement/geolocation data; investigate before attributing a cause.');
    if (has('gtr') && cand.signalCount === 1) out.push('Only Google traffic fell below its detection threshold. Google traffic alone cannot establish a general Internet disruption.');
    if (has('merit-nt') && cand.signalCount === 1) out.push('Only the network telescope dropped. This signal is noisy; it should not be reported without another signal or an outside source.');
    if (cand.signalCount >= 2 && !has('bgp') && !has('ping-slash24')) out.push('Only Telescope and Google traffic crossed the Studio thresholds. No qualifying routing or probing drop was detected; check data availability and seek outside confirmation.');
    if (cand.classification === 'needs-confirmation') out.push('The Studio requires multiple qualifying signals including routing or probing for its outage label. Seek outside confirmation before reporting a single-signal candidate.');
    return out;
  }

  function scopeOf(result) {
    return { country: 'Country', region: 'Region', asn: 'ASN' }[result.query.entityType];
  }

  function buildPacket(result, candidateId, notes) {
    const cand = result.candidates.find((c) => c.id === candidateId) || null;
    const q = result.query;
    const sources = [
      { id: 'S1', type: 'IODA raw signals (API v2)', url: (result.requests || []).find(u => u.includes('/signals/raw/')) || `${API}/signals/raw/${q.entityType}/${q.entityCode}?from=${q.baselineFrom}&until=${q.until}` },
      { id: 'S2', type: 'IODA outage events (API v2)', url: result.eventsSource || (result.requests || []).find(u => u.includes('/outages/events?') && u.includes('entityCode=')) || `${API}/outages/events?entityType=${q.entityType}&entityCode=${q.entityCode}&from=${q.from}&until=${q.until}&extendWindow=0`, status: result.eventsChecked === false ? 'unavailable during analysis; not evidence of no alerts' : 'retrieved or historical snapshot' },
      { id: 'S3', type: 'IODA dashboard chart', url: result.dashboardUrl },
    ];
    const ext = ((notes && notes.external) || []).filter(n => n && String(n.text || '').trim() && /^https?:\/\/[^\s]+$/i.test(String(n.url || '').trim()));
    if (result.summarySource) sources.push({id:'S7',type:'IODA severity summary (whole selected window)',url:result.summarySource});
    ext.forEach((n, i) => sources.push({ id: `E${i + 1}`, type: 'External source (added by a human; not independently verified by Studio)', url: n.url || '', note: n.text || '' }));

    const packet = {
      schema: 'ioda-evidence-packet/1',
      generator: result.generator,
      generatedAt: result.generatedAt,
      readMe: 'All values come from IODA API data. Percentages are of each signal\'s own normal level, never of people. Canonical times are UTC; optional display fields include calculated local time for single-zone countries.',
      location: {
        name: result.entity.name, code: result.entity.code, type: q.entityType, scope: scopeOf(result),
        country: result.country ? result.country.name : null,
        organisation: (result.entity.attrs && result.entity.attrs.org) || null,
        ipAddressCount: (result.entity.attrs && result.entity.attrs.ip_count) || null,
      },
      window: {
        fromUTC: fmtUTC(q.from), untilUTC: fmtUTC(q.until),
        baseline: `${q.baselineDays} days before the window (${fmtUTC(q.baselineFrom)} to ${fmtUTC(q.from)})`,
      },
      iodaSeverityScore: result.severityScore ? Math.round(result.severityScore.overall) : null,
      signals: result.signals.map(signalBrief),
      candidatesInWindow: result.candidates.map((c) => ({
        id: c.id, classification: c.classification, beginUTC: fmtUTC(c.begin), endUTC: c.ongoing ? 'recovery not established' : fmtUTC(c.end),
        signals: c.signals.map((s) => SIGNALS[s.ds].short),
      })),
      focus: null,
      sources,
      externalNotes: ext,
      unknowns: [
        'Cause of the disruption (IODA measures connectivity, not intent or cause).',
        'Number or share of people affected.',
        'Whether service was restored for users (signal recovery is not user recovery).',
      ],
    };
    if (result.signals.some(s => s.missingSamples > 0)) packet.unknowns.push('Some raw observations are missing; missing is not zero and cannot establish connectivity or recovery.');
    if (cand) {
      if (cand.artifact.checked && cand.artifact.datasource === 'ping-slash24' && cand.artifact.at != null) {
        const w = result.config.artifactWindowMinutes * 60;
        const url = cand.artifact.sourceUrl || (result.requests || []).find(u => u.includes('/outages/events?') && u.includes('entityType=country') && !u.includes('entityCode=') && u.includes(`from=${cand.artifact.at - w}`));
        if (url) sources.push({ id: 'S4', type: 'IODA cross-country Active Probing comparison (filtered by datasource)', url });
      }
      if (cand.related.asnSource) sources.push({id:'S5',type:'IODA related ASN alert summaries',url:cand.related.asnSource});
      if (cand.related.regionSource) sources.push({id:'S6',type:'IODA related regional alert summaries',url:cand.related.regionSource});
      packet.focus = {
        id: cand.id,
        classification: cand.classification,
        classificationLabel: CLASS_LABEL[cand.classification],
        beginUTC: fmtUTC(cand.begin),
        endUTC: cand.ongoing ? null : fmtUTC(cand.end),
        beginDisplay: humanTime(cand.begin, result),
        endDisplay: cand.ongoing ? null : humanTime(cand.end, result),
        ongoingAtEndOfWindow: cand.ongoing,
        recoveryUnverified: cand.ongoing,
        duration: fmtDuration(cand.duration),
        signalsThatDropped: cand.signals.map((s) => ({
          signal: SIGNALS[s.ds].label,
          startUTC: fmtUTC(s.start),
          lowestPercentOfNormal: Math.round(s.minRatio * 100),
          lowestAtUTC: fmtUTC(s.minAt),
          recoveredUTC: s.ongoing ? null : fmtUTC(s.end),
          duration: fmtDuration(s.duration),
          ...(s.minGlitch ? { excludedGlitchReading: { atUTC: fmtUTC(s.minGlitch.at), percentOfNormal: Math.round(s.minGlitch.rawMinRatio * 100), otherCountriesAtSameMinute: s.minGlitch.countries } } : {}),
        })),
        signalsThatDidNotDrop: result.signals.filter((s) => s.status === 'ok' && s.ratios?.some(p => p.t >= cand.begin && p.t <= cand.end && p.r != null) && !cand.signals.some((x) => x.ds === s.ds)).map((s) => SIGNALS[s.ds].label),
        signalsWithoutUsableEventData: CORE_SIGNALS.filter(ds => !result.signals.some(s => s.ds === ds && s.status === 'ok' && s.ratios?.some(p => p.t >= cand.begin && p.t <= cand.end && p.r != null))).map(ds => SIGNALS[ds].label),
        iodaAutomaticAlerts: Object.fromEntries(Object.entries(cand.iodaAlerts).map(([k, v]) => [SIGNALS[k].label, v])),
        platformGlitchCheck: cand.artifact.checked && (cand.artifact.datasource === 'ping-slash24' || (cand.artifact.datasource == null && cand.signals.some(s => s.ds === 'ping-slash24')))
          ? { signal: 'Active Probing', otherCountriesDroppingAtSameMinutes: cand.artifact.maxSimultaneousCountries, threshold: cand.artifact.threshold, verdict: cand.artifact.verdict }
          : { verdict: 'not checked' },
        relatedNetworks: dedupeRelated(cand.related.asns).map((a) => `AS${a.code} — ${a.name}${a.org ? ' (' + a.org + ')' : ''}`),
        overlappingNetworkNote: networkOverlapNote(cand),
        relatedNetworkLookup: cand.related.asnChecked === true ? 'checked' : 'not verified',
        relatedRegions: cand.related.regions.map((r) => r.name),
        timeline: candidateTimeline(cand, result.events),
        interpretationsToCheck: interpretations(cand),
      };
      if (!ext.length) packet.unknowns.push('No outside source (operator statement, Cloudflare Radar, local reporting) has been added yet.');
    }
    return packet;
  }

  async function fingerprint(obj) {
    const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
    const subtle = root.crypto && root.crypto.subtle;
    if (!subtle) return null;
    const buf = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  }

  /* ------------------------------------------------ deterministic draft */

  function renderDraftBrief(result, candidateId, notes) {
    const p = buildPacket(result, candidateId, notes);
    const f = p.focus;
    const L = p.location;
    const lines = [];
    const where = L.type === 'asn' ? `${L.name}${L.organisation ? ' (' + L.organisation + ')' : ''}${L.country ? ', ' + L.country : ''}` : L.name;
    if (!f) {
      lines.push(`# ${where}: no outage candidate found`, '');
      lines.push(`_IODA Report Studio draft · ${p.generatedAt} · DRAFT, not reviewed_`, '');
      lines.push(`Between ${p.window.fromUTC} and ${p.window.untilUTC}, the available measurements for ${where} did not produce a qualifying drop candidate. Missing or insufficient data cannot establish normal connectivity. [IODA-DATA S1]`, '');
      lines.push(`Open the IODA chart to check by eye: ${result.dashboardUrl}`);
      return lines.join('\n');
    }
    const cand = result.candidates.find((c) => c.id === candidateId);
    const title = {
      'corroborated': `Internet disruption in ${where}`,
      'needs-confirmation': `Possible Internet disruption in ${where}`,
      'suspected-artifact': `${where}: possible measurement glitch`,
    }[f.classification];
    const dropped = f.signalsThatDropped.map((s) => `${s.signal} fell to ${s.lowestPercentOfNormal}% of normal`).join('; ');
    const endTxt = f.ongoingAtEndOfWindow ? 'Recovery was not established from available measurements' : `All signals that dropped were observed back above their thresholds by ${f.endDisplay}`;

    lines.push(`# ${title}, ${fmtDay(cand.begin)}`, '');
    lines.push(`_IODA Report Studio deterministic draft · generated ${p.generatedAt} · Status: **DRAFT, not reviewed by a human or by IODA**_`, '');

    if (result.generator !== `IODA Report Studio ${VERSION}`) lines.push('**Historical analysis:** this saved result was produced by an earlier detector. Rerun live before using the verdict or any excluded reading as current evidence.', '');
    lines.push('## 1. Summary: what happened?', '');
    if (f.classification === 'suspected-artifact') {
      lines.push(`On ${fmtDay(cand.begin)}, IODA data for ${where} shows a drop starting ${f.beginDisplay}: ${dropped}. [IODA-DATA S1] In the same minutes, ${cand.artifact.maxSimultaneousCountries} other countries showed the same kind of drop, which could indicate a measurement issue or a shared network disruption. [INTERPRETED] Do not report it as an outage without independent confirmation.`, '');
    } else {
      lines.push(`IODA measurements show ${f.signalsThatDropped.length === 1 ? 'one signal' : f.signalsThatDropped.length + ' distinct signals'} for ${where} dropping from ${f.beginDisplay}: ${dropped}. [IODA-DATA S1] ${endTxt}. [IODA-DATA S1]${f.classification === 'needs-confirmation' ? ' The evidence is too thin to call this an outage yet: it needs outside confirmation before it is reported. [INTERPRETED]' : ''}`, '');
      lines.push('These figures describe network measurements. They are not counts or percentages of people offline.', '');
    }

    lines.push('## 2. Outage details: where and when?', '');
    lines.push('| Field | Value | Evidence |', '| --- | --- | --- |');
    lines.push(`| Location / network | ${where} | ${L.scope} view in IODA [S3] |`);
    lines.push(`| Observed start | ${f.beginDisplay} (first signal to drop) | [IODA-DATA S1] |`);
    lines.push(`| Recovery / last update | ${f.ongoingAtEndOfWindow ? 'Recovery not established by ' + p.window.untilUTC : f.endDisplay + ' (last signal back above threshold)'} | [IODA-DATA S1] |`);
    lines.push(`| Duration | ${f.duration} | [IODA-DATA S1] |`);
    lines.push(`| Signals that dropped | ${f.signalsThatDropped.map((s) => s.signal).join(', ')} | [IODA-DATA S1] |`);
    lines.push(`| Signals without a qualifying detected drop | ${f.signalsThatDidNotDrop.join(', ') || 'none established'} | [IODA-DATA S1] |`);
    if (f.signalsWithoutUsableEventData.length) lines.push(`| Signals with no usable event observations | ${f.signalsWithoutUsableEventData.join(', ')} | [MISSING] |`);
    lines.push(`| IODA automatic alerts | ${Object.entries(f.iodaAutomaticAlerts).map(([k, v]) => `${k}: ${v === 'NA' ? 'no signal' : v === 'UNKNOWN' ? 'not checked' : v ? 'yes' : 'no'}`).join(' · ')} | [IODA-ALERT S2] |`);
    if (p.iodaSeverityScore != null) lines.push(`| IODA severity score (whole window) | ${p.iodaSeverityScore.toLocaleString('en-US')} (unitless, for ranking only) | [IODA-ALERT ${result.summarySource ? 'S7' : 'S2'}] |`);
    if (f.relatedRegions.length) lines.push(`| Regions also showing drops | ${f.relatedRegions.join(', ')} | [IODA-ALERT${cand.related.regionSource ? ' S6' : ''}] |`);
    if (f.relatedNetworks.length) lines.push(`| Networks (ASNs) also showing drops | ${f.relatedNetworks.join('; ')} | [IODA-ALERT${cand.related.asnSource ? ' S5' : ''}] |`);
    if (f.overlappingNetworkNote) lines.push(`| Overlapping network alerts | ${f.overlappingNetworkNote} | [INTERPRETED] |`);
    lines.push(`| Cross-country Active Probing check | ${f.platformGlitchCheck.verdict === 'not checked' ? (cand.signals.some(s => s.ds === 'ping-slash24') ? 'Not checked' : 'Not applicable (no probing drop)') : f.platformGlitchCheck.otherCountriesDroppingAtSameMinutes + ' other countries had matching probing alerts (threshold ' + f.platformGlitchCheck.threshold + ')'} | ${p.sources.some(s=>s.id==='S4') ? '[IODA-ALERT S4]' : '[MISSING]'} |`, '');

    lines.push('## 3. Connectivity chart: how do we know?', '');
    lines.push(`Original IODA chart for this window: ${result.dashboardUrl} [S3]`, '');
    lines.push('| Signal | What it measures | Lowest in window | Must not be read as |', '| --- | --- | --- | --- |');
    for (const s of p.signals.filter((x) => x.status === 'ok')) {
      lines.push(`| ${s.name} | ${s.measures} | ${s.lowestInWindow ? s.lowestInWindow.percentOfBaseline + '% of normal at ' + s.lowestInWindow.atUTC : 'n/a'} | ${s.mustNotBeReadAs} |`);
    }
    lines.push('', `"Normal" is the ${result.query.baselineDays}-day pre-window median (or selected-window median if earlier data is insufficient). Google uses a time-specific forecast when available. See the evidence packet for each actual reference.`, '');

    if (p.signals.some(s => s.missingSamples > 0)) lines.push('Some samples are missing; see the signal evidence table. Missing data is not a zero reading. [IODA-DATA S1]', '');
    lines.push('## 4. Timeline (UTC)', '');
    for (const t of f.timeline) lines.push(`- **${t.utc}**: ${t.what}. [${t.tag} ${t.source}]`);
    lines.push('');

    lines.push('## 5. Confirmed vs unconfirmed: what is still unknown?', '');
    lines.push('**Measured by IODA**', '');
    for (const s of f.signalsThatDropped) lines.push(`- ${s.signal} fell to ${s.lowestPercentOfNormal}% of its normal level (lowest at ${s.lowestAtUTC}). [IODA-DATA S1]`);
    lines.push('', '**Interpretation that a human must check**', '');
    for (const t of f.interpretationsToCheck) lines.push(`- ${t} [INTERPRETED]`);
    lines.push('', '**Missing**', '');
    for (const u of p.unknowns) lines.push(`- ${u} [MISSING]`);
    if (p.externalNotes.length) {
      lines.push('', '**Added by a human from outside sources**', '');
      p.externalNotes.forEach((n, i) => lines.push(`- ${n.text}${n.url ? ' (' + n.url + ')' : ''} [CORROBORATED E${i + 1}]`));
    }
    lines.push('');

    lines.push('## 6. Sources & editorial gate', '');
    for (const s of p.sources) lines.push(`- [${s.id}] ${s.type}: ${s.url}${s.note ? ' — ' + s.note : ''}`);
    lines.push('');
    lines.push('- [x] Raw IODA series downloaded and analysed (this draft)');
    lines.push(`- [${f.platformGlitchCheck.verdict === 'not checked' ? ' ' : 'x'}] Checked against simultaneous drops in other countries`);
    lines.push(`- [${p.externalNotes.length ? 'x' : ' '}] Outside source link and claim supplied (verify independently)`);
    lines.push('- [ ] Named human reviewer has read every claim against the sources');
    lines.push('- [ ] IODA team review before any public release');
    return lines.join('\n');
  }

  /* --------------------------------------------- IODA documentation record */

  const RECORD_COLUMNS = [
    'Begin time', 'End time', 'Country',
    'IODA BGP Auto Alert', 'IODA AP Auto Alert', 'IODA Telescope Auto Alert',
    'IODA BGP visible by human', 'IODA AP visible by human', 'IODA Telescope visible by human',
    'Outage score', 'Scope', 'Region', 'AS', 'IODA URL', 'Cause', 'Confirmation Status', 'More Info',
  ];
  const tf = (v) => (v === 'NA' || v === 'UNKNOWN' || v == null ? 'NA' : v ? 'TRUE' : 'FALSE');

  function recordTime(ts) {
    // IODA spreadsheet format: DD/MM/YYYY HH:MM:ss AM/PM (UTC)
    const d = new Date(ts * 1000);
    let h = d.getUTCHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
    return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(h)}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ${ap}`;
  }

  function buildRecord(result, candidateId) {
    const cand = result.candidates.find((c) => c.id === candidateId);
    if (!cand) return null;
    const q = result.query;
    const pad1h = 3600;
    return {
      'Begin time': recordTime(cand.begin),
      'End time': cand.ongoing ? '' : recordTime(cand.end),
      'Country': result.country ? result.country.name : '',
      'IODA BGP Auto Alert': tf(cand.iodaAlerts.bgp),
      'IODA AP Auto Alert': tf(cand.iodaAlerts['ping-slash24']),
      'IODA Telescope Auto Alert': tf(cand.iodaAlerts['merit-nt']),
      'IODA BGP visible by human': tf(cand.detector.bgp),
      'IODA AP visible by human': tf(cand.detector['ping-slash24']),
      'IODA Telescope visible by human': tf(cand.detector['merit-nt']),
      'Outage score': result.severityScore ? Math.round(result.severityScore.overall) : '',
      'Scope': scopeOf(result),
      'Region': q.entityType === 'region' ? result.entity.name : cand.related.regions.map((r) => r.name).join(', '),
      'AS': q.entityType === 'asn' ? result.entity.name : cand.related.asns.map((a) => a.name).join(', '),
      'IODA URL': dashboardUrl(q.entityType, q.entityCode, cand.begin - pad1h, (cand.ongoing ? q.until : cand.end) + pad1h),
      'Cause': '',
      'Confirmation Status': '',
      'More Info': `Report Studio ${cand.id}: ${CLASS_LABEL[cand.classification]}. "Visible by human" columns are pre-filled by the detector and must be checked by a person.` +
        (cand.iodaAlerts.gtr === true ? ' IODA Google-traffic alert also active.' : '') + (networkOverlapNote(cand) ? ' ' + networkOverlapNote(cand) : ''),
    };
  }

  function toCSV(rows) {
    const esc = (v) => { let s = v == null ? '' : String(v); if (/^[=+@\-\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return [RECORD_COLUMNS.map(esc).join(','), ...rows.map((r) => RECORD_COLUMNS.map((c) => esc(r[c])).join(','))].join('\n');
  }

  /* ------------------------------------------------------- prompt bundle */

  function buildPromptBundle(promptMarkdown, packet, extra) {
    const parts = [promptMarkdown.trim(), '', '---', '', '# INPUT: EVIDENCE PACKET', '', '```json', JSON.stringify(packet, null, 2), '```'];
    if (extra && extra.trim()) parts.push('', '# INPUT: REVIEWER INSTRUCTIONS', '', extra.trim());
    parts.push('', 'Write the brief now, following every rule above.');
    return parts.join('\n');
  }

  function buildAuditBundle(auditMarkdown, packet, draft, audienceProfilesText) {
    const parts = [auditMarkdown.trim(), '', '---', '', '# INPUT: EVIDENCE PACKET', '', '```json', JSON.stringify(packet, null, 2), '```', ''];
    if (audienceProfilesText) parts.push('# INPUT: AUDIENCE PROFILES', '', audienceProfilesText.trim(), '');
    parts.push('# INPUT: DRAFT BRIEF TO AUDIT', '', '````markdown', draft.trim(), '````', '', 'Audit the draft now.');
    return parts.join('\n');
  }

  /* ---------------------------------------------------- audience prompts */

  /* prompts/03_audiences.md holds a shared preamble and one profile per
   * audience. Each profile starts with an HTML comment marker:
   *   audience id="wire" label="Breaking-news alert" summary="…" length="…" tags="trail"
   * Returns {preamble, profiles:[{id,label,summary,length,tags,body}]}. */
  function parseAudiences(md) {
    const re = /<!--\s*audience\s+([\s\S]*?)-->/g;
    const marks = [];
    let m;
    while ((m = re.exec(md))) {
      const attrs = {};
      m[1].replace(/(\w+)="([^"]*)"/g, (_, k, v) => { attrs[k] = v; return ''; });
      if (attrs.id) marks.push({ start: m.index, end: re.lastIndex, attrs });
    }
    if (!marks.length) throw new Error('No audience profiles found in the audience file (marker comments are missing).');
    const preamble = md.slice(0, marks[0].start).replace(/<!--[\s\S]*?-->/g, '').replace(/^#\s[^\n]*\n/m, '').trim();
    const profiles = marks.map((mk, i) => ({
      id: mk.attrs.id,
      label: mk.attrs.label || mk.attrs.id,
      summary: mk.attrs.summary || '',
      length: mk.attrs.length || '',
      tags: mk.attrs.tags === 'trail' ? 'trail' : 'inline',
      body: md.slice(mk.end, i + 1 < marks.length ? marks[i + 1].start : md.length).trim(),
    }));
    return { preamble, profiles };
  }

  function pickProfiles(audienceDoc, ids) {
    const chosen = (ids || []).map((id) => audienceDoc.profiles.find((p) => p.id === id)).filter(Boolean);
    if (!chosen.length) throw new Error('Pick at least one audience.');
    return chosen;
  }

  /* The text an auditor needs to judge format and length (null for the default newsroom brief). */
  function audienceProfilesText(audienceDoc, ids) {
    const chosen = pickProfiles(audienceDoc, ids);
    if (chosen.length === 1 && chosen[0].id === 'newsroom') return null;
    return [audienceDoc.preamble, '', ...chosen.map((p) => p.body)].join('\n\n');
  }

  /**
   * Prompt for one or more audiences: writer rules + shared audience rules + chosen profiles
   * + evidence packet + reviewer instructions. Newsroom-only gives the plain writer prompt.
   * @param {object} opts {language, extra}
   */
  function buildAudienceBundle(writerMarkdown, audienceDoc, ids, packet, opts) {
    const o = opts || {};
    const chosen = pickProfiles(audienceDoc, ids);
    const newsroomOnly = chosen.length === 1 && chosen[0].id === 'newsroom';
    const instructions = [];
    if (o.language && !/^english$/i.test(o.language.trim())) instructions.push(`Write the audience-facing text in ${o.language.trim()}. Keep times, evidence tags, packet field names and network names as the rules say.`);
    if (o.extra && o.extra.trim()) instructions.push(o.extra.trim());

    const parts = [writerMarkdown.trim(), '', '---', ''];
    if (!newsroomOnly) {
      parts.push('# AUDIENCE PROFILES', '', `Write for: ${chosen.map((p) => p.label).join(', ')}.`, '', audienceDoc.preamble, '');
      chosen.forEach((p) => parts.push(p.body, ''));
      parts.push('---', '');
    }
    parts.push('# INPUT: EVIDENCE PACKET', '', '```json', JSON.stringify(packet, null, 2), '```');
    if (instructions.length) parts.push('', '# INPUT: REVIEWER INSTRUCTIONS', '', instructions.join('\n'));
    const ask = newsroomOnly
      ? 'Write the brief now, following every rule above.'
      : chosen.length === 1
        ? `Write the ${chosen[0].label} version now, following every rule above and its profile.`
        : `Write one section per audience, in this order: ${chosen.map((p) => p.label).join('; ')}. Start each with "# Audience: <label>". Follow every rule above and each profile.`;
    parts.push('', ask);
    return parts.join('\n');
  }

  const api = {
    VERSION, API, DASH, SIGNALS, CORE_SIGNALS, DEFAULTS, ENTITY_TYPES, CLASS_LABEL, RECORD_COLUMNS,
    fmtUTC, fmtDay, humanTime, fmtDuration, pct, cleanName, parseUTC, nowSec, median, dashboardUrl,
    makeClient, parseSeries, seriesPoints, analyzeSignal, chartSeries, dedupeRelated, networkOverlapNote, buildCandidates, classify, investigate, pickFocus,
    buildPacket, renderDraftBrief, buildRecord, toCSV, buildPromptBundle, buildAuditBundle, fingerprint,
    parseAudiences, buildAudienceBundle, audienceProfilesText,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IODACore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

/* ═══════════════════════════════════════════
   WTHR_OR_NOT — app.js

   Handles all UI logic: search, geocoding,
   weather fetching, rendering, and theming.

   APIs used (both free, no key required):
     Geocoding: geocoding-api.open-meteo.com
       — turns a city name into lat/lon coords
     Forecast:  api.open-meteo.com
       — returns current conditions + 7-day daily
   ═══════════════════════════════════════════ */

'use strict';

// ─────────────────────────────────────────────
// GLOBAL STATE
// Kept in one object so it's easy to see what
// the app "remembers" between user actions.
//   unit         — toggles temperature display
//   currentData  — last API response, kept so
//                  the unit toggle can reformat
//                  values without a new fetch
//   timezone     — IANA string from Open-Meteo
//                  (e.g. "Europe/London"), used
//                  by Intl to show local time
//   timeInterval — handle for the 30-second
//                  clock tick, stored so it can
//                  be cleared on the next search
// ─────────────────────────────────────────────
let state = {
  unit: 'C',
  currentData: null,
  timezone: 'auto',
  timeInterval: null,
};

// ─────────────────────────────────────────────
// DOM REFERENCES
// Grabbed once at startup rather than queried
// on every render call. The `$` shorthand keeps
// the code concise without hiding what it does.
// ─────────────────────────────────────────────
const $ = id => document.getElementById(id);
const searchInput = $('searchInput');
const searchBtn   = $('searchBtn');
const suggestions = $('suggestions');
const unitToggle  = $('unitToggle');
const weatherCard = $('weatherCard');
const idleState   = $('idleState');
const errorState  = $('errorState');
const errorMsg    = $('errorMsg');

// ─────────────────────────────────────────────
// WMO WEATHER CODE DECODER
// Open-Meteo returns a WMO weather interpretation
// code (0–99). This maps those codes to the three
// things the UI needs: which CSS/canvas theme to
// apply, what label to show, and which SVG icon
// to render. Day/night affects clear-sky only —
// all other conditions look the same at night.
// Reference: https://open-meteo.com/en/docs#weathervariables
// ─────────────────────────────────────────────
function decodeWeather(code, isDay) {
  const C = code;
  if (C === 0 || C === 1)  return { theme: isDay ? 'clear_day' : 'clear_night', label: isDay ? 'CLEAR SKY' : 'CLEAR NIGHT',         icon: isDay ? 'sun' : 'moon' };
  if (C === 2)              return { theme: 'partly_cloudy',                     label: 'PARTLY CLOUDY',                              icon: 'partly'               };
  if (C === 3)              return { theme: 'overcast',                           label: 'OVERCAST',                                   icon: 'cloud'                };
  if (C === 45 || C === 48) return { theme: 'fog',                                label: 'FOG',                                        icon: 'fog'                  };
  if (C >= 51 && C <= 57)   return { theme: 'rain',                               label: 'DRIZZLE',                                    icon: 'rain'                 };
  if (C >= 61 && C <= 67)   return { theme: 'rain',                               label: C >= 65 ? 'HEAVY RAIN' : 'RAIN',              icon: 'rain'                 };
  if (C >= 71 && C <= 77)   return { theme: 'snow',                               label: C >= 75 ? 'HEAVY SNOW' : 'SNOW',              icon: 'snow'                 };
  if (C >= 80 && C <= 82)   return { theme: 'rain',                               label: C === 82 ? 'VIOLENT SHOWERS' : 'RAIN SHOWERS',icon: 'rain'                };
  if (C === 85 || C === 86) return { theme: 'snow',                               label: 'SNOW SHOWERS',                               icon: 'snow'                 };
  if (C >= 95)              return { theme: 'thunderstorm',                       label: C >= 96 ? 'THUNDERSTORM + HAIL' : 'THUNDERSTORM', icon: 'storm'           };
  return { theme: 'overcast', label: 'CLOUDY', icon: 'cloud' }; // safe fallback
}

// ─────────────────────────────────────────────
// SVG ICON BUILDERS
// Each function returns an SVG string that gets
// injected into #weatherIcon via innerHTML.
// Icons are built as functions (not static strings)
// so the ray positions for sun/partly can be
// computed mathematically rather than hard-coded,
// making them easy to adjust.
// CSS classes on each element are what the
// stylesheet targets for colour and animation —
// the JS doesn't set any styles directly.
// ─────────────────────────────────────────────
const ICONS = {

  // Rotating circle with 8 evenly-spaced line rays.
  // Ray endpoints are computed from angles so they
  // always sit exactly on the circle boundary.
  sun: () => `
    <svg class="icon-sun" viewBox="0 0 100 100">
      <circle class="sun-body" cx="50" cy="50" r="18"/>
      ${[0,45,90,135,180,225,270,315].map(a => {
        const r = (a * Math.PI) / 180;
        const x1 = 50 + Math.cos(r) * 26, y1 = 50 + Math.sin(r) * 26;
        const x2 = 50 + Math.cos(r) * 38, y2 = 50 + Math.sin(r) * 38;
        return `<line class="sun-ray" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
      }).join('')}
    </svg>`,

  // Two arcs overlapping to form a crescent.
  // The larger arc (r=30) is the lit face; the
  // smaller arc (r=22) cuts out the shadow side.
  moon: () => `
    <svg class="icon-moon" viewBox="0 0 100 100">
      <path class="moon-body" d="M 58 18 A 30 30 0 1 0 58 82 A 22 22 0 1 1 58 18 Z"/>
    </svg>`,

  // Quadratic bezier cloud silhouette — single path,
  // no separate elements needed.
  cloud: () => `
    <svg class="icon-cloud" viewBox="0 0 100 100">
      <path class="cloud-body" d="M22 68 Q14 68 14 56 Q14 44 24 42 Q24 24 44 24 Q60 24 62 38 Q72 36 76 46 Q82 46 82 56 Q82 68 70 68 Z"/>
    </svg>`,

  // Small sun (upper-left) with 6 rays plus a cloud
  // overlapping it in the foreground. 6 rays instead
  // of 8 because the icon is smaller and denser.
  partly: () => `
    <svg class="icon-partly" viewBox="0 0 100 100">
      ${[0,60,120,180,240,300].map(a => {
        const r = (a * Math.PI) / 180;
        const x1 = 32 + Math.cos(r) * 18, y1 = 34 + Math.sin(r) * 18;
        const x2 = 32 + Math.cos(r) * 27, y2 = 34 + Math.sin(r) * 27;
        return `<line class="pc-ray" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
      }).join('')}
      <circle class="pc-sun" cx="32" cy="34" r="13"/>
      <path class="pc-cloud" d="M28 72 Q20 72 20 62 Q20 52 30 50 Q30 38 46 38 Q60 38 62 48 Q70 46 72 54 Q76 54 76 62 Q76 72 66 72 Z"/>
    </svg>`,

  // Cloud with three ellipses below it for drops.
  // The CSS animates each drop with a staggered
  // delay so they fall one after the other.
  rain: () => `
    <svg class="icon-rain" viewBox="0 0 100 100">
      <path class="rain-cloud" d="M18 56 Q10 56 10 46 Q10 36 20 34 Q20 18 38 18 Q54 18 56 30 Q64 28 68 38 Q74 38 74 46 Q74 56 62 56 Z"/>
      <ellipse class="drop" cx="30" cy="68" rx="4" ry="6"/>
      <ellipse class="drop" cx="46" cy="72" rx="4" ry="6"/>
      <ellipse class="drop" cx="62" cy="68" rx="4" ry="6"/>
    </svg>`,

  // Same cloud shape as rain; Unicode ✦ characters
  // substitute for snowflakes. Using text elements
  // avoids having to draw complex star geometry,
  // and the CSS spins/fades them like the drops.
  snow: () => `
    <svg class="icon-snow" viewBox="0 0 100 100">
      <path class="snow-cloud" d="M18 56 Q10 56 10 46 Q10 36 20 34 Q20 18 38 18 Q54 18 56 30 Q64 28 68 38 Q74 38 74 46 Q74 56 62 56 Z"/>
      <text class="flake" x="24" y="76" font-size="14" text-anchor="middle" font-family="serif">✦</text>
      <text class="flake" x="46" y="82" font-size="14" text-anchor="middle" font-family="serif">✦</text>
      <text class="flake" x="66" y="76" font-size="14" text-anchor="middle" font-family="serif">✦</text>
    </svg>`,

  // Darker cloud with a lightning bolt polygon below.
  // The bolt is an irregular 7-point shape chosen
  // to look like a classic lightning zigzag.
  // CSS flashes its opacity to simulate the strike.
  storm: () => `
    <svg class="icon-storm" viewBox="0 0 100 100">
      <path class="storm-cloud" d="M14 54 Q6 54 6 44 Q6 34 16 32 Q16 14 36 14 Q54 14 56 28 Q64 26 68 36 Q76 36 76 46 Q76 56 62 56 Z"/>
      <polygon class="bolt" points="46,58 36,78 45,78 40,94 58,68 48,68 54,58"/>
    </svg>`,

  // Four horizontal lines at increasing indentation
  // to suggest layered fog bands. CSS pulses their
  // opacity rather than moving them — movement
  // would clash with the canvas fog animation.
  fog: () => `
    <svg class="icon-fog" viewBox="0 0 100 100">
      <line class="fog-line" x1="12" y1="35" x2="88" y2="35"/>
      <line class="fog-line" x1="20" y1="50" x2="80" y2="50"/>
      <line class="fog-line" x1="12" y1="65" x2="88" y2="65"/>
      <line class="fog-line" x1="24" y1="80" x2="76" y2="80"/>
    </svg>`,
};

// ─────────────────────────────────────────────
// WIND DIRECTION
// Converts a bearing in degrees (0–360) to an
// 8-point compass label. Dividing by 45 gives
// the octant index; rounding handles values near
// boundaries; modulo 8 wraps 360° back to "N".
// ─────────────────────────────────────────────
function windDir(deg) {
  const dirs = ['N','NE','E','SE','S','SW','W','NW'];
  return dirs[Math.round(deg / 45) % 8];
}

// ─────────────────────────────────────────────
// TEMPERATURE FORMATTER
// All internal values are always stored in
// Celsius (as returned by Open-Meteo). Conversion
// to Fahrenheit happens only at display time so
// there's a single source of truth and the unit
// toggle never needs to re-fetch data.
// ─────────────────────────────────────────────
function fmt(celsius) {
  if (state.unit === 'F') return `${Math.round(celsius * 9/5 + 32)}°`;
  return `${Math.round(celsius)}°`;
}

// ─────────────────────────────────────────────
// THEME APPLICATOR
// Sets data-theme on <body> (which triggers all
// the CSS variable overrides in style.css) and
// simultaneously boots the matching canvas
// animation so both transitions happen together.
// ─────────────────────────────────────────────
function applyTheme(theme) {
  document.body.setAttribute('data-theme', theme);
  weatherCanvas.start(theme);
}

// ─────────────────────────────────────────────
// RENDER WEATHER
// Master function that fills every element of
// the weather card from a single API response.
// Called after a successful fetchWeather(); also
// called indirectly when the unit toggle fires
// (which calls fmt() on the cached currentData).
// ─────────────────────────────────────────────
function renderWeather(data, locationName, country) {
  state.currentData = data;  // cache for the unit toggle
  const c     = data.current;
  const daily = data.daily;

  const { theme, label, icon } = decodeWeather(c.weather_code, c.is_day === 1);

  applyTheme(theme);

  // Location names uppercased to match the Silkscreen pixel-font aesthetic
  $('cityName').textContent    = locationName.toUpperCase();
  $('countryName').textContent = country.toUpperCase();

  // fmt() handles the C→F conversion based on current state.unit
  $('mainTemp').textContent      = fmt(c.temperature_2m);
  $('conditionText').textContent = label;

  // Detail tiles — all values straight from the API's `current` object
  $('feelsLike').textContent = fmt(c.apparent_temperature);
  $('humidity').textContent  = `${c.relative_humidity_2m}%`;
  $('wind').textContent      = `${Math.round(c.wind_speed_10m)} KM/H`;
  $('precip').textContent    = `${c.precipitation} MM`;
  $('cloud').textContent     = `${c.cloud_cover}%`;
  $('windDir').textContent   = windDir(c.wind_direction_10m);

  // Inject the SVG icon string. Falls back to the cloud icon if the
  // key somehow isn't in ICONS (e.g. a new WMO code added in future).
  $('weatherIcon').innerHTML = (ICONS[icon] || ICONS.cloud)();

  renderForecast(daily);

  // Store the timezone string returned by the API so updateTime() can
  // format the clock in the searched location's local time, not the user's.
  state.timezone = data.timezone;
  updateTime();

  // Clear any previous interval before starting a new one, otherwise
  // multiple intervals would stack up across successive searches.
  if (state.timeInterval) clearInterval(state.timeInterval);
  state.timeInterval = setInterval(updateTime, 30000); // tick every 30 s

  // Swap visible panels: hide idle/error, reveal the weather card
  idleState.classList.add('hidden');
  errorState.classList.add('hidden');
  weatherCard.classList.remove('hidden');
  weatherCard.classList.remove('loading'); // removes the pulse animation
}

// ─────────────────────────────────────────────
// RENDER 7-DAY FORECAST
// Builds the scrollable forecast strip from the
// `daily` arrays in the API response. Each day
// gets its own forecast-day div with a day label,
// emoji icon, high, and low.
// The date string from the API ("2024-01-15") has
// T12:00:00 appended so the Date constructor
// interprets it in local time rather than UTC —
// without this, dates near midnight can shift by
// a day depending on the user's timezone offset.
// ─────────────────────────────────────────────
function renderForecast(daily) {
  const row  = $('forecastRow');
  row.innerHTML = '';  // clear any previous forecast

  const days = ['SUN','MON','TUE','WED','THU','FRI','SAT'];

  // Emoji icons for the forecast strip — simpler than full SVG at small size
  const emojiMap = { sun:'☀', moon:'🌙', cloud:'☁', partly:'⛅', rain:'🌧', snow:'❄', storm:'⛈', fog:'🌫' };

  for (let i = 0; i < Math.min(7, daily.time.length); i++) {
    const date = new Date(daily.time[i] + 'T12:00:00');
    const day  = i === 0 ? 'TODAY' : days[date.getDay()];

    // Decode the daily weather code assuming daytime (isDay=1) so the
    // icon always shows a sun rather than a moon for clear forecast days
    const { icon } = decodeWeather(daily.weather_code[i], 1);

    const el = document.createElement('div');
    el.className = 'forecast-day';
    el.innerHTML = `
      <span class="f-day">${day}</span>
      <span class="f-icon">${emojiMap[icon] || '☁'}</span>
      <span class="f-max">${fmt(daily.temperature_2m_max[i])}</span>
      <span class="f-min">${fmt(daily.temperature_2m_min[i])}</span>
    `;
    row.appendChild(el);
  }
}

// ─────────────────────────────────────────────
// LOCAL TIME DISPLAY
// Uses the Intl API with the searched location's
// IANA timezone so the displayed time matches
// where the weather is, not where the user is.
// Wrapped in try/catch because an invalid or
// unsupported timezone string would throw —
// the catch just clears the element silently.
// ─────────────────────────────────────────────
function updateTime() {
  try {
    const now  = new Date();
    const opts = { timeZone: state.timezone, hour: '2-digit', minute: '2-digit', hour12: false };
    // formatToParts gives named tokens so we can extract hour and minute
    // without relying on locale-specific separator characters
    const parts = new Intl.DateTimeFormat('en-US', opts).formatToParts(now);
    const get   = t => parts.find(p => p.type === t)?.value ?? '';
    $('localTime').textContent = `${get('hour')}:${get('minute')}`;
  } catch {
    $('localTime').textContent = '';
  }
}

// ─────────────────────────────────────────────
// FETCH WEATHER
// Calls the Open-Meteo forecast endpoint with
// the lat/lon resolved by geocoding. Temperature
// is always requested in Celsius; fmt() converts
// to Fahrenheit at display time if needed.
// The `loading` class is added before the fetch
// so the temperature pulses while waiting,
// giving immediate visual feedback.
// ─────────────────────────────────────────────
async function fetchWeather(lat, lon, name, country) {
  // Show a loading state immediately — don't wait for the response
  weatherCard.classList.add('loading');
  idleState.classList.add('hidden');
  errorState.classList.add('hidden');
  weatherCard.classList.remove('hidden');
  $('mainTemp').textContent = '--°';

  const url = `https://api.open-meteo.com/v1/forecast?`
    + `latitude=${lat}&longitude=${lon}`
    // `current` fields — snapshot of conditions right now
    + `&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m`
    // `daily` fields — one value per day for the 7-day strip
    + `&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_sum`
    + `&wind_speed_unit=kmh`
    + `&temperature_unit=celsius`  // always Celsius; conversion done in fmt()
    + `&timezone=auto`             // Open-Meteo infers timezone from coordinates
    + `&forecast_days=7`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Weather API ${res.status}`);
  const data = await res.json();
  renderWeather(data, name, country);
}

// ─────────────────────────────────────────────
// GEOCODING / AUTOCOMPLETE SUGGESTIONS
// Fires after a 280 ms debounce on every
// keystroke. The debounce prevents a request on
// every character — 280 ms is long enough to
// feel snappy but avoids hammering the API while
// the user is still typing.
// Results are rendered as <li> elements with a
// main name and a subtitle (region, country).
// mousedown is used instead of click so the
// handler fires before the input's blur event,
// which would otherwise close the list before
// the selection registers.
// ─────────────────────────────────────────────
let suggestTimeout = null;

async function fetchSuggestions(query) {
  if (query.length < 2) { closeSuggestions(); return; } // skip very short queries

  const url  = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=6&language=en&format=json`;
  const res  = await fetch(url);
  const data = await res.json();

  if (!data.results?.length) { closeSuggestions(); return; }

  suggestions.innerHTML = '';
  data.results.forEach(r => {
    const li  = document.createElement('li');
    li.setAttribute('role', 'option');  // for screen reader semantics
    const sub = [r.admin1, r.country].filter(Boolean).join(', ');
    li.innerHTML = `<span class="sug-main">${r.name.toUpperCase()}</span>${sub ? `<span class="sug-sub">${sub.toUpperCase()}</span>` : ''}`;

    li.addEventListener('mousedown', () => {
      searchInput.value = r.name;
      closeSuggestions();
      fetchWeather(r.latitude, r.longitude, r.name, r.country ?? '').catch(showError);
    });
    suggestions.appendChild(li);
  });

  suggestions.classList.add('open');
}

// Hides and empties the dropdown
function closeSuggestions() {
  suggestions.classList.remove('open');
  suggestions.innerHTML = '';
}

// ─────────────────────────────────────────────
// ERROR DISPLAY
// Stops the canvas animation and removes the
// data-theme attribute so the app reverts to the
// light rest-state rather than staying stuck on
// the last weather theme.
// ─────────────────────────────────────────────
function showError(msg = 'LOCATION NOT FOUND') {
  weatherCanvas.stop();
  document.body.removeAttribute('data-theme');  // revert to light rest-state
  weatherCard.classList.add('hidden');
  idleState.classList.add('hidden');
  errorState.classList.remove('hidden');
  // If a non-string is passed (e.g. an Error object from .catch), show a
  // generic message rather than "[object Error]"
  errorMsg.textContent = typeof msg === 'string' ? msg : 'UNABLE TO FETCH WEATHER';
}

// ─────────────────────────────────────────────
// SEARCH TRIGGER
// Used by both the search button click and the
// Enter key handler. Geocodes the query to get
// coordinates, then hands off to fetchWeather.
// Using count=1 here (vs count=6 for suggestions)
// because we only need the top result.
// ─────────────────────────────────────────────
async function doSearch() {
  const q = searchInput.value.trim();
  if (!q) return;
  closeSuggestions();

  try {
    const url  = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=en&format=json`;
    const res  = await fetch(url);
    const data = await res.json();

    if (!data.results?.length) { showError('LOCATION NOT FOUND'); return; }
    const r = data.results[0];
    await fetchWeather(r.latitude, r.longitude, r.name, r.country ?? '');
  } catch {
    showError('NETWORK ERROR');
  }
}

// ─────────────────────────────────────────────
// EVENT LISTENERS
// ─────────────────────────────────────────────

// Search button click → run the search
searchBtn.addEventListener('click', doSearch);

// Keyboard handling inside the search input:
//   Enter  → submit
//   Escape → close suggestions
//   ↓      → move focus into the suggestions list
searchInput.addEventListener('keydown', e => {
  if (e.key === 'Enter')     { doSearch(); return; }
  if (e.key === 'Escape')    { closeSuggestions(); return; }
  if (e.key === 'ArrowDown') {
    const items = suggestions.querySelectorAll('li');
    if (items.length) { items[0].focus(); e.preventDefault(); }
  }
});

// Keyboard navigation inside the suggestions list:
//   ↓      → next item
//   ↑      → previous item (or back to input if at the top)
//   Escape → close and return focus to input
suggestions.addEventListener('keydown', e => {
  const items = [...suggestions.querySelectorAll('li')];
  const idx   = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' && idx < items.length - 1) { items[idx + 1].focus(); e.preventDefault(); }
  if (e.key === 'ArrowUp')   { idx > 0 ? items[idx - 1].focus() : searchInput.focus(); e.preventDefault(); }
  if (e.key === 'Escape')    { closeSuggestions(); searchInput.focus(); }
});

// Debounced autocomplete: waits 280 ms after the user stops typing
// before firing a geocoding request, avoiding a request per keystroke
searchInput.addEventListener('input', () => {
  clearTimeout(suggestTimeout);
  suggestTimeout = setTimeout(() => fetchSuggestions(searchInput.value.trim()), 280);
});

// Close suggestions when the user clicks anywhere outside the search bar
document.addEventListener('click', e => {
  if (!e.target.closest('.search-wrap')) closeSuggestions();
});

// Unit toggle: flip C ↔ F, update the button label, then reformat
// all currently visible temperature values from the cached response.
// No new API call needed — all temperatures are stored in Celsius.
unitToggle.addEventListener('click', () => {
  state.unit = state.unit === 'C' ? 'F' : 'C';
  unitToggle.textContent = `°${state.unit}`;

  if (state.currentData) {
    const c = state.currentData.current;
    $('mainTemp').textContent  = fmt(c.temperature_2m);
    $('feelsLike').textContent = fmt(c.apparent_temperature);
    renderForecast(state.currentData.daily); // forecast highs/lows also need reformatting
  }
});

# WTHR_OR_NOT

![WTHR_OR_NOT](WTHR_OR_NOT.png)

A minimal, pixel-art weather app built as a personal project to strengthen my HTML, CSS, and JavaScript skills.

## Features

- **Location search** with live autocomplete suggestions as you type
- **Current conditions** — temperature, feels like, humidity, wind speed & direction, precipitation, cloud cover
- **7-day forecast** strip with daily highs and lows
- **C / F toggle** — switches units instantly without re-fetching data
- **Local time display** — shows the current time at the searched location, not the user's timezone
- **Dynamic themes** — the entire color palette shifts to match the weather (warm amber for clear day, deep indigo for clear night, electric purple for thunderstorms, etc.)
- **Canvas animations** — a full-screen pixel-art background reacts to weather: falling rain drops, drifting snowflakes, twinkling stars, a bobbing pixel sun face, lightning flashes, fog bands, and cloud patches
- **No API key required** — powered entirely by the free [Open-Meteo](https://open-meteo.com/) geocoding and forecast APIs

## Stack

- Vanilla HTML, CSS, and JavaScript — no frameworks, no build tools
- Google Fonts: [Silkscreen](https://fonts.google.com/specimen/Silkscreen) (pixel display aesthetic) + Inter (body text)
- APIs: [Open-Meteo Geocoding](https://geocoding-api.open-meteo.com) + [Open-Meteo Forecast](https://api.open-meteo.com)

## How it works

1. `index.html` — markup and layout structure
2. `style.css` — CSS custom properties for theming; all 8 weather themes are applied by setting `data-theme` on `<body>`, which overrides the variables globally
3. `app.js` — search, geocoding, weather fetching, WMO weather code decoding, SVG icon generation, rendering, and unit conversion
4. `canvas.js` — `WeatherCanvas` class that runs a `requestAnimationFrame` loop drawing weather-specific pixel-art particles behind the UI

## Usage

Just open `index.html` in a browser — no server or install needed.

## Design notes

- All temperatures are stored internally in Celsius (as returned by the API); Fahrenheit conversion happens only at display time
- The canvas uses only axis-aligned rectangles (`fillRect`) to match the Silkscreen dot-matrix aesthetic — no curves or diagonal lines
- Weather icons are built as SVG strings injected into the DOM, with CSS handling all color transitions and animations
- Autocomplete fires after a 280 ms debounce to avoid hammering the geocoding API on every keystroke


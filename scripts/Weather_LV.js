// ---- Settings ----
// Nevada Legislature Office Building, 7230 Amigo St, Las Vegas, NV 89119
const LAT = 36.0590;
const LON = -115.1575;
const CITY_LABEL = "Las Vegas";       // set to null to use the name weather.gov returns
const DAYS_TO_SHOW = 7;
const SHOW_CLOCK = true;             // your signage already shows the time; set true if needed
const REFRESH_MS = 15 * 60 * 1000;
const RETRY_MS = 60 * 1000;

// ---- Icons (inline SVG, so nothing depends on fonts/emoji on the player) ----
const SUN = `<g class="spin"><circle cx="12" cy="12" r="4.5" fill="var(--sun)"/>
<g stroke="var(--sun)" stroke-width="2" stroke-linecap="round">
<line x1="12" y1="1.5" x2="12" y2="4"/><line x1="12" y1="20" x2="12" y2="22.5"/>
<line x1="1.5" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="22.5" y2="12"/>
<line x1="4.6" y1="4.6" x2="6.3" y2="6.3"/><line x1="17.7" y1="17.7" x2="19.4" y2="19.4"/>
<line x1="4.6" y1="19.4" x2="6.3" y2="17.7"/><line x1="17.7" y1="6.3" x2="19.4" y2="4.6"/></g></g>`;
const MOON = `<g class="rock"><path d="M15 3a9 9 0 1 0 6 15A7.5 7.5 0 0 1 15 3z" fill="var(--sun)"/></g>`;
// Cloud is wrapped so the CSS drift doesn't override its position offset
const CLOUD = (y = 0) => `<g class="drift"><path transform="translate(0 ${y})" d="M7 19h10.5a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6-1.2A4.6 4.6 0 0 0 7 19z" fill="var(--cloud)"/></g>`;
const SMALL_SUN = `<g transform="translate(-1 -1.5) scale(0.75)">${SUN}</g>`;
const DROPS = `<g stroke="var(--rain)" stroke-width="2" stroke-linecap="round">
<line class="drop" x1="8" y1="19" x2="7" y2="22"/><line class="drop d2" x1="12" y1="19" x2="11" y2="22"/><line class="drop d3" x1="16" y1="19" x2="15" y2="22"/></g>`;
const FLAKES = `<g fill="#fff"><circle class="flake" cx="8" cy="21" r="1.2"/><circle class="flake d2" cx="12" cy="22" r="1.2"/><circle class="flake d3" cx="16" cy="21" r="1.2"/></g>`;
const BOLT = `<path class="flash" d="M13 15l-3 5h3l-1 4 4-6h-3l1-3z" fill="var(--thund)"/>`;

function iconFor(text, isDay = true) {
	const t = (text || "").toLowerCase();
	let body;
	if (t.includes("thunder")) body = CLOUD(-3) + BOLT;
	else if (t.includes("snow") || t.includes("sleet") || t.includes("flurr")) body = CLOUD(-3) + FLAKES;
	else if (t.includes("rain") || t.includes("shower") || t.includes("drizzle")) body = CLOUD(-3) + DROPS;
	else if (t.includes("partly") || t.includes("mostly sunny") || t.includes("mostly clear"))
		body = (isDay ? SMALL_SUN : `<g transform="translate(-1 -1.5) scale(0.75)">${MOON}</g>`) + CLOUD(1);
	else if (t.includes("cloud") || t.includes("overcast") || t.includes("fog") || t.includes("haze") || t.includes("smoke"))
		body = CLOUD();
	else body = isDay ? SUN : MOON;
	return `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

// ---- Data ----
let meta = null;

async function getJSON(url) {
	const res = await fetch(url, { headers: { Accept: "application/geo+json" } });
	if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${url}`);
	return res.json();
}

async function loadMeta() {
	const pt = await getJSON(`https://api.weather.gov/points/${LAT},${LON}`);
	const p = pt.properties;
	const st = await getJSON(p.observationStations);
	return {
		city: CITY_LABEL || p.relativeLocation.properties.city,
		forecastUrl: p.forecast,
		hourlyUrl: p.forecastHourly,
		// Nearest few stations (weather.gov lists them closest first)
		stationIds: st.features.slice(0, 5).map(f => f.properties.stationIdentifier)
	};
}

const cToF = c => (c == null ? null : Math.round(c * 9 / 5 + 32));
const MAX_OBS_AGE_MS = 3 * 60 * 60 * 1000;   // ignore readings older than 3 hours

// Current conditions: some stations report a blank temperature on their latest
// reading, so check each station's recent readings for the newest real one,
// then fall back to the hourly forecast if no station has anything usable.
async function getCurrent() {
	for (const id of meta.stationIds) {
		try {
			const res = await getJSON(`https://api.weather.gov/stations/${id}/observations?limit=6`);
			const hit = res.features
				.map(f => f.properties)
				.find(o => o.temperature && o.temperature.value != null &&
					Date.now() - new Date(o.timestamp) < MAX_OBS_AGE_MS);
			console.log(hit)
			if (hit) return { tempF: cToF(hit.temperature.value), text: hit.textDescription };
		} catch (e) { console.warn(`Station ${id} failed`, e); }
	}
	const hourly = await getJSON(meta.hourlyUrl);
	const p = hourly.properties.periods[0];
	return { tempF: p.temperature, text: p.shortForecast };
}

function buildDays(periods) {
	// NWS periods alternate day/night. Pair each day with the night after it.
	const days = [];
	let i = 0;
	if (periods.length && !periods[0].isDaytime) {
		days.push({ label: "Tonight", hi: null, lo: periods[0].temperature, text: periods[0].shortForecast, isDay: false });
		i = 1;
	}
	for (; i < periods.length && days.length < DAYS_TO_SHOW; i += 2) {
		const d = periods[i];
		const n = periods[i + 1] && !periods[i + 1].isDaytime ? periods[i + 1] : null;
		days.push({
			label: new Date(d.startTime).toLocaleDateString("en-US", { weekday: "short" }),
			hi: d.temperature,
			lo: n ? n.temperature : null,
			text: d.shortForecast,
			isDay: true
		});
	}
	return days;
}

async function update() {
	try {
		if (!meta) meta = await loadMeta();

		const [cur, fc] = await Promise.all([getCurrent(), getJSON(meta.forecastUrl)]);
		const nowF = cur.tempF;
		const hour = new Date().getHours();
		document.getElementById("city").textContent = meta.city;
		document.getElementById("nowTemp").textContent = nowF != null ? `${nowF}°F` : "--°F";
		document.getElementById("nowIcon").innerHTML =
			iconFor(cur.text, hour >= 6 && hour < 18).replace("<svg", '<svg class="icon-lg"');

		document.getElementById("days").innerHTML = buildDays(fc.properties.periods).map(d => `
<div class="day" title="${d.text}">
  <div class="d-name">${d.label}</div>
  ${iconFor(d.text, d.isDay).replace("<svg", '<svg class="icon-sm"')}
  ${d.hi != null
				? `<div class="d-hi">${d.hi}°F</div><div class="d-lo">${d.lo != null ? d.lo + "°F" : "&nbsp;"}</div>`
				: `<div class="d-hi low">${d.lo}°F</div><div class="d-lo">Low</div>`}
</div>`).join("");

		setTimeout(update, REFRESH_MS);
	} catch (err) {
		console.error(err);
		meta = null;
		const days = document.getElementById("days");
		if (!days.querySelector(".day")) days.innerHTML = `<span class="status">Weather unavailable — retrying…</span>`;
		setTimeout(update, RETRY_MS);
	}
}

// ---- Clock (optional) ----
function tick() {
	document.getElementById("clock").textContent =
		new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
if (SHOW_CLOCK) {
	document.getElementById("clock").classList.remove("hidden");
	tick(); setInterval(tick, 10 * 1000);
}

update();

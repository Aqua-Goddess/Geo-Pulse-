// End-to-end tests of the rendered GeoPulse app (both experiences). Run: npm run e2e
import { expect, test, type Page } from "@playwright/test";

const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/tiles\.openfreemap|Failed to load resource/.test(m.text())) errors.push(m.text()); });
});
test.afterEach(() => expect(errors, "no console or page errors").toEqual([]));

// waits for the style and GeoPulse layers, not m.loaded(), which also waits for every third-party basemap tile
async function mapReady(page: Page) {
  await page.waitForFunction(() => { const m = (window as any).__gpMap; return m && m.isStyleLoaded() && m.getLayer("gp-junctions"); }, null, { timeout: 30_000 });
}
/** Zooms to central Tel Aviv and clicks the junction with the most rendered crashes; returns its key and count. */
async function clickTopJunction(page: Page) {
  return page.evaluate(async () => {
    const m = (window as any).__gpMap; m.jumpTo({ center: [34.7818, 32.0735], zoom: 16 });
    // wait for GeoPulse junctions to render, not "idle" (which also waits for every third-party basemap tile)
    for (let i = 0; i < 100 && !m.queryRenderedFeatures({ layers: ["gp-junctions"] }).length; i++) await new Promise((r) => setTimeout(r, 100));
    const f = m.queryRenderedFeatures({ layers: ["gp-junctions"] }).sort((a: any, b: any) => b.properties.count - a.properties.count)[0];
    const p = m.project(f.geometry.coordinates); m.fire("click", { point: p, lngLat: m.unproject(p), originalEvent: {} });
    return { key: String(f.properties.key), count: f.properties.count as number };
  });
}
const summary = (page: Page) => page.locator(".summary").first();

test("launcher offers both experiences with the verified total", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("4,947 police-reported injury crashes")).toBeVisible();
  await expect(page.getByRole("link", { name: /GeoPulse Intelligence/ })).toHaveAttribute("href", "#/intel/map");
  await expect(page.getByRole("link", { name: /GeoPulse Navigate/ })).toHaveAttribute("href", "#/navigate/map");
});

test("Safety Map counts reconcile with the data audit and respond to filters", async ({ page }) => {
  await page.goto("/#/intel/map"); await mapReady(page);
  await expect(summary(page)).toContainText("4,947 match");
  await expect(summary(page)).toContainText("1,654 exact");
  await expect(summary(page)).toContainText("2,516 at junctions");
  await expect(summary(page)).toContainText("777 approximate");
  await page.getByRole("checkbox").nth(2).uncheck(); // Light
  await expect(summary(page)).toContainText("1,042 match");
  for (const y of ["2020", "2021", "2022", "2023"]) await page.getByRole("button", { name: y, exact: true }).click();
  await expect(summary(page)).toContainText("198 match"); // 2024 fatal + severe = 13 + 185
  await page.getByRole("button", { name: "Pedestrian hit" }).click();
  const n = await summary(page).textContent();
  expect(Number(n!.match(/([\d,]+) match/)![1].replace(",", ""))).toBeLessThan(198);
});

test("selecting a junction opens Location Investigation with matching counts", async ({ page }) => {
  await page.goto("/#/intel/map"); await mapReady(page);
  const j = await clickTopJunction(page);
  const drawer = page.getByRole("region", { name: "Location investigation" });
  await expect(drawer).toContainText(`Junction ${j.key}`);
  await expect(drawer).toContainText(`${j.count} recorded crash`);
  await expect(drawer.locator("table.dt tbody tr")).toHaveCount(5 + j.count); // 5 condition rows + one row per record
  await expect(drawer).toContainText("CBS junction point");
});

test("investigation is saved locally, survives reload, and logs status changes; export works", async ({ page }) => {
  await page.goto("/#/intel/map"); await mapReady(page);
  const j = await clickTopJunction(page);
  await page.getByRole("button", { name: "Save investigation" }).click();
  await page.getByRole("button", { name: "Pedestrian concern" }).click();
  await page.getByPlaceholder("Your observation").fill("Pedestrian crossing sightlines to check on site.");
  await page.getByRole("button", { name: "Save on this device" }).click();
  await expect(page.getByRole("button", { name: /Saved · New/ })).toBeVisible();
  await page.goto("/#/intel/investigations"); await page.reload();
  await expect(page.getByRole("link", { name: new RegExp(`Junction ${j.key}`) })).toBeVisible();
  await page.getByLabel("Status").selectOption("For site visit");
  await expect(page.getByText("Status changed to “For site visit”")).toBeVisible();
  const dl = page.waitForEvent("download"); await page.getByRole("button", { name: "Export JSON" }).click();
  expect((await dl).suggestedFilename()).toBe("geopulse-investigations.json");
});

test("comparison holds up to four locations with consistent filters", async ({ page }) => {
  await page.goto("/#/intel/analysis/compare");
  const adds = page.getByRole("button", { name: /^\+ Junction/ });
  for (let i = 0; i < 4; i++) await adds.first().click();
  await expect(page.getByRole("tab", { name: "Compare locations (4/4)" })).toBeVisible();
  await expect(page.locator(".cmp thead th")).toHaveCount(5);
  await expect(page.getByText("Raw recorded counts, not adjusted for traffic")).toBeVisible();
});

test("pattern charts cross-filter and hand off to the map", async ({ page }) => {
  await page.goto("/#/intel/analysis");
  await expect(page.getByText("4,947 crashes")).toBeVisible();
  await page.getByRole("button", { name: /^2022: / }).click();
  await expect(page.getByText(/^1,103 crashes$/)).toBeVisible(); // Tel Aviv 2022 total (audit)
  await page.getByRole("button", { name: /View these .* mapped records/ }).click();
  await expect(page).toHaveURL(/#\/intel\/map/);
  await mapReady(page);
  await expect(summary(page)).toContainText("1,103 match");
});

test("overview figures are calculated from the dataset", async ({ page }) => {
  await page.goto("/#/intel/overview");
  for (const t of ["4,947", "1,042", "25.6%", "84.3%"]) await expect(page.locator(".kpi .v", { hasText: t })).toBeVisible();
  for (const v of ["181", "220", "251", "192", "198"]) await expect(page.locator(".cols").first().getByText(v, { exact: true })).toBeVisible();
});

test("citizen report flows from Navigate into the municipal review queue and back", async ({ page }) => {
  test.skip(!!process.env.VITE_SUPABASE_URL, "offline flow only; with a backend, tests/connected.spec.ts covers reporting");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/navigate/report"); await mapReady(page);
  await page.getByLabel("I am not driving or riding right now").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Use the point under the cross" }).click();
  await page.getByRole("button", { name: "Pothole", exact: true }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByPlaceholder("Deep pothole").fill("Deep pothole near the crossing");
  await page.getByRole("button", { name: "Review" }).click();
  await expect(page.getByText("None collected")).toBeVisible();
  await page.getByRole("button", { name: "Submit report" }).click();
  await expect(page.getByText("Report sent for review")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/intel/community");
  await expect(page.getByRole("tab", { name: "Pending review (1)" })).toBeVisible();
  await expect(page.getByText("Deep pothole near the crossing")).toBeVisible();
  await page.getByPlaceholder("e.g. Inspected").fill("Inspected; referred to maintenance");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("tab", { name: "Verified (1)" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/navigate/saved");
  await expect(page.locator(".pill.verified")).toHaveText("Verified");
});

test("journey preview uses the routing response and counts crashes near the route; Google Maps handoff", async ({ page }) => {
  // External services are mocked so the test is deterministic; the route below is a straight line along Ibn Gabirol St.
  await page.route("**/nominatim.openstreetmap.org/**", (r) => {
    const q = new URL(r.request().url()).searchParams.get("q") ?? "";
    const p = q.includes("Rabin") ? { display_name: "Rabin Square, Tel Aviv", lat: "32.0809", lon: "34.7806" } : { display_name: "Habima Square, Tel Aviv", lat: "32.0725", lon: "34.7795" };
    r.fulfill({ json: [p] });
  });
  // with a backend the app asks the server-side "route" function instead; same straight line either way
  await page.route("**/functions/v1/route", (r) => r.fulfill({ json: { line: [[34.7795, 32.0725], [34.7806, 32.0809]], metres: 1050, seconds: 240, steps: [], provider: "test" } }));
  await page.route("**/routing.openstreetmap.de/**", (r) => r.fulfill({ json: { code: "Ok", routes: [{ distance: 1050, duration: 240, geometry: { type: "LineString", coordinates: [[34.7795, 32.0725], [34.7806, 32.0809]] } }] } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/navigate/journey"); await mapReady(page);
  await expect(page.getByText(/^Saved places \(\d+\)$/)).toBeVisible(); // saved places live under the journey planner
  await expect(page.getByRole("link", { name: "My reports", exact: true })).toHaveAttribute("href", "#/navigate/saved");
  await page.getByLabel("From: search a place").fill("Habima"); await page.getByRole("button", { name: "Search", exact: true }).first().click();
  await page.getByRole("option", { name: /Habima/ }).click();
  await page.getByLabel("To: search a destination").fill("Rabin"); await page.getByRole("button", { name: "Search", exact: true }).nth(1).click();
  await page.getByRole("option", { name: /Rabin/ }).click();
  await page.getByRole("button", { name: "Plan route" }).click();
  await expect(page.getByText(/crashes near route/)).toBeVisible(); // slim summary strip first, map stays visible
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByText(/injury crashes recorded within 50 m of the route/)).toBeVisible();
  const shown = Number(await page.locator(".big-stat .v").textContent());
  const expected = await page.evaluate(async () => {
    const { crashesNearRoute, decode } = await import("/src/data/aggregate.ts");
    const raw = await (await fetch("/data/v1/records.json")).json();
    return crashesNearRoute(decode(raw), [[34.7795, 32.0725], [34.7806, 32.0809]], 50).length;
  });
  expect(shown).toBe(expected);
  expect(shown).toBeGreaterThan(0);
  await expect(page.getByText(/^1\.1 km · 4 min/)).toBeVisible();
  const href = await page.getByRole("link", { name: "Open in Google Maps instead" }).getAttribute("href");
  expect(href).toContain("https://www.google.com/maps/dir/?api=1");
  expect(href).toContain("destination=32.0809%2C34.7806");
  // travel mode: walking is the default; switching re-requests the real routing profile and updates the Google handoff
  expect(href).toContain("travelmode=walking");
  await expect(page.getByRole("button", { name: "Walking" })).toHaveAttribute("aria-pressed", "true");
  for (const [name, profile, tm, mode] of [["Cycling", "routed-bike", "bicycling", "bike"], ["Driving", "routed-car", "driving", "car"]]) {
    const req = page.waitForRequest((r) => r.url().includes(`routing.openstreetmap.de/${profile}/`) || (r.url().includes("/functions/v1/route") && r.method() === "POST" && r.postDataJSON()?.mode === mode));
    await page.getByRole("button", { name }).click(); await req;
    await expect(page.getByRole("link", { name: "Open in Google Maps instead" })).toHaveAttribute("href", new RegExp(`travelmode=${tm}`));
    expect(Number(await page.locator(".big-stat .v").textContent())).toBe(expected); // same historical records for every mode
  }
  // a junction opened from the route list offers a way back to the same trip
  await page.locator(".list-row", { hasText: "View →" }).first().click();
  await page.getByRole("button", { name: "← Back to journey" }).click();
  await expect(page).toHaveURL(/#\/navigate\/journey/);
  await page.getByRole("button", { name: "Details" }).click(); // returns to the map-first summary strip
  expect(Number(await page.locator(".big-stat .v").textContent())).toBe(expected);
  await expect(page.getByRole("button", { name: "Driving" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("To: search a destination")).toHaveValue(/Rabin/);
});

test("navigation reaches every Intelligence screen without errors", async ({ page }) => {
  for (const [hash, heading] of [["overview", "Tel Aviv‑Yafo at a glance"], ["analysis", "Analysis"], ["investigations", "Investigations"], ["community", "Community observations"], ["reports", "Reports"], ["data", "Data & methodology"]]) {
    await page.goto(`/#/intel/${hash}`);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
});

test("keyboard: rail links are reachable with visible focus", async ({ page }) => {
  await page.goto("/#/intel/overview");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Tab"); await page.keyboard.press("Tab");
  const focus = await page.evaluate(() => { const el = document.activeElement as HTMLElement; const s = getComputedStyle(el); return { label: el.getAttribute("aria-label"), outline: s.outlineStyle, width: s.outlineWidth }; });
  expect(focus.label).toBe("Overview");
  expect(focus.outline).toBe("solid"); expect(focus.width).toBe("2px");
});

test("controls have accessible names and touch targets are large enough on Navigate", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/navigate/map"); await mapReady(page);
  const unnamed = await page.evaluate(() => [...document.querySelectorAll("button, a[href], input, select, textarea")].filter((el) => {
    const e = el as HTMLElement; const name = e.getAttribute("aria-label") || e.textContent?.trim() || (e as HTMLInputElement).labels?.[0]?.textContent || e.getAttribute("placeholder") || e.getAttribute("title");
    return !name && e.offsetParent !== null;
  }).map((e) => e.outerHTML.slice(0, 80)));
  expect(unnamed).toEqual([]);
  const small = await page.evaluate(() => [...document.querySelectorAll(".sheet button, .tabbar a, .fab, .nav-search button")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 44 || r.width < 44); }).map((e) => (e.textContent || e.getAttribute("aria-label") || "").trim()));
  expect(small).toEqual([]);
});

test("text colour tokens meet WCAG AA contrast on their surfaces", async ({ page }) => {
  await page.goto("/");
  const r = await page.evaluate(() => {
    const css = getComputedStyle(document.documentElement); const v = (n: string) => css.getPropertyValue(n).trim();
    const lum = (hex: string) => { const c = hex.replace("#", "").match(/../g)!.map((x) => parseInt(x, 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const out: Record<string, number> = {};
    for (const t of ["--text-1", "--text-2", "--text-3"]) for (const s of ["--bg", "--surface-1", "--surface-2"]) out[`${t} on ${s}`] = +ratio(v(t), v(s)).toFixed(2);
    out["--ochre on --bg (large/UI)"] = +ratio(v("--ochre"), v("--bg")).toFixed(2);
    return out;
  });
  for (const [k, x] of Object.entries(r)) expect(x, k).toBeGreaterThanOrEqual(k.includes("large") ? 3 : 4.5);
});

test("layouts do not overflow horizontally at 390, 1440 and 1920 px", async ({ page }) => {
  for (const [w, h, url] of [[390, 844, "/#/navigate/map"], [1440, 900, "/#/intel/map"], [1440, 900, "/#/intel/overview"], [1920, 1080, "/#/intel/analysis"], [1920, 1080, "/#/intel/map"]] as const) {
    await page.setViewportSize({ width: w, height: h }); await page.goto(url); await page.waitForTimeout(800);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over, `${url} at ${w}px`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/screens/${url.replace(/[#/]+/g, "-")}-${w}.png` });
  }
});

test("reduced motion disables transitions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/intel/overview");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const t = await page.evaluate(() => getComputedStyle(document.querySelector(".btn")!).transitionDuration);
  expect(t).toBe("0s");
});

test("Export to Google My Maps: files reconcile, stay under 2,000 rows, keep approximate locations out", async ({ page, request }) => {
  await page.goto("/#/intel/reports");
  await page.getByRole("button", { name: "Export to Google My Maps" }).click();
  await expect(page.getByRole("heading", { name: "Export to Google My Maps" })).toBeVisible();
  const m = await (await request.get("/exports/mymaps/manifest.json")).json();
  expect(m.exact + m.approximate).toBe(4947); expect(m.exact).toBe(4170);
  let total = 0;
  for (const f of m.files) {
    const csv = (await (await request.get(`/exports/mymaps/${f.base}.csv`)).text()).trim().split("\n");
    const kml = await (await request.get(`/exports/mymaps/${f.base}.kml`)).text();
    expect(csv.length - 1).toBe(f.rows); expect(f.rows).toBeLessThan(2000);
    expect((kml.match(/<Placemark>/g) ?? []).length).toBe(f.rows);
    expect(kml.length).toBeLessThan(5 * 1024 * 1024);
    expect(csv[0]).toContain("Latitude,Longitude,Year,Month,Severity");
    expect(csv.slice(1).every((l) => /,(Exact point|Junction point)/.test(l))).toBe(true);
    total += f.rows;
    await expect(page.locator(`a[href$="${f.base}.kml"]`)).toHaveAttribute("download", "");
  }
  expect(total).toBe(4170);
  const approx = (await (await request.get("/exports/mymaps/geopulse-tel-aviv-approximate-locations-not-mapped.csv")).text()).trim().split("\n");
  expect(approx.length - 1).toBe(777); expect(approx[0]).not.toContain("Latitude");
  const dl = page.waitForEvent("download");
  await page.locator('a[href$="fatal-severe-1-of-1.kml"]').click();
  expect((await dl).suggestedFilename()).toBe("geopulse-tel-aviv-fatal-severe-1-of-1.kml");
});

test("Google Maps view is optional and the GeoPulse map is preserved", async ({ page }) => {
  await page.goto("/#/navigate/map"); await mapReady(page);
  await page.getByRole("button", { name: "Switch to Google Maps view" }).click();
  await expect(page.locator('.nav-map[aria-label="Map of recorded injury crashes"]')).toBeHidden();
  if (await page.getByText("Google Maps view needs a key").isVisible()) {
    test.info().annotations.push({ type: "note", description: "No VITE_GOOGLE_MAPS_KEY in .env.local: tested the no-key state only" });
  } else {
    // genuine Google Maps: uses the real Demo Key (counts against its 100 loads/day)
    await page.waitForFunction(() => (window as any).__gpGoogle, null, { timeout: 30_000 });
    await page.evaluate(() => { const m = (window as any).__gpGoogle; m.setCenter({ lat: 32.0735, lng: 34.7818 }); m.setZoom(16); });
    const dot = page.locator(".gm-dot.ring").first(); await expect(dot).toBeVisible({ timeout: 15_000 });
    const n = Number(await dot.textContent()); await dot.click();
    await expect(page.locator(".sheet")).toContainText(String(n));
  }
  await page.getByRole("button", { name: "Switch to the GeoPulse map" }).click();
  await expect(page.locator('.nav-map[aria-label="Map of recorded injury crashes"]')).toBeVisible();
});

test("journey: select points on the map, drag, add waypoints, nudge by keyboard, undo; recalculates each time", async ({ page }) => {
  const calls: any[] = [];
  const line = (from: number[], to: number[], via: number[][] = []) => [from, ...via, to];
  await page.route("**/functions/v1/route", async (r) => { const b = r.request().postDataJSON(); calls.push(b); await r.fulfill({ json: { line: line(b.from, b.to, b.via ?? []), metres: 1000 + 100 * (b.via?.length ?? 0), seconds: 300, steps: [], provider: "test" } }); });
  await page.route("**/routing.openstreetmap.de/**", (r) => { const pts = new URL(r.request().url()).pathname.split("/").pop()!.split(";").map((p) => p.split(",").map(Number)); calls.push({ mode: r.request().url().includes("bike") ? "bike" : r.request().url().includes("car") ? "car" : "foot", from: pts[0], to: pts.at(-1), via: pts.slice(1, -1) });
    return r.fulfill({ json: { code: "Ok", routes: [{ distance: 1000 + 100 * (pts.length - 2), duration: 300, geometry: { type: "LineString", coordinates: pts } }] } }); });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/navigate/journey"); await mapReady(page);
  await page.getByRole("button", { name: "Select on map" }).click();
  await expect(page.getByText("Tap the map to set your start")).toBeVisible();
  const tap = (lon: number, lat: number) => page.evaluate(([x, y]) => { const m = (window as any).__gpMap; m.jumpTo({ center: [34.78, 32.077], zoom: 15 }); const p = m.project([x, y]); m.fire("click", { point: p, lngLat: { lng: x, lat: y }, originalEvent: new MouseEvent("click") }); }, [lon, lat]);
  await tap(34.7795, 32.0725);
  await expect(page.getByText("Now tap your destination")).toBeVisible();
  await tap(34.7806, 32.0809);
  await expect(page.locator(".gp-pt")).toHaveCount(2);
  await expect(page.getByText(/^1\.0 km · 5 min/)).toBeVisible();
  await page.waitForFunction(() => !(window as any).__gpMap.isMoving()); // let the route fit finish before grabbing a pin
  const n0 = calls.length;
  // drag B: one request on drop, none while dragging
  const b = page.locator(".gp-pt.b"); const bb = (await b.boundingBox())!;
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(bb.x + bb.width / 2 + i * 8, bb.y + bb.height / 2);
  expect(calls.length).toBe(n0);
  await page.mouse.up();
  await expect.poll(() => calls.length).toBe(n0 + 1);
  expect(calls.at(-1).to[0]).toBeGreaterThan(34.7806);
  // customise: waypoint without a pointer, then nudge it with buttons, then undo
  await page.getByRole("button", { name: "Details" }).click();
  await page.getByRole("button", { name: "Customise route" }).click();
  await page.getByRole("button", { name: "Add waypoint mid-route" }).click();
  await expect.poll(() => calls.at(-1).via?.length ?? 0).toBe(1);
  await expect(page.locator(".gp-pt.via")).toHaveCount(1);
  await page.getByLabel("Waypoint 1").check();
  const before = calls.at(-1).via[0][1];
  await page.getByRole("button", { name: "Move north" }).click();
  await expect.poll(() => calls.at(-1).via?.[0]?.[1] ?? 0).toBeGreaterThan(before);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => calls.at(-1).via?.[0]?.[1]).toBe(before);
  // travel modes keep the same points
  await page.getByRole("button", { name: "Cycling" }).first().click();
  await expect.poll(() => calls.at(-1).mode).toBe("bike");
  await expect(page.getByText(/injury crashes recorded within 50 m of the route/)).toBeVisible();
  await page.getByRole("button", { name: "Done: use this route" }).click();
  await expect(page.locator(".gp-pt")).toHaveCount(0);
});

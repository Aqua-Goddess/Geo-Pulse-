// Records docs/demo/geopulse-connected-demo.webm: the 10-step demonstration journey, phone (left) and staff desk (right)
// on one stage with captions. A second demonstration citizen confirms the hazard from a separate, unrecorded session.
// Uses the real backend in TEST mode. Run: npx playwright test --config demo/playwright.demo.config.ts
// Needs .env.local with the Supabase URL/key and E2E_REVIEWER_EMAIL/PASSWORD, and the dev server on :5180.
import { expect, test, type Frame } from "@playwright/test";
import { copyFileSync, mkdirSync } from "node:fs";

const APP = "http://localhost:5180";
const pause = (ms = 1600) => new Promise((r) => setTimeout(r, ms));
const TEST_LAYERS = JSON.stringify({ sev: { 1: true, 2: true, 3: true }, density: true, incidents: true, test: true });

test("record the 10-step demonstration journey", async ({ browser }) => {
  test.setTimeout(420_000);
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, recordVideo: { dir: "test-results/demo-video", size: { width: 1600, height: 900 } } });
  // test mode and the GeoPulse basemap before any page loads, so no demo report can be sent as genuine
  await ctx.addInitScript((l) => { localStorage.setItem("geopulse:v1:navigate-layers", l); localStorage.setItem("geopulse:v1:navigate-basemap", JSON.stringify("geopulse")); }, TEST_LAYERS);
  const stage = await ctx.newPage();
  const STAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#0b0d0c;font:16px Avenir,'Avenir Next',Montserrat,system-ui,sans-serif;color:#eee;overflow:hidden">
    <div id="cap" style="position:absolute;left:0;right:0;top:0;height:56px;display:flex;align-items:center;gap:16px;padding:0 24px;background:#16130d;border-bottom:1px solid #3a3020">
      <b style="color:#d6a04c;font-weight:800">GeoPulse · demonstration</b><span id="txt"></span></div>
    <div style="position:absolute;top:64px;left:24px;font-size:13px;color:#999">Cyclist's phone · Navigate and Civic</div>
    <iframe id="phone" src="${APP}/#/navigate/journey" style="position:absolute;top:88px;left:24px;width:390px;height:800px;border:1px solid #333;border-radius:18px"></iframe>
    <div style="position:absolute;top:64px;left:440px;font-size:13px;color:#999">Demonstration reviewer · Intelligence (simulated institution)</div>
    <iframe id="desk" src="${APP}/#/intel/community" style="position:absolute;top:88px;left:440px;width:1136px;height:800px;border:1px solid #333;border-radius:8px"></iframe>
    </body></html>`;
  // the stage is served from the app's own origin: embedded pages from another origin get no storage
  await stage.route(`${APP}/__demo-stage`, (r) => r.fulfill({ contentType: "text/html; charset=utf-8", body: STAGE }));
  await stage.goto(`${APP}/__demo-stage`);
  const say = async (t: string, ms = 2600) => { await stage.evaluate((x) => (document.getElementById("txt")!.textContent = x), t); await pause(ms); };
  const frame = async (id: string): Promise<Frame> => (await (await stage.$(`#${id}`))!.contentFrame())!;
  const p = stage.frameLocator("#phone"), d = stage.frameLocator("#desk");
  const pf = await frame("phone");
  await pf.waitForFunction(() => (window as any).__gpMap?.isStyleLoaded(), null, { timeout: 30_000 });
  const scroll = (top: number) => p.locator(".sheet").evaluate((el, t) => el.querySelector(".sheet-body")?.parentElement?.scrollTo({ top: t, behavior: "smooth" }) ?? el.scrollTo({ top: t, behavior: "smooth" }), top);

  await say("Mapping safety. Enabling accountability. A demonstration on the live backend in TEST mode: nothing here is a real road issue.", 3800);

  // 1. Journey
  await say("1 · A cyclist plans a ride. The route comes from openrouteservice through a server function, so the key stays private.");
  await p.getByLabel("From: search a place").fill("Habima Square"); await p.getByRole("button", { name: "Search", exact: true }).first().click();
  await p.getByRole("option").first().click(); await pause(600);
  await p.getByLabel("To: search a destination").fill("Rabin Square"); await p.getByRole("button", { name: "Search", exact: true }).nth(1).click();
  await p.getByRole("option").first().click(); await pause(600);
  await p.getByRole("button", { name: "Cycling" }).click(); await pause(500);
  await p.getByRole("button", { name: "Plan route" }).click();
  await expect(p.getByText(/injury crashes recorded within 50 m of the route/)).toBeVisible({ timeout: 30_000 });

  // 2. Historical crash concentrations
  await say("2 · Police-recorded injury crashes within 50 m of the route, by severity. The past, not a safety rating.", 3600);
  await p.getByText("Junctions near the route with the most recorded crashes").scrollIntoViewIfNeeded(); await pause(2400);
  await p.locator(".list-row", { hasText: "View →" }).first().click(); await pause(2600);
  await say("The busiest junction on the route: its recorded crashes, from CBS 2020–2024.", 2800);
  await p.getByRole("button", { name: "← Back to journey" }).click(); await pause(1200);

  // 3. Report a persistent cycling hazard
  await say("3 · The cyclist reports a persistent cycling infrastructure hazard. No name, email or phone number.");
  await p.getByRole("link", { name: "Report", exact: true }).click(); await pause(900);
  await p.getByText("I am stopped somewhere safe").click(); await pause(500);
  await p.getByRole("button", { name: "Continue" }).click(); await pause(700);
  await p.getByRole("button", { name: "Cycling infrastructure hazard" }).click(); await pause(500);
  await p.getByRole("button", { name: "Continue" }).click(); await pause(700);
  await pf.evaluate(() => (window as any).__gpMap.easeTo({ center: [34.79459, 32.08263], zoom: 17.5, duration: 1400 })); await pause(1800);
  await p.getByRole("button", { name: "Use the point under the cross" }).click(); await pause(700);
  await p.getByLabel("Add a short description (optional)").pressSequentially("Bike lane blocked by a broken bollard, still there today", { delay: 35 }); await pause(500);
  await p.getByRole("button", { name: "Review" }).click(); await pause(1500);
  await expect(p.getByText("Reports you send now are marked TEST")).toBeVisible(); // guard: never send a demo report as genuine
  await p.getByRole("button", { name: "Submit report" }).click();
  await expect(p.getByText("Report received")).toBeVisible({ timeout: 20_000 });
  const ref = (await p.locator("p b").first().textContent())!.trim();
  await say(`Report ${ref} received as Plausible. It stays open in Civic while it waits for review.`, 3000);
  await p.getByRole("link", { name: "Civic", exact: true }).click(); await pause(900);
  await p.locator(`[data-issue^="${ref}"]`).click({ timeout: 30_000 }); await pause(2200);

  // 4. Another demonstration citizen corroborates (separate session, not recorded)
  await say("4 · Another demonstration citizen, on their own phone, confirms the hazard still exists.", 1200);
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await other.addInitScript((l) => localStorage.setItem("geopulse:v1:navigate-layers", l), TEST_LAYERS);
  const o = await other.newPage();
  await o.goto(`${APP}/#/navigate/civic`); await o.locator(`[data-issue^="${ref}"]`).click({ timeout: 30_000 });
  await o.getByRole("button", { name: "Confirm hazard still exists" }).click();
  await expect(o.getByRole("button", { name: "You confirmed this hazard still exists" })).toBeVisible({ timeout: 15_000 });
  await expect(p.locator("[aria-label='Community confirmations'] .big")).toHaveText("1", { timeout: 20_000 });
  await say("One independent confirmation, with its time. Confirmations help reviewers prioritise; they are not official verification.", 3800);

  // 5. Reviewer verifies
  await say("5 · A demonstration reviewer signs in. Roles are enforced by the database, not by hiding buttons.");
  await d.getByLabel("Email").pressSequentially(process.env.E2E_REVIEWER_EMAIL!, { delay: 25 });
  await d.getByLabel("Password").fill(process.env.E2E_REVIEWER_PASSWORD!);
  await d.getByRole("button", { name: "Sign in" }).click();
  await d.getByLabel("Include TEST reports").check({ timeout: 20_000 }); await pause(600);
  const row = d.locator(`[data-report^="${ref}"]`); await expect(row).toBeVisible({ timeout: 30_000 }); await row.click(); await pause(1500);
  await d.getByLabel("Reason for decision").evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" })); await pause(1000);
  await d.getByLabel("Reason for decision").pressSequentially("Confirmed by a second report and a street photo", { delay: 30 });
  await d.getByRole("button", { name: "Verify" }).click(); await pause(1800);

  // 6. Department acknowledges and accepts responsibility
  await say("6 · A simulated department acknowledges the issue and accepts responsibility. Nothing is sent to a real authority.");
  await d.getByLabel("Action note").pressSequentially("Received by the walking and cycling team", { delay: 25 });
  await d.getByRole("button", { name: "Acknowledged" }).click(); await pause(1500);
  await d.getByLabel("Department", { exact: true }).selectOption("Walking and cycling");
  await d.getByLabel("Action note").pressSequentially("Accepted: bollard repair scheduled", { delay: 25 });
  await d.getByRole("button", { name: "Assign" }).click();
  await expect(p.getByText("Action: Assigned")).toBeVisible({ timeout: 15_000 });
  await say("The cyclist's screen updates without a reload: verified, assigned, and the responsible department.", 3400);

  // 7. In progress
  await say("7 · Corrective action is recorded as in progress.", 1200);
  await d.getByLabel("Action note").pressSequentially("Crew on site", { delay: 25 });
  await d.getByRole("button", { name: "In progress" }).click();
  await expect(p.getByText("Action: In progress")).toBeVisible({ timeout: 15_000 }); await pause(1500);

  // 8. Resolution documented
  await say("8 · The resolution is documented with an evidence note.", 1200);
  await d.getByLabel("Action note").pressSequentially("Bollard replaced, lane clear, photo on file", { delay: 25 });
  await d.getByRole("button", { name: "Resolved" }).click();
  await expect(p.getByRole("button", { name: "Yes, it's fixed" })).toBeVisible({ timeout: 20_000 }); await pause(800);

  // 9. Community confirms
  await say("9 · The community confirms or disputes the fix. Here the cyclist confirms it; a dispute would send it back to the reviewer.", 3600);
  await p.getByRole("button", { name: "Yes, it's fixed" }).click();
  await expect(p.getByText("Fix confirmed").first()).toBeVisible({ timeout: 15_000 }); await pause(1600);

  // 10. The full history
  await say("10 · The complete accountability history stays visible: every step dated, with its role, reason and result.", 1000);
  await p.getByText("Accountability timeline").scrollIntoViewIfNeeded(); await pause(3200);
  await p.getByText("Recorded injury crashes nearby").scrollIntoViewIfNeeded(); await pause(2600);
  await d.locator(".history").evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" })); await pause(3000);
  await say("Prototype limits: simulated institutions, foreground journeys only, and coverage limited to reports GeoPulse receives.", 4200);

  await other.close();
  const video = stage.video()!; await ctx.close();
  mkdirSync("docs/demo", { recursive: true }); copyFileSync(await video.path(), "docs/demo/geopulse-connected-demo.webm");
});

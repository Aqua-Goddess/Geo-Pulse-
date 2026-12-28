// Records docs/demo/geopulse-connected-demo.webm: phone (left) and staff desk (right) on one stage, with captions.
// Uses the real backend in TEST mode. Run: npx playwright test --config demo/playwright.demo.config.ts
// Needs .env.local with the Supabase URL/key and E2E_REVIEWER_EMAIL/PASSWORD, and the dev server on :5180.
import { expect, test, type Frame, type Page } from "@playwright/test";
import { copyFileSync, mkdirSync } from "node:fs";

const APP = "http://localhost:5180";
const pause = (ms = 1600) => new Promise((r) => setTimeout(r, ms));

test("record the connected demo", async ({ browser }) => {
  test.setTimeout(300_000);
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, recordVideo: { dir: "test-results/demo-video", size: { width: 1600, height: 900 } } });
  const stage = await ctx.newPage();
  const STAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#0b0d0c;font:16px system-ui;color:#eee;overflow:hidden">
    <div id="cap" style="position:absolute;left:0;right:0;top:0;height:56px;display:flex;align-items:center;gap:14px;padding:0 24px;background:#16130d;border-bottom:1px solid #3a3020">
      <b style="color:#d6a04c;letter-spacing:.02em">GeoPulse · connected prototype</b><span id="txt"></span></div>
    <div style="position:absolute;top:66px;left:24px;font-size:13px;color:#999">Citizen phone · GeoPulse Navigate</div>
    <iframe id="phone" src="${APP}/#/navigate/map" style="position:absolute;top:88px;left:24px;width:390px;height:800px;border:1px solid #333;border-radius:18px"></iframe>
    <div style="position:absolute;top:66px;left:440px;font-size:13px;color:#999">Road safety team · GeoPulse Intelligence</div>
    <iframe id="desk" src="${APP}/#/intel/community" style="position:absolute;top:88px;left:440px;width:1136px;height:800px;border:1px solid #333;border-radius:8px"></iframe>
    </body></html>`;
  // serve the stage from the app's own origin: embedded pages from another origin get no storage, which silently disabled test mode
  await stage.route(`${APP}/__demo-stage`, (r) => r.fulfill({ contentType: "text/html; charset=utf-8", body: STAGE }));
  await stage.goto(`${APP}/__demo-stage`);
  
  const say = async (t: string, ms = 2600) => { await stage.evaluate((x) => (document.getElementById("txt")!.textContent = x), t); await pause(ms); };
  const frame = async (id: string): Promise<Frame> => { const h = await stage.$(`#${id}`); return (await h!.contentFrame())!; };
  const p = stage.frameLocator("#phone"), d = stage.frameLocator("#desk");
  const pf = await frame("phone");
  await pf.waitForFunction(() => (window as any).__gpMap?.isStyleLoaded(), null, { timeout: 30_000 });

  await say("Demo on the real backend in TEST mode: test reports are labelled and never shown to the public as genuine.", 3500);

  // 1. Journey planning
  await say("1 · A citizen plans a walk. The route comes from OpenRouteService (HeiGIT) through a server function, so the key stays private.");
  await p.getByRole("link", { name: "Journey", exact: true }).click(); await pause(800);
  await p.getByLabel("From: search a place").fill("Habima Square"); await p.getByRole("button", { name: "Search" }).first().click();
  await p.getByRole("option").first().click(); await pause(700);
  await p.getByLabel("To: search a destination").fill("Rabin Square"); await p.getByRole("button", { name: "Search" }).nth(1).click();
  await p.getByRole("option").first().click(); await pause(700);
  await p.getByRole("button", { name: "Plan route" }).click();
  await expect(p.getByText(/injury crashes recorded within 50 m of the route/)).toBeVisible({ timeout: 30_000 });
  await say("Distance and time come from the routing provider. Recorded crashes within 50 m are context about the past, not a safety rating.", 4000);
  await p.locator(".sheet").evaluate((el) => el.scrollBy({ top: 500, behavior: "smooth" })); await pause(2500);

  // 2. Test mode + report
  await say("2 · The citizen switches on test mode, then reports a pothole. No name, email or phone number is asked for.");
  await p.getByRole("link", { name: "Map", exact: true }).click(); await pause(800);
  await p.getByRole("button", { name: "Map layers" }).click(); await pause(900);
  await p.getByText("Test mode: show and send TEST reports").click(); await pause(1200);
  // guard: the demo must never send a report that the public map would show as genuine
  await expect.poll(() => pf.evaluate(() => JSON.parse(localStorage.getItem("geopulse:v1:navigate-layers") || "{}").test)).toBe(true);
  await p.getByRole("button", { name: "Map layers" }).click().catch(() => {});
  await p.getByRole("link", { name: "Report", exact: true }).click(); await pause(1000);
  await say("Safety first: GeoPulse is not an emergency service, and the citizen confirms they are not driving.", 2800);
  await p.getByText("I am stopped somewhere safe").click(); await pause(600);
  await p.getByRole("button", { name: "Continue" }).click(); await pause(900);
  await p.getByRole("button", { name: "Pothole" }).click(); await pause(600);
  await p.getByRole("button", { name: "Continue" }).click(); await pause(900);
  await pf.evaluate(() => (window as any).__gpMap.easeTo({ center: [34.7745, 32.0784], zoom: 17, duration: 1500 })); await pause(2200);
  await say("The citizen places the cross on the spot (or uses GPS).", 2200);
  await p.getByRole("button", { name: "Use the point under the cross" }).click(); await pause(900);
  await p.getByLabel("Add a short description (optional)").pressSequentially("Deep pothole in the right lane", { delay: 45 }); await pause(700);
  await p.getByRole("button", { name: "Review" }).click(); await pause(2200);
  await expect(p.getByText("Reports you send now are marked TEST")).toBeVisible();
  await expect(p.getByText("Pothole · TEST")).toBeVisible();
  await p.getByRole("button", { name: "Submit report" }).click();
  await expect(p.getByText("Report received")).toBeVisible({ timeout: 20_000 });
  const ref = (await p.locator("p b").first().textContent())!.trim();
  await say(`Report ${ref} received. It starts as "Plausible" and expires unverified after 24 hours if nobody reviews it.`, 3500);

  // 3. Reviewer
  await say("3 · A reviewer signs in on a separate staff screen. Roles are enforced by the database, not by hiding buttons.");
  await d.getByLabel("Email").pressSequentially(process.env.E2E_REVIEWER_EMAIL!, { delay: 30 });
  await d.getByLabel("Password").fill(process.env.E2E_REVIEWER_PASSWORD!); await pause(600);
  await d.getByRole("button", { name: "Sign in" }).click();
  await d.getByLabel("Include TEST reports").check({ timeout: 20_000 }); await pause(800); // queue hides TEST reports by default
  const row = d.locator(`[data-report^="${ref}"]`);
  await expect(row).toBeVisible({ timeout: 30_000 }); await pause(1500);
  await say("The new report appears in the live review queue with the time left before it expires.", 2800);
  await row.click(); await pause(1500);
  await say("The original submission is read-only. Nearby historical crashes are context only: they do not confirm the report.", 3500);
  const show = (sel: string) => d.locator(sel).first().evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }));
  await d.getByLabel("Reason for decision").evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" })); await pause(1200);
  await say("Verify stays disabled until the reviewer writes a reason.", 2400);
  await d.getByLabel("Reason for decision").pressSequentially("Confirmed by field crew photo", { delay: 40 }); await pause(700);
  await d.getByRole("button", { name: "Verify" }).click();
  await expect(d.locator(".history")).toContainText("plausible → verified", { timeout: 15_000 }); await pause(1200);
  await d.getByLabel("Reason for decision").fill(""); await d.getByLabel("Reason for decision").pressSequentially("Crew on site, lane partly blocked", { delay: 40 });
  await d.getByRole("button", { name: "Active", exact: true }).click(); await pause(1500);
  await show(".history"); await pause(1500);
  await say("Every decision is a new, dated entry with the reviewer's role and reason. Nothing is overwritten.", 3500);

  // 4. Back on the phone
  await say("4 · Back on the phone: the citizen's own report now shows the reviewer's decision.");
  await p.getByRole("link", { name: "My reports", exact: true }).click();
  await expect(p.locator(`[data-report^="${ref}"]`)).toContainText("Verified", { timeout: 30_000 });
  await say("The phone loads the latest status from the shared backend: Verified, incident Active.", 4000);
  await p.getByRole("link", { name: "Map", exact: true }).click(); await pause(1200);
  await pf.evaluate(() => (window as any).__gpMap.easeTo({ center: [34.7745, 32.0784], zoom: 16.5, duration: 1200 })); await pause(2500);
  await say("Verified, active incidents appear on the community layer (here labelled TEST), separate from the historical CBS records.", 4500);
  await say("Prototype limits: foreground progress only, no rerouting, coverage limited to reports received by GeoPulse.", 4000);

  const video = stage.video()!; await ctx.close();
  mkdirSync("docs/demo", { recursive: true }); copyFileSync(await video.path(), "docs/demo/geopulse-connected-demo.webm");
});

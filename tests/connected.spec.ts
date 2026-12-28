// Connected backend, end to end, with two separate browser sessions (citizen phone + reviewer desktop).
// Runs only when .env.local has VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, E2E_REVIEWER_EMAIL, E2E_REVIEWER_PASSWORD.
import { expect, test } from "@playwright/test";

const ready = ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "E2E_REVIEWER_EMAIL", "E2E_REVIEWER_PASSWORD"].every((k) => process.env[k]);
test.skip(!ready, "Shared backend not configured in .env.local (see SETUP.md)");

test("citizen test report → reviewer verifies on another session → status syncs back; original unchanged; history logged", async ({ browser }) => {
  test.setTimeout(120_000);
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const desk = await browser.newContext();
  const p = await phone.newPage(), d = await desk.newPage();
  const tag = `E2E ${Date.now().toString(36).replace(/\d/g, (d) => "abcdefghij"[+d])}`; // letters only: long digit runs are rejected as phone numbers

  // Citizen: test mode on, report a pothole at the map centre
  await p.goto("/#/navigate/map");
  await p.getByRole("button", { name: "Map layers" }).click();
  await p.getByText("Test mode: show and send TEST reports").click();
  await p.goto("/#/navigate/report");
  await p.getByText("I am stopped somewhere safe").click(); await p.getByRole("button", { name: "Continue" }).click();
  await p.getByRole("button", { name: "Pothole" }).click(); await p.getByRole("button", { name: "Continue" }).click();
  await p.waitForFunction(() => (window as any).__gpMap?.isStyleLoaded());
  await p.getByRole("button", { name: "Use the point under the cross" }).click();
  await p.getByLabel("Add a short description (optional)").fill(tag);
  await p.getByRole("button", { name: "Review" }).click();
  await p.getByRole("button", { name: "Submit report" }).click();
  await expect(p.getByText("Report received")).toBeVisible({ timeout: 20_000 });
  const ref = (await p.locator("p b").first().textContent())!.trim();

  // Unauthorised attempt from the citizen session: the database refuses a status change
  const token = await p.evaluate(() => JSON.parse(localStorage.getItem("geopulse-auth")!).access_token as string);
  const res = await p.request.post(`${process.env.VITE_SUPABASE_URL}/rest/v1/rpc/review_report`, {
    headers: { apikey: process.env.VITE_SUPABASE_PUBLISHABLE_KEY!, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    data: { p_report: "00000000-0000-0000-0000-000000000000", p_kind: "verification", p_new: "verified", p_reason: "citizen trying" },
  });
  expect(res.status()).toBeGreaterThanOrEqual(400);
  expect(await res.text()).toContain("Only authorised reviewers");

  // Reviewer on a separate session sees it arrive and verifies it with a reason
  await d.goto("/#/intel/community");
  await d.getByLabel("Email").fill(process.env.E2E_REVIEWER_EMAIL!); await d.getByLabel("Password").fill(process.env.E2E_REVIEWER_PASSWORD!);
  await d.getByRole("button", { name: "Sign in" }).click();
  const row = d.locator(`[data-report^="${ref}"]`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  await expect(d.locator(".original")).toContainText(tag);
  const original = await d.locator(".original").textContent();
  await expect(d.getByRole("button", { name: "Verify" })).toBeDisabled(); // reason required
  await d.getByLabel("Reason for decision").fill("E2E: confirmed by test reviewer");
  await d.getByRole("button", { name: "Verify" }).click();
  await expect(d.locator(".history")).toContainText("plausible → verified · E2E: confirmed by test reviewer", { timeout: 15_000 });
  expect(await d.locator(".original").textContent()).toBe(original);

  // Back on the phone: status arrives through the shared backend
  await p.goto("/#/navigate/saved");
  await expect(p.locator(`[data-report^="${ref}"]`)).toContainText("Verified", { timeout: 30_000 });
  await phone.close(); await desk.close();
});

test("civic: report → verify → assign → resolve → dispute → re-resolve → confirm, synced to the citizen without reload", async ({ browser }) => {
  test.setTimeout(240_000);
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const neighbour = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const desk = await browser.newContext();
  const p = await phone.newPage(), n = await neighbour.newPage(), d = await desk.newPage();
  const tag = `CIV ${Date.now().toString(36).replace(/\d/g, (x) => "abcdefghij"[+x])}`;

  // 1–3. Citizen in demonstration (test) mode reports a persistent crossing hazard
  await p.goto("/#/navigate/map");
  await p.getByRole("button", { name: "Map layers" }).click();
  await p.getByText("Test mode: show and send TEST reports").click();
  await p.goto("/#/navigate/report");
  await p.getByText("I am stopped somewhere safe").click(); await p.getByRole("button", { name: "Continue" }).click();
  await p.getByRole("button", { name: "Pedestrian crossing hazard" }).click(); await p.getByRole("button", { name: "Continue" }).click();
  await p.waitForFunction(() => (window as any).__gpMap?.isStyleLoaded());
  await p.getByRole("button", { name: "Use the point under the cross" }).click();
  await p.getByLabel("Add a short description (optional)").fill(tag);
  await p.getByRole("button", { name: "Review" }).click();
  await expect(p.getByText("Reports you send now are marked TEST")).toBeVisible();
  await p.getByRole("button", { name: "Submit report" }).click();
  await expect(p.getByText("Report received")).toBeVisible({ timeout: 20_000 });
  const ref = (await p.locator("p b").first().textContent())!.trim();

  // Citizen opens the public issue page and leaves it open for the rest of the test (no reloads)
  await p.getByRole("link", { name: "Civic", exact: true }).click();
  await p.locator(`[data-issue^="${ref}"]`).click({ timeout: 30_000 });
  await expect(p.getByRole("heading", { name: "Pedestrian crossing hazard" })).toBeVisible();
  await expect(p.getByText("Reported by a GeoPulse user")).toBeVisible();
  await expect(p.getByText("within 50 m · 2020–2024")).toBeVisible();
  await expect(p.getByText("do not establish that the reported hazard caused these crashes")).toBeVisible();
  await expect(p.getByText("About this data")).toBeVisible();

  // A neighbour corroborates; the reporter cannot corroborate their own report
  await expect(p.getByRole("button", { name: "Confirm hazard still exists" })).toHaveCount(0); // not on your own report
  await expect(p.getByText("Waiting for the next step")).toBeVisible();
  await n.goto("/#/navigate/map");
  await n.getByRole("button", { name: "Map layers" }).click();
  await n.getByText("Test mode: show and send TEST reports").click();
  await n.getByRole("link", { name: "Civic", exact: true }).click();
  await n.locator(`[data-issue^="${ref}"]`).click({ timeout: 30_000 });
  await n.getByRole("button", { name: "Confirm hazard still exists" }).click();
  await expect(n.getByRole("button", { name: "You confirmed this hazard still exists" })).toBeDisabled({ timeout: 15_000 }); // no duplicate confirmations

  // 4–5. Reviewer verifies and assigns a demonstration department
  await d.goto("/#/intel/community");
  await d.getByLabel("Email").fill(process.env.E2E_REVIEWER_EMAIL!); await d.getByLabel("Password").fill(process.env.E2E_REVIEWER_PASSWORD!);
  await d.getByRole("button", { name: "Sign in" }).click();
  const row = d.locator(`[data-report^="${ref}"]`);
  await expect(row).toBeVisible({ timeout: 30_000 }); await row.click();
  await expect(d.getByRole("button", { name: "Assign" })).toBeDisabled(); // must verify first
  await d.getByLabel("Reason for decision").fill("Confirmed by street photo");
  await d.getByRole("button", { name: "Verify" }).click();
  await d.getByLabel("Department", { exact: true }).selectOption("Walking and cycling");
  await d.getByLabel("Action note").fill("Crossing kerb assigned for repair");
  const t0 = Date.now();
  await d.getByRole("button", { name: "Assign" }).click();

  // 6. Citizen sees it on the open page without a reload
  await expect(p.getByText("Action: Assigned")).toBeVisible({ timeout: 15_000 });
  console.log(`civic sync: citizen saw "Assigned" ${Date.now() - t0} ms after the reviewer clicked, no reload`);
  await expect(p.locator("[aria-label='Community confirmations'] .big")).toHaveText("1", { timeout: 15_000 });
  await expect(p.getByText("Verified").first()).toBeVisible(); // verification reached the citizen
  await expect(p.getByText(/Walking and cycling/).first()).toBeVisible(); // responsible department shown

  // 7. Reviewer records progress and resolution with an evidence note
  await d.getByLabel("Action note").fill("Crew on site");
  await d.getByRole("button", { name: "In progress" }).click();
  await expect(d.locator(".history")).toContainText("assigned → in_progress", { timeout: 15_000 });
  await d.getByLabel("Action note").fill("Evidence: kerb rebuilt, photo on file");
  await d.getByRole("button", { name: "Resolved" }).click();
  await expect(d.locator(".history")).toContainText("in_progress → resolved", { timeout: 15_000 });

  // 8. Citizen disputes, reviewer re-resolves, citizen confirms
  await expect(p.getByRole("button", { name: "No, dispute it" })).toBeVisible({ timeout: 15_000 });
  await p.getByRole("button", { name: "No, dispute it" }).click();
  await p.getByLabel("What is still wrong? (shown to reviewers)").fill("The ramp is still too steep for a wheelchair");
  await p.getByRole("button", { name: "Send dispute" }).click();
  await expect(p.getByText("Community member disputed the resolution")).toBeVisible({ timeout: 15_000 });
  await d.getByRole("tab", { name: /Disputed resolutions/ }).click();
  await d.locator(`[data-report^="${ref}"]`).click({ timeout: 15_000 });
  await expect(d.getByText("Resolution disputed by the reporter")).toBeVisible();
  await expect(d.getByText("The ramp is still too steep").first()).toBeVisible();
  await d.getByLabel("Action note").fill("Re-inspected: ramp regraded, photo on file");
  await d.getByRole("button", { name: "Resolved" }).click();
  await expect(p.getByRole("button", { name: "Yes, it's fixed" })).toBeVisible({ timeout: 20_000 });
  await p.getByRole("button", { name: "Yes, it's fixed" }).click();
  await expect(p.getByText("Fix confirmed").first()).toBeVisible({ timeout: 15_000 });

  // Privacy: the neighbour sees staff notes but not the reporter's own words
  await expect(n.getByText("Re-inspected: ramp regraded")).toBeVisible({ timeout: 20_000 });
  await expect(n.getByText("The ramp is still too steep")).toHaveCount(0);
  // The original report text is unchanged in the staff view
  await expect(d.locator(".original")).toContainText(tag);
  await phone.close(); await neighbour.close(); await desk.close();
});

const signIn = async (pg: import("@playwright/test").Page, email: string, pw: string, hash = "/#/intel/community") => {
  await pg.goto(hash); await pg.getByLabel("Email").fill(email); await pg.getByLabel("Password").fill(pw); await pg.getByRole("button", { name: "Sign in" }).click();
};
test("command: independent reviewers, double verification, conflict, and super-admin oversight", async ({ browser }) => {
  test.skip(!process.env.E2E_REVIEWER2_PASSWORD || !process.env.E2E_ADMIN_PASSWORD, "needs reviewer2 and super admin sign-ins in .env.local");
  test.setTimeout(240_000);
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await phone.addInitScript(() => localStorage.setItem("geopulse:v1:navigate-layers", JSON.stringify({ sev: { 1: true, 2: true, 3: true }, density: true, incidents: true, test: true })));
  const p = await phone.newPage();
  await p.goto("/#/navigate/report");
  await p.getByText("I am stopped somewhere safe").click(); await p.getByRole("button", { name: "Continue" }).click();
  await p.getByRole("button", { name: "Damaged traffic signals" }).click(); await p.getByRole("button", { name: "Continue" }).click();
  await p.waitForFunction(() => (window as any).__gpMap?.isStyleLoaded());
  await p.getByRole("button", { name: "Use the point under the cross" }).click();
  await p.getByRole("button", { name: "Review" }).click();
  await expect(p.getByText("Reports you send now are marked TEST")).toBeVisible();
  await p.getByRole("button", { name: "Submit report" }).click();
  await expect(p.getByText("Report received")).toBeVisible({ timeout: 20_000 });
  const ref = (await p.locator("p b").first().textContent())!.trim();

  const verify = async (email: string, pw: string, decision: "Verify" | "Nullify", reason: string) => {
    const ctx = await browser.newContext(); const d = await ctx.newPage();
    await signIn(d, email, pw);
    await d.getByRole("tab", { name: /^All/ }).click();
    await d.locator(`[data-report^="${ref}"]`).click({ timeout: 30_000 });
    await d.getByLabel("Reason for decision").fill(reason);
    await d.getByRole("button", { name: decision, exact: true }).click();
    return { ctx, d };
  };
  const r1 = await verify(process.env.E2E_REVIEWER_EMAIL!, process.env.E2E_REVIEWER_PASSWORD!, "Verify", "Seen on camera");
  await expect(r1.d.getByText(/Single verification · 1 of 1/)).toBeVisible({ timeout: 15_000 });
  await r1.d.getByLabel("Reason for decision").fill("again");
  await expect(r1.d.getByRole("button", { name: "Verify", exact: true })).toBeDisabled(); // one reviewer cannot count twice
  const r2 = await verify(process.env.E2E_REVIEWER2_EMAIL!, process.env.E2E_REVIEWER2_PASSWORD!, "Verify", "Confirmed on site");
  await expect(r2.d.getByText(/Double verification · 2 of 1/)).toBeVisible({ timeout: 15_000 });
  const ad = await verify(process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASSWORD!, "Nullify", "Signal worked when tested");
  await expect(ad.d.getByText(/Conflicting assessments · 2 of 1/)).toBeVisible({ timeout: 15_000 });
  await expect(ad.d.locator(".resolution-box").getByRole("button", { name: "Resolved", exact: true })).toBeDisabled(); // a conflicting report cannot be resolved

  // GeoPulse Command, as the super admin
  await ad.d.goto("/#/command");
  await expect(ad.d.getByRole("heading", { name: "GeoPulse Command" })).toBeVisible();
  await expect(ad.d.getByText("Conflicting assessments").first()).toBeVisible();
  await ad.d.getByRole("tab", { name: "Report registry" }).click();
  await ad.d.getByLabel("Data set").selectOption("demo");
  const row = ad.d.locator(`tr[data-ref="${ref}"]`);
  await expect(row).toContainText("Conflicting assessments"); await expect(row).toContainText("Citizen (anonymous)");
  await expect(row.locator("td").nth(8)).toHaveText("3"); // three distinct reviewers
  await row.click();
  await ad.d.getByLabel("Reviewer to ask").selectOption(process.env.E2E_REVIEWER2_EMAIL!);
  await ad.d.getByLabel("Reason for the request").fill("Please reassess after the conflicting test");
  await ad.d.getByRole("button", { name: "Request review" }).click();
  await expect(ad.d.getByText("Further review requested and logged.")).toBeVisible();
  await ad.d.getByRole("tab", { name: "Review officers" }).click();
  await expect(ad.d.locator(`tr[data-staff="${process.env.E2E_REVIEWER2_EMAIL}"]`)).toBeVisible();
  await ad.d.getByRole("tab", { name: "Audit" }).click();
  await ad.d.getByLabel("Search the audit").fill(ref);
  await expect(ad.d.getByText("Please reassess after the conflicting test")).toBeVisible({ timeout: 15_000 });
  await expect(ad.d.locator("table").getByText("Citizen (anonymous)").first()).toBeVisible();

  // a reviewer is refused Command; the citizen's public page never shows the internal request
  await r1.d.goto("/#/command");
  await expect(r1.d.getByText("Restricted to super administrators")).toBeVisible();
  await p.goto("/#/navigate/civic"); await p.locator(`[data-issue^="${ref}"]`).click({ timeout: 30_000 });
  await expect(p.getByText("Conflicting assessments").first()).toBeVisible();
  await expect(p.getByText("Please reassess")).toHaveCount(0);
  // nobody can edit the original report directly, even the super admin
  const token = await ad.d.evaluate(() => JSON.parse(localStorage.getItem("geopulse-staff-auth")!).access_token as string);
  const res = await ad.d.request.patch(`${process.env.VITE_SUPABASE_URL}/rest/v1/reports?id=eq.00000000-0000-0000-0000-000000000000`, {
    headers: { apikey: process.env.VITE_SUPABASE_PUBLISHABLE_KEY!, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, data: { description: "edited" } });
  expect(res.status()).toBeGreaterThanOrEqual(400);
  for (const c of [phone, r1.ctx, r2.ctx, ad.ctx]) await c.close();
});

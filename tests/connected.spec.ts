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
  await expect(p.getByText(/within 50 m of this point, 2020–2024/)).toBeVisible();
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
  await d.getByLabel("Demonstration department").selectOption("Demo: Walking and cycling");
  await d.getByLabel("Action note").fill("Crossing kerb assigned for repair");
  const t0 = Date.now();
  await d.getByRole("button", { name: "Assign" }).click();

  // 6. Citizen sees it on the open page without a reload
  await expect(p.getByText("Action: Assigned")).toBeVisible({ timeout: 15_000 });
  console.log(`civic sync: citizen saw "Assigned" ${Date.now() - t0} ms after the reviewer clicked, no reload`);
  await expect(p.locator("[aria-label='Community confirmations'] .big")).toHaveText("1", { timeout: 15_000 });
  await expect(p.getByText("Verified").first()).toBeVisible(); // verification reached the citizen
  await expect(p.getByText("Demo: Walking and cycling").first()).toBeVisible(); // responsible department shown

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

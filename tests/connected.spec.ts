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

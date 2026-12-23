import { test, expect } from "@playwright/test";

// Prepared for the next approved verification phase; not executed in Phase 3.
test("lost cancellation response survives reload and permanently fences the delayed batch", async ({
  page,
}) => {
  const authenticated = page.context().request;
  await page.goto("/");
  await page.locator("#loginForm [name=username]").fill("admin");
  await page.locator("#loginForm [name=password]").fill("BrowserAdmin12345");
  await page.locator("#loginForm button").click();
  await expect(page.locator("#dashboardContent")).toBeVisible();
  const navigate = async (name) => {
    const toggle = page.locator("#navToggle");
    if (
      (await toggle.isVisible()) &&
      (await toggle.getAttribute("aria-expanded")) === "false"
    )
      await toggle.click();
    await page
      .locator("#nav")
      .getByRole("button", { name, exact: true })
      .click();
  };
  const api = async (path, method = "GET", body, key = crypto.randomUUID()) => {
    const response = await authenticated.fetch("/api" + path, {
      method,
      data: body,
      headers: { "Idempotency-Key": key },
    });
    return { status: response.status(), value: await response.json() };
  };
  const fields = (await api("/paper/fields")).value;
  await navigate("Paper slips");
  await page
    .locator("#sheetFixedField")
    .selectOption(fields.find((f) => f.kind === "CASH").id);
  await page.locator("#sheetRows .sheet-amount").first().fill("12.50");
  let original;
  await page.route("**/api/paper/slips/batch", async (route) => {
    original = {
      key: route.request().headers()["idempotency-key"],
      payload: route.request().postData(),
    };
    await route.abort("failed");
    await page.unroute("**/api/paper/slips/batch");
  });
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#saveSheet").click();
  await expect(page.locator("#resolveSheet")).toBeVisible();
  const metadata = await page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => key.startsWith("canteen-pending-v1:"))
      .map(([, value]) => JSON.parse(value)),
  );
  expect(metadata).toHaveLength(1);
  expect(Object.keys(metadata[0]).sort()).toEqual(["key", "operation"]);
  expect(metadata[0]).toEqual({ operation: "BATCH", key: original.key });
  await page.reload();
  await expect(page.locator("#cancelSubmission")).toBeVisible();
  await page
    .locator("#cancelSubmission [name=reason]")
    .fill("Resolve abandoned browser request");
  await page.route("**/api/paper/submission-cancel", async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    await route.abort("failed");
    await page.unroute("**/api/paper/submission-cancel");
  });
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#cancelSubmission button").click();
  await expect(page.locator("#recoveryStatus")).toContainText(
    "Resolution not confirmed",
  );
  await page.reload();
  await expect(page.locator("#recoveryStatus")).toContainText(
    "Submission cancelled",
  );
  const delayed = await api(
    "/paper/slips/batch",
    "POST",
    JSON.parse(original.payload),
    original.key,
  );
  expect(delayed.status).toBe(409);
  expect(
    (await api("/paper/submission-status?operation=BATCH&key=" + original.key))
      .value.status,
  ).toBe("CANCELLED");
  await page.locator("#continueRecovery").click();
  await expect(page.locator("#dashboardContent")).toBeVisible();
  const newSave = await api(
    "/paper/slips/batch",
    "POST",
    JSON.parse(original.payload),
  );
  expect(newSave.status).toBe(201);
  const history = (await api("/paper/history")).value;
  expect(
    history.slips.filter((s) => s.request_key.includes(original.key)),
  ).toHaveLength(0);
});

test("committed lost response reload retrieves the exact original result without a repost", async ({
  page,
}) => {
  const authenticated = page.context().request;
  await page.goto("/");
  await page.locator("#loginForm [name=username]").fill("admin");
  await page.locator("#loginForm [name=password]").fill("BrowserAdmin12345");
  await page.locator("#loginForm button").click();
  await expect(page.locator("#dashboardContent")).toBeVisible();
  const response = await authenticated.get("/api/paper/fields");
  const field = (await response.json()).find((f) => f.kind === "CASH");
  const toggle = page.locator("#navToggle");
  if (await toggle.isVisible()) await toggle.click();
  await page
    .locator("#nav")
    .getByRole("button", { name: "Paper slips", exact: true })
    .click();
  await page.locator("#sheetFixedField").selectOption(field.id);
  await page.locator("#sheetRows .sheet-amount").first().fill("10.00");
  let key, established;
  await page.route("**/api/paper/slips/batch", async (route) => {
    key = route.request().headers()["idempotency-key"];
    established = await (await route.fetch()).json();
    await route.abort("failed");
    await page.unroute("**/api/paper/slips/batch");
  });
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#saveSheet").click();
  await expect(page.locator("#resolveSheet")).toBeVisible();
  await page.reload();
  await expect(page.locator("#recoveryStatus")).toContainText("Save confirmed");
  await expect(page.locator("#cancelSubmission")).toBeHidden();
  const receipt = await (
    await authenticated.get(
      "/api/paper/submission-status?operation=BATCH&key=" + key,
    )
  ).json();
  expect(receipt).toEqual({ status: "CONFIRMED", result: established });
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) =>
        key.startsWith("canteen-pending-v1:"),
      ),
    ),
  ).toHaveLength(0);
});

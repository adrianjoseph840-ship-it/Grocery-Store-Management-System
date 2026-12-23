import { test, expect } from "@playwright/test";

test("complete paper workflow, buyer statement, guard lookup and installed app assets", async ({
  page,
  request,
}, testInfo) => {
  const suffix = testInfo.project.name;
  const navigate = async (name) => {
    const tab = page
      .locator("#nav")
      .getByRole("button", { name, exact: true, includeHidden: true });
    await expect(tab).toBeAttached();
    const toggle = page.locator("#navToggle");
    if (
      (await toggle.isVisible()) &&
      (await toggle.getAttribute("aria-expanded")) === "false"
    )
      await toggle.click();
    await tab.click();
  };

  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const api = async (path, method = "GET", data) => {
    const response = await request.fetch("/api" + path, {
      method,
      data,
      headers: { "Idempotency-Key": crypto.randomUUID() },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  await api("/login", "POST", {
    username: "admin",
    password: "BrowserAdmin12345",
  });
  const buyer = await api("/users", "POST", {
    name: "Buyer " + suffix,
    username: "buyer-" + suffix,
    password: "BuyerTemporary123",
    role: "BUYER",
    creditLimitMinor: 20000,
    creditAllowed: true,
  });
  const guard = await api("/users", "POST", {
    name: "Guard " + suffix,
    username: "guard-" + suffix,
    password: "GuardTemporary123",
    role: "GUARD",
    creditLimitMinor: 0,
  });
  const fields = await api("/paper/fields");
  const field = fields.find((f) => f.name === "Guards");
  await page.goto("/");
  await page.locator("#loginForm [name=username]").fill("admin");
  await page.locator("#loginForm [name=password]").fill("BrowserAdmin12345");
  await page.locator("#loginForm button").click();
  await expect(page.locator("#dashboardContent")).toBeVisible();
  if (await page.locator("#navToggle").isVisible())
    await expect(page.locator("#navToggle")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  else await expect(page.locator("#nav")).toBeVisible();
  await expect(page.locator("#dashboardContent")).toContainText(
    "Outstanding as of end date",
  );
  for (const period of ["Day", "Week", "Month", "Year", "Last week"]) {
    const response = page.waitForResponse(
      (r) => r.url().includes("/api/paper/report?") && r.ok(),
    );
    await page.locator(`[data-period="${period}"]`).click();
    await response;
    await expect(page.locator(`[data-period="${period}"]`)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }
  await page.locator('[data-period="Custom"]').click();
  await page.locator("#dashboardPeriod [name=from]").fill("2026-01-01");
  await page.locator("#dashboardPeriod [name=to]").fill("2026-01-31");
  await page.locator("#dashboardPeriod button").click();
  await expect(page.locator("#dashboardContent")).toContainText(
    "2026-01-01 – 2026-01-31",
  );

  await navigate("People & departments");
  await page.locator("#addPaperPerson [name=name]").fill("Worker " + suffix);
  await page.locator("#addPaperPerson [name=fieldId]").selectOption(field.id);
  await page.locator("#addPaperPerson button").click();
  await expect(page.locator("#view")).toContainText("Worker " + suffix);
  const person = (await api("/paper/people")).find(
    (p) => p.name === "Worker " + suffix,
  );
  await api("/paper/people/" + person.id + "/buyer", "PUT", {
    buyerId: buyer.id,
  });
  await navigate("Paper slips");
  await page.locator("#sheetFixedField").selectOption(field.id);
  const row = page.locator(`tr[data-person-id="${person.id}"]`);
  await row.locator(".sheet-amount").fill("100.00");
  const description = "Rice, chicken & juice <snack>";
  await row.locator(".sheet-items").fill(description);
  // Extra rows can identify a registered employee rather than storing a
  // misleading unlinked name for their additional handwritten slips.
  const extraRow = page.locator("#sheetRows tr").last();
  await extraRow.locator(".sheet-person").selectOption(person.id);
  await extraRow.locator(".sheet-person").selectOption("");
  const anotherField = fields.find((f) => f.id !== field.id);
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.locator("#sheetFixedField").selectOption(anotherField.id);
  await expect(page.locator("#sheetFixedField")).toHaveValue(field.id);
  await expect(row.locator(".sheet-items")).toHaveValue(description);
  let originalRequest;
  await page.route("**/api/paper/slips/batch", async (route) => {
    originalRequest = {
      payload: route.request().postData(),
      key: route.request().headers()["idempotency-key"],
    };
    await route.fetch();
    await route.abort("failed");
    await page.unroute("**/api/paper/slips/batch");
  });
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#saveSheet").click();
  await expect(page.locator("#notice")).toContainText("Connection unavailable");
  await expect(row.locator(".sheet-items")).toBeDisabled();
  await expect(page.locator("#sheetFixedField")).toBeDisabled();
  const retryRequest = page.waitForRequest(
    (req) =>
      req.url().endsWith("/api/paper/slips/batch") && req.method() === "POST",
  );
  await page.locator("#saveSheet").click();
  const retry = await retryRequest;
  expect(retry.postData()).toBe(originalRequest.payload);
  expect(retry.headers()["idempotency-key"]).toBe(originalRequest.key);
  await expect(page.locator("#notice")).toContainText("saved");
  await expect(page.locator("#view")).toContainText(description);
  await navigate("Weekly settlement");
  const matchingSlips = (await api("/paper/slips")).filter(
    (s) => s.person_id === person.id,
  );
  expect(matchingSlips).toHaveLength(1);
  const savedSlip = matchingSlips[0];
  expect(savedSlip.item_description).toBe(description);
  await page.locator('[data-collect="' + savedSlip.id + '"]').click();
  await page.locator("#collectForm [name=amount]").fill("30.00");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .locator(
      "#collectForm button[type=submit], #collectForm button:not([type])",
    )
    .click();
  await expect(page.locator("#notice")).toContainText("Collection recorded");
  await navigate("Reports");
  await expect(page.locator("#exportReport")).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#exportReport").click();
  expect((await downloadPromise).suggestedFilename()).toMatch(
    /canteen-report.*csv/,
  );
  await navigate("Accounts");
  await expect(page.locator("#view")).toContainText("Buyer " + suffix);
  await page.locator("#logout").click();
  await page.locator("#loginForm [name=username]").fill("buyer-" + suffix);
  await page.locator("#loginForm [name=password]").fill("BuyerTemporary123");
  await page.locator("#loginForm button").click();
  await expect(page.locator("#requiredPasswordForm")).toBeVisible();
  await page
    .locator("#requiredPasswordForm [name=currentPassword]")
    .fill("BuyerTemporary123");
  await page
    .locator("#requiredPasswordForm [name=newPassword]")
    .fill("BuyerPermanent123");
  await page
    .locator("#requiredPasswordForm [name=confirmPassword]")
    .fill("BuyerPermanent123");
  await page.locator("#requiredPasswordForm button").click();
  await expect(page.locator("#view .metric")).toContainText("70.00");
  await expect(page.locator("#view")).toContainText("Purchase");
  await page.locator("#logout").click();
  await page.locator("#loginForm [name=username]").fill("guard-" + suffix);
  await page.locator("#loginForm [name=password]").fill("GuardTemporary123");
  await page.locator("#loginForm button").click();
  await page
    .locator("#requiredPasswordForm [name=currentPassword]")
    .fill("GuardTemporary123");
  await page
    .locator("#requiredPasswordForm [name=newPassword]")
    .fill("GuardPermanent123");
  await page
    .locator("#requiredPasswordForm [name=confirmPassword]")
    .fill("GuardPermanent123");
  await page.locator("#requiredPasswordForm button").click();
  await page.locator("#lookup [name=username]").fill("buyer-" + suffix);
  await page.locator("#lookup button").click();
  await expect(page.locator("#result")).toContainText("PENDING DEBT");
  await expect(page.locator("#nav")).not.toContainText("Accounts");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.display).toBe("standalone");
  for (const icon of manifest.icons)
    expect(
      (await request.get("/" + icon.src.replace(/^\//, ""))).ok(),
    ).toBeTruthy();
  await expect
    .poll(() =>
      page.evaluate(
        async () => !!(await navigator.serviceWorker.getRegistration()),
      ),
    )
    .toBeTruthy();
  await page.locator("#logout").click();
  await page.locator("#loginForm [name=username]").fill("admin");
  await page.locator("#loginForm [name=password]").fill("BrowserAdmin12345");
  await page.locator("#loginForm button").click();
  await navigate("Corrections");
  const history = await api("/paper/history");
  const collection = history.collections.find(
    (c) => c.slip_id === savedSlip.id,
  );
  page.on("dialog", async (dialog) =>
    dialog.accept(
      dialog.type() === "prompt"
        ? dialog.message().includes("date")
          ? savedSlip.slip_date
          : "Browser correction"
        : undefined,
    ),
  );
  await page.locator('[data-correct="' + collection.id + '"]').click();
  await expect(page.locator("#notice")).toContainText("Reversal recorded");
  await page.locator('[data-correct="' + savedSlip.id + '"]').click();
  await expect
    .poll(async () => (await api("/buyers/" + buyer.id)).balanceMinor)
    .toBe(0);
  await expect(page.locator("#view")).toContainText("Reversed");
  expect(errors).toEqual([]);
});

import { test, expect } from "@playwright/test";

test("complete paper workflow, buyer statement, guard lookup and installed app assets", async ({
  page,
  request,
}, testInfo) => {
  const suffix = testInfo.project.name;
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
  await expect(page.locator("#nav")).toBeVisible();
  await page
    .getByRole("button", { name: "People & departments", exact: true })
    .click();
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
  await page.getByRole("button", { name: "Paper slips", exact: true }).click();
  await page.locator("#sheetFixedField").selectOption(field.id);
  const row = page.locator(`tr[data-person-id="${person.id}"]`);
  await row.locator(".sheet-amount").fill("100.00");
  await page.route("**/api/paper/slips/batch", async (route) => {
    await route.fetch();
    await route.abort("failed");
    await page.unroute("**/api/paper/slips/batch");
  });
  await page.locator("#saveSheet").click();
  await expect(page.locator("#notice")).toContainText("Cannot connect");
  await page.locator("#saveSheet").click();
  await expect(page.locator("#notice")).toContainText("saved");
  await page.getByRole("button", { name: "Collections", exact: true }).click();
  const savedSlip = (await api("/paper/slips")).find(
    (s) => s.person_id === person.id,
  );
  await page.locator('[data-collect="' + savedSlip.id + '"]').click();
  await page.locator("#collectForm [name=amount]").fill("30.00");
  await page.locator("#collectForm button").click();
  await expect(page.locator("#notice")).toContainText("Collection recorded");
  await page
    .getByRole("button", { name: "Weekly report", exact: true })
    .click();
  await expect(page.locator("#exportReport")).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#exportReport").click();
  expect((await downloadPromise).suggestedFilename()).toMatch(
    /canteen-report.*csv/,
  );
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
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
  await expect(page.locator("#view")).toContainText("PAPER_SLIP");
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
  await page.getByRole("button", { name: "Corrections", exact: true }).click();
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

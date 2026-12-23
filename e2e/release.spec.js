import { test, expect } from "@playwright/test";

test("complete paper workflow, buyer statement, guard lookup and installed app assets", async ({
  page,
  request,
}, testInfo) => {
  const suffix = `${testInfo.project.name}-${crypto.randomUUID().slice(0, 8)}`;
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

  // V2.1 dashboard acceptance checks
  const dashboard = page.locator("#dashboardContent");
  const quickActions = page.locator(".dashboard-actions");

  await expect(quickActions).toBeVisible();
  await expect(dashboard.locator(".paper-metric")).toHaveCount(4);

  for (const label of [
    "Purchases",
    "Payments collected",
    "Outstanding as of end date",
    "Payroll deductions",
  ]) {
    await expect(
      dashboard.locator(".paper-metric .eyebrow")
        .getByText(label, { exact: true })
    ).toBeVisible();
  }

  for (const [label, tab] of [
    ["Record purchases", "Paper slips"],
    ["Weekly settlement", "Collections"],
    ["Employees", "People & departments"],
    ["View reports", "Weekly report"],
  ]) {
    const action = quickActions.getByRole("button", { name: label });
    await expect(action).toBeVisible();
    await action.click();

    await expect(page.locator(`#nav button[data-tab="${tab}"]`))
      .toHaveAttribute("aria-current", "page");

    await expect(page.locator("#view"))
      .toHaveAttribute("aria-busy", "false");

    await page.locator('#nav button[data-tab="Dashboard"]')
      .evaluate(button => button.click());

    await expect(page.locator("#view"))
      .toHaveAttribute("aria-busy", "false");

    await expect(dashboard.locator(".paper-metric")).toHaveCount(4);
  }

  for (const period of ["Day", "Week", "Last week", "Month", "Year", "Custom"]) {
    await expect(
      page.locator(`.report-presets button[data-period="${period}"]`)
    ).toBeVisible();
  }

  if (testInfo.project.name === "mobile") {
    expect(await page.evaluate(() =>
      document.documentElement.scrollWidth <= window.innerWidth
    )).toBe(true);
  }


      // V2.1 viewport and accessibility verification
    if (testInfo.project.name === "mobile") {
      const mobileNavigation = page.locator("#mobileNav");

      await expect(mobileNavigation).toBeVisible();
      await expect(mobileNavigation).toHaveCSS("position", "fixed");

      for (const position of [0, 500, 100000]) {
        await page.evaluate(y => window.scrollTo(0, y), position);

        await expect.poll(async () => {
          return mobileNavigation.evaluate(element =>
            Math.abs(
              element.getBoundingClientRect().bottom -
              window.innerHeight
            )
          );
        }).toBeLessThanOrEqual(2);
      }

      await page.evaluate(() => window.scrollTo(0, 0));

      const skipLink = page.locator(".skip-link");

      await skipLink.focus();
      await expect(skipLink).toBeFocused();
      await expect(skipLink).toHaveCSS("top", "12px");

      await page.keyboard.press("Enter");
      await expect(page.locator("#view")).toBeFocused();

      await expect(skipLink).toHaveCSS(
        "clip-path", "inset(50%)"
      );
    }

// V2.1 mobile navigation acceptance checks
  const mobileNav = page.locator("#mobileNav");

  if (testInfo.project.name === "mobile") {
    await expect(mobileNav).toBeVisible();

    for (const label of ["Home", "Purchases", "Balances", "Payments"]) {
      await expect(
        mobileNav.getByRole("button", { name: label, exact: true })
      ).toBeVisible();
    }

    await expect(
      mobileNav.getByRole("button", { name: "Home", exact: true })
    ).toHaveAttribute("aria-current", "page");

    for (const [label, tab] of [
      ["Purchases", "Paper slips"],
      ["Payments", "Collections"],
      ["Balances", "Debt monitor"],
      ["Home", "Dashboard"],
    ]) {
      const shortcut = mobileNav.getByRole("button", {
        name: label,
        exact: true,
      });

      await shortcut.click();
      await expect(shortcut).toHaveAttribute("aria-current", "page");
      await expect(page.locator(`#nav button[data-tab="${tab}"]`))
        .toHaveAttribute("aria-current", "page");
      await expect(page.locator("#view")).toHaveAttribute("aria-busy", "false");
    }

    await expect(page.locator("#dashboardContent")).toBeVisible();
  } else {
    await expect(mobileNav).toBeHidden();
  }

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

  // V2.1 unsaved purchase navigation protection
  if (testInfo.project.name === "mobile") {
    await expect(page.locator("#sheetForm"))
      .toHaveAttribute("data-dirty", "true");

    const homeShortcut = page.locator("#mobileNav")
      .getByRole("button", { name: "Home", exact: true });

    const confirmation = page.waitForEvent("dialog");

    const navigationAttempt = homeShortcut.click();

    const dialog = await confirmation;

    expect(dialog.message()).toContain(
      "Discard unsaved paper slips?"
    );

    await dialog.dismiss();
    await navigationAttempt;

    await expect(page.locator("#sheetForm")).toBeVisible();

    await expect(row.locator(".sheet-amount"))
      .toHaveValue("100.00");

    await expect(row.locator(".sheet-items"))
      .toHaveValue(description);

    await expect(
      page.locator("#mobileNav")
        .getByRole("button", {
          name: "Purchases",
          exact: true
        })
    ).toHaveAttribute("aria-current", "page");

    await expect(
      page.locator('#nav [data-tab="Paper slips"]')
    ).toHaveAttribute("aria-current", "page");
  }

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

  // V2.1 purchase-entry acceptance checks
  await expect(page.locator("#sheetCount")).toHaveText("1 slip");
  await expect(page.locator("#sheetTotal")).toContainText("100.00");

  if (testInfo.project.name === "mobile") {
    await expect(row).toHaveCSS("display", "grid");

    for (const selector of [
      ".sheet-date",
      ".sheet-amount",
      ".sheet-items",
      ".sheet-remove",
    ]) {
      const control = row.locator(selector);
      await expect(control).toBeVisible();

      const bounds = await control.boundingBox();
      expect(bounds.height).toBeGreaterThanOrEqual(44);
    }

    expect(await page.locator(".sheet-scroll").evaluate(
      element => element.scrollWidth <= element.clientWidth + 1
    )).toBe(true);

    expect(await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )).toBe(true);
  } else {
    await expect(row).toHaveCSS("display", "table-row");
  }

  // Adding and removing an empty row must preserve the batch.
  const initialRows = await page.locator("#sheetRows tr").count();

  await page.locator("#addSheetRow").click();
  await expect(page.locator("#sheetRows tr"))
    .toHaveCount(initialRows + 1);

  await page.locator("#sheetRows tr").last()
    .locator(".sheet-remove").click();

  await expect(page.locator("#sheetRows tr"))
    .toHaveCount(initialRows);

  await expect(page.locator("#sheetTotal")).toContainText("100.00");
  await expect(row.locator(".sheet-items")).toHaveValue(description);

  // Review must show the same amount, identity and description.
  await page.locator("#reviewSheet").click();
  await expect(page.locator("#sheetReview")).toBeVisible();
  await expect(page.locator("#sheetReview")).toContainText("100.00");
  await expect(page.locator("#sheetReview")).toContainText(description);
  await expect(page.locator("#sheetReview"))
    .toContainText("Worker " + suffix);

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

  // V2.1 pending transaction navigation protection
  if (testInfo.project.name === "mobile") {
    await expect(page.locator("#sheetForm"))
      .toHaveAttribute("data-pending", "true");

    const nav = page.locator("#mobileNav");

    for (const name of ["Home", "Balances", "Payments"]) {
      await nav.getByRole("button", {
        name, exact: true
      }).click();

      await expect(page.locator("#notice"))
        .toContainText("Resolve save status before leaving");

      await expect(page.locator("#sheetForm"))
        .toBeVisible();

      await expect(row.locator(".sheet-items"))
        .toHaveValue(description);

      await expect(row.locator(".sheet-items"))
        .toBeDisabled();

      await expect(nav.getByRole("button", {
        name: "Purchases", exact: true
      })).toHaveAttribute("aria-current", "page");
    }
  }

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

  // V2.1 weekly settlement acceptance checks
  await expect(page.locator(".settlement-page-head")).toBeVisible();
  await expect(page.locator(".settlement-editor")).toBeVisible();
  await expect(page.locator(".settlement-balance"))
    .toContainText("100.00");

  const paymentAmount = page.locator("#collectForm [name=amount]");

  await expect(paymentAmount).toHaveValue("100.00");
  await expect(paymentAmount).toHaveAttribute("max", "100.00");
  await expect(paymentAmount).toHaveAttribute("step", ".01");

  // Verify payment limits without submitting a transaction.
  await paymentAmount.fill("100.01");
  expect(await paymentAmount.evaluate(
    input => input.validity.rangeOverflow
  )).toBe(true);

  await paymentAmount.fill("0");
  expect(await paymentAmount.evaluate(
    input => input.validity.rangeUnderflow
  )).toBe(true);

  // Full payment shortcut must restore the exact remaining balance.
  await page.locator("#payFull").click();
  await expect(paymentAmount).toHaveValue("100.00");

  // Both existing payment methods must remain available.
  const paymentMethod = page.locator("#collectForm [name=method]");
  await paymentMethod.selectOption("CASH");
  await expect(paymentMethod).toHaveValue("CASH");
  await paymentMethod.selectOption("PAYROLL");
  await expect(paymentMethod).toHaveValue("PAYROLL");

  if (testInfo.project.name === "mobile") {
    await expect(page.locator(".settlement-filters"))
      .toHaveCSS("display", "grid");

    for (const selector of [
      "[name=amount]",
      "[name=method]",
      "[name=collectionDate]",
      "[name=reference]",
      "#payFull"
    ]) {
      const control = page.locator("#collectForm " + selector);
      await expect(control).toBeVisible();
      const bounds = await control.boundingBox();
      expect(bounds.height).toBeGreaterThanOrEqual(44);
    }

    expect(await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )).toBe(true);
  }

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

  // V2.1 buyer mobile navigation
  if (testInfo.project.name === "mobile") {
    const nav = page.locator("#mobileNav");

    await expect(nav.locator("button")).toHaveCount(2);

    await expect(nav.getByRole("button", {
      name: "Account", exact: true
    })).toHaveAttribute("aria-current", "page");

    await nav.getByRole("button", {
      name: "Profile", exact: true
    }).click();

    await expect(page.locator("#profileForm")).toBeVisible();

    await nav.getByRole("button", {
      name: "Account", exact: true
    }).click();

    await expect(page.locator("#view .metric"))
      .toContainText("70.00");

    await expect(nav.getByRole("button", {
      name: "Purchases", exact: true
    })).toHaveCount(0);
  }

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

  // V2.1 guard mobile navigation
  if (testInfo.project.name === "mobile") {
    const nav = page.locator("#mobileNav");

    await expect(nav.locator("button")).toHaveCount(2);

    await expect(nav.getByRole("button", {
      name: "Verify", exact: true
    })).toHaveAttribute("aria-current", "page");

    await nav.getByRole("button", {
      name: "Profile", exact: true
    }).click();

    await expect(page.locator("#profileForm")).toBeVisible();

    await nav.getByRole("button", {
      name: "Verify", exact: true
    }).click();

    await expect(page.locator("#lookup")).toBeVisible();

    await expect(nav.getByRole("button", {
      name: "Payments", exact: true
    })).toHaveCount(0);
  }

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


test("V2.1 cashier permissions and recovery navigation", async ({
  page,
  request,
}, testInfo) => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const username = "cashier-" + suffix;

  const login = await request.post("/api/login", {
    data: {
      username: "admin",
      password: "BrowserAdmin12345",
    },
  });

  expect(login.ok()).toBeTruthy();

  const created = await request.post("/api/users", {
    headers: {
      "Idempotency-Key": crypto.randomUUID(),
    },
    data: {
      name: "Cashier " + suffix,
      username,
      password: "CashierTemporary123",
      role: "CASHIER",
      creditLimitMinor: 0,
    },
  });

  expect(created.ok(), await created.text()).toBeTruthy();

  await page.goto("/");

  await page.locator("#loginForm [name=username]")
    .fill(username);

  await page.locator("#loginForm [name=password]")
    .fill("CashierTemporary123");

  await page.locator("#loginForm button").click();

  const passwordForm = page.locator("#requiredPasswordForm");

  await expect(passwordForm).toBeVisible();
  await expect(page.locator("#mobileNav")).toBeHidden();

  await passwordForm.locator("[name=currentPassword]")
    .fill("CashierTemporary123");

  await passwordForm.locator("[name=newPassword]")
    .fill("CashierPermanent123");

  await passwordForm.locator("[name=confirmPassword]")
    .fill("CashierPermanent123");

  await passwordForm.locator("button").click();

  await expect(page.locator("#dashboardContent"))
    .toBeVisible();

  const nav = page.locator("#nav");

  for (const tab of [
    "Dashboard",
    "Paper slips",
    "People & departments",
    "Debt monitor",
    "Collections",
    "Weekly report",
    "My profile",
  ]) {
    await expect(nav.locator(`[data-tab="${tab}"]`))
      .toHaveCount(1);
  }

  for (const tab of ["Accounts", "Corrections", "Audit"]) {
    await expect(nav.locator(`[data-tab="${tab}"]`))
      .toHaveCount(0);
  }

  const mobile = page.locator("#mobileNav");

  if (testInfo.project.name === "mobile") {
    await expect(mobile).toBeVisible();
    await expect(mobile.locator("button")).toHaveCount(4);

    for (const [name, tab] of [
      ["Purchases", "Paper slips"],
      ["Balances", "Debt monitor"],
      ["Payments", "Collections"],
      ["Home", "Dashboard"],
    ]) {
      const shortcut = mobile.getByRole("button", {
        name, exact: true,
      });

      await shortcut.click();

      await expect(shortcut)
        .toHaveAttribute("aria-current", "page");

      await expect(nav.locator(`[data-tab="${tab}"]`))
        .toHaveAttribute("aria-current", "page");

      await expect(page.locator("#view"))
        .toHaveAttribute("aria-busy", "false");
    }
  } else {
    await expect(mobile).toBeHidden();
  }

  // Verify the recovery event synchronizes navigation.
  await nav.locator('[data-tab="Paper slips"]')
    .evaluate(button => button.click());

  await expect(page.locator("#sheetForm")).toBeVisible();

  await page.evaluate(() => {
    window.dispatchEvent(
      new Event("canteen:recover-submission")
    );
  });

  await expect(page.locator("#dashboardContent"))
    .toBeVisible();

  await expect(nav.locator('[data-tab="Dashboard"]'))
    .toHaveAttribute("aria-current", "page");

  await expect(mobile.locator('[data-shortcut="Dashboard"]'))
    .toHaveAttribute("aria-current", "page");

  await expect(mobile.locator('[aria-current="page"]'))
    .toHaveCount(1);

  await expect(page.locator("#navToggle"))
    .toHaveText("Menu · Dashboard");
});

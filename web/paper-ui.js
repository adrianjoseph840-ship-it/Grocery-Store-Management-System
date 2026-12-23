import { request } from "./api.js";
import { sheetPage } from "./slip-sheet.js";
import { today, weekStart, dateRange } from "./date-ranges.js";
import { submitFinancial } from "./submission-recovery.js";

/** Screens for the paper-slip workflow. The API remains the source of all totals. */
const $ = (selector) => document.querySelector(selector);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
const pesos = (minor) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(
    (minor || 0) / 100,
  );
const centavos = (value) => Math.round(Number(value) * 100);
const fieldOptions = (fields) =>
  fields.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join("");
const metric = (label, value, note) =>
  `<div class="card paper-metric"><div class="eyebrow">${label}</div><div class="metric">${pesos(value)}</div><div class="muted">${note}</div></div>`;

export async function renderPaperPage(tab, view, notice, role) {
  let busy = false;
  const run = async (action) => {
    if (busy) return;
    busy = true;
    const navigation = [...document.querySelectorAll("#nav button, #mobileNav button")];
    navigation.forEach((button) => (button.disabled = true));
    try {
      await action();
    } catch (error) {
      notice(error.message, true);
    } finally {
      busy = false;
      navigation.forEach((button) => (button.disabled = false));
    }
  };
  if (tab === "Dashboard") return dashboard(view, notice);
  if (tab === "Paper slips") return sheetPage(view, notice, run);
  if (tab === "People & departments")
    return peoplePage(view, notice, run, role);
  if (tab === "Debt monitor") return debtMonitorPage(view, notice, run);
  if (tab === "Corrections") return correctionsPage(view, notice, run);
  if (tab === "Collections") return collectionsPage(view, notice, run);
  if (tab === "Weekly report") return reportPage(view, notice, run);
}

const periodControls = (id, day = today()) => {
  const { from, to } = dateRange("Week", day);
  return `<div class="card period-card"><div class="report-presets" role="group" aria-label="Reporting period">${["Day", "Week", "Last week", "Month", "Year"].map((p) => `<button type="button" class="secondary ${p === "Week" ? "selected-period" : ""}" data-period="${p}" aria-pressed="${p === "Week"}">${p}</button>`).join("")}<button type="button" class="secondary" data-period="Custom" aria-pressed="false">Custom</button></div><form id="${id}" class="inline"><label>From<input name="from" type="date" value="${from}" required></label><label>To<input name="to" type="date" value="${to}" required></label><button>Apply dates</button></form></div>`;
};
function bindPeriod(view, id, render, onError, loadReport = true) {
  const form = view.querySelector("#" + id);
  const buttons = [...view.querySelectorAll("[data-period]")];
  let version = 0;
  const selected = (p) =>
    buttons.forEach((b) => {
      b.classList.toggle("selected-period", b.dataset.period === p);
      b.setAttribute("aria-pressed", String(b.dataset.period === p));
    });
  const load = async () => {
    const requestVersion = ++version;
    const { from, to } = Object.fromEntries(new FormData(form));
    if (!from || !to || from > to) return onError("Choose a valid date range.");
    try {
      const report = loadReport
        ? await request(
            `/paper/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
          )
        : { from, to };
      if (form.isConnected && requestVersion === version) render(report);
    } catch (error) {
      if (form.isConnected && requestVersion === version)
        onError(error.message);
    }
  };
  buttons.forEach(
    (b) =>
      (b.onclick = () => {
        const period = b.dataset.period;
        selected(period);
        if (period === "Custom") {
          form.elements.from.focus();
          return;
        }
        const { from, to } = dateRange(period);
        form.elements.from.value = from;
        form.elements.to.value = to;
        return load();
      }),
  );
  form.oninput = () => selected("Custom");
  form.onsubmit = (event) => {
    event.preventDefault();
    return load();
  };
  return load();
}

async function dashboard(view, notice) {
  view.innerHTML = `<div class="page-head dashboard-head">
  <div>
    <div class="eyebrow">FINANCIAL OVERVIEW</div>
    <h1>Dashboard</h1>
    <p>Monitor purchases, payments and outstanding credit.</p>
  </div>
</div>
<section class="dashboard-actions" aria-label="Quick actions">
  <button type="button" data-go="Paper slips">
    <strong>Record purchases</strong>
    <small>Enter daily paper slips</small>
  </button>
  <button type="button" class="secondary" data-go="Collections">
    <strong>Weekly settlement</strong>
    <small>Record employee payments</small>
  </button>
  <button type="button" class="secondary" data-go="People &amp; departments">
    <strong>Employees</strong>
    <small>People and departments</small>
  </button>
  <button type="button" class="secondary" data-go="Weekly report">
    <strong>View reports</strong>
    <small>Review financial records</small>
  </button>
</section>
    ${periodControls("dashboardPeriod")}<div id="dashboardContent" aria-live="polite" class="loading-panel">Loading financial overview…</div>`;
  view
    .querySelectorAll("[data-go]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          document.querySelector(`#nav [data-tab="${b.dataset.go}"]`)?.click()),
    );
  await bindPeriod(
    view,
    "dashboardPeriod",
    (report) => {
      const max = Math.max(
        ...report.fields.map((f) => Math.abs(f.salesMinor)),
        1,
      );
      const chart = report.fields
        .map(
          (f) =>
            `<div class="field-line"><div class="field-label"><strong>${esc(f.name)}</strong><span>${pesos(f.salesMinor)}</span></div><div class="field-track"><div class="${f.salesMinor < 0 ? "negative" : ""}" style="width:${Math.round((Math.abs(f.salesMinor) / max) * 100)}%"></div></div></div>`,
        )
        .join("");
      view.querySelector("#dashboardContent").innerHTML =
        `<p class="period-caption">${esc(report.from)} – ${esc(report.to)}</p><div class="grid paper-kpis">${metric("Purchases", report.salesMinor, "Net purchases in selected dates")}${metric("Payments collected", report.collectedMinor, "Net receipts in selected dates")}${metric("Outstanding as of end date", report.outstandingMinor, "Includes earlier unpaid credit")}${metric("Payroll deductions", report.payrollMinor, "In selected dates")}</div><div class="two"><div class="card"><h2>Purchases by department</h2>${chart || '<p class="muted">No departments.</p>'}</div><div class="card"><h2>Department balances</h2><p class="muted">Outstanding credit as of ${esc(report.to)}</p>${report.fields
          .filter((f) => f.kind === "CREDIT")
          .map(
            (f) =>
              `<div class="row"><strong>${esc(f.name)}</strong><span class="debt-value ${f.outstandingMinor > 0 ? "has-debt" : ""}">${pesos(f.outstandingMinor)}</span></div>`,
          )
          .join(
            "",
          )}<div class="summary-line"><strong>Total outstanding</strong><strong>${pesos(report.outstandingMinor)}</strong></div></div></div>`;
      notice("");
    },
    (message) => {
      view.querySelector("#dashboardContent").textContent =
        "Could not load overview. Apply dates to retry.";
      notice(message, true);
    },
  );
}

async function slipsPage(view, notice, run) {
  const [fields, people, slips] = await Promise.all([
    request("/paper/fields"),
    request("/paper/people"),
    request("/paper/slips"),
  ]);
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">DAILY ENTRY</div><h1>Paper slips</h1><p>Enter the amount written on each slip. Credit slips are assigned to a person and department.</p></div></div>
    <div class="two"><div class="card"><h2>Record a slip</h2><form id="paperSlipForm"><label>Department<select name="fieldId" id="slipField">${fieldOptions(fields)}</select></label><div id="slipPersonWrap"><label>Person<select name="personId" id="slipPerson"></select></label></div><label>Slip amount (₱)<input name="amount" type="number" min=".01" step=".01" required></label><label>Exact date<input name="slipDate" type="date" value="${today()}" required></label><label>Paper reference (optional)<input name="reference" placeholder="e.g. slip number"></label><button class="full-width">Record slip</button></form><p class="muted">For Cash, no person is needed; it is counted as collected immediately.</p></div>
    <div class="card"><h2>Recent slips</h2><div class="paper-scroll">${slips.map((s) => `<div class="slip-row"><div><strong>${esc(s.person_name || "Cash sale")}</strong><div class="muted">${esc(s.field_name)} · ${esc(s.slip_date)} ${s.reference ? `· ${esc(s.reference)}` : ""}</div></div><div class="right"><strong>${pesos(s.amount_minor)}</strong><div class="muted">${s.person_id ? `${pesos(s.amount_minor - s.collected_minor)} open` : "Collected"}</div></div></div>`).join("") || '<div class="empty">No paper slips yet.</div>'}</div></div></div>`;
  const selected = () => fields.find((f) => f.id === $("#slipField").value);
  const updatePeople = () => {
    const selectedField = selected();
    $("#slipPersonWrap").hidden = selectedField.kind === "CASH";
    const matches = people.filter((p) => p.field_id === selectedField.id);
    $("#slipPerson").innerHTML = matches
      .map(
        (p) =>
          `<option value="${p.id}">${esc(p.name)}${p.employee_code ? ` (${esc(p.employee_code)})` : ""}</option>`,
      )
      .join("");
    if (!matches.length && selectedField.kind === "CREDIT")
      $("#slipPerson").innerHTML =
        '<option value="">Add a person under People & departments first</option>';
  };
  $("#slipField").onchange = updatePeople;
  updatePeople();
  $("#paperSlipForm").onsubmit = (event) => {
    event.preventDefault();
    run(async () => {
      const data = Object.fromEntries(new FormData(event.target));
      await request("/paper/slips", {
        method: "POST",
        body: JSON.stringify({
          fieldId: data.fieldId,
          personId: data.personId || null,
          amountMinor: centavos(data.amount),
          slipDate: data.slipDate,
          reference: data.reference,
        }),
      });
      await slipsPage(view, notice, run);
      notice("Paper slip recorded.");
    });
  };
}

async function peoplePage(view, notice, run, role) {
  const [fields, people] = await Promise.all([
    request("/paper/fields"),
    request("/paper/people"),
  ]);
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">ORGANIZATION</div><h1>People & departments</h1><p>Add workers here so their names can be selected when entering slips. Link a buyer account to publish their named slips and collections in their statement.</p></div></div>
    <div class="two"><div class="card"><h2>Register employee</h2><form id="addPaperPerson"><label>Full name<input name="name" required></label><label>Employee code (optional)<input name="employeeCode"></label><label>Department<select name="fieldId">${fieldOptions(fields.filter((f) => f.kind === "CREDIT"))}</select></label><button>Register employee</button></form></div>${role === "ADMIN" ? '<div class="card"><h2>Add a department</h2><p class="muted">The default departments are ready. Add another for a new payroll group.</p><form id="addPaperField"><label>Department name<input name="name" placeholder="e.g. Maintenance" required></label><button class="secondary">Add department</button></form></div>' : ""}</div>
    <details class="card"><summary>Quick balance lookup</summary><form id="workerDebtSearch" class="inline"><label>Worker name or employee code<input name="query" type="search" placeholder="Enter a worker name" autocomplete="off" required></label><button>Search</button></form><div id="workerDebtResults" class="worker-debt-results"></div></details>
    <div class="card"><h2>Employee directory</h2><p id="directoryCount" class="muted" role="status"></p><div class="inline"><label>Search employee<input id="directorySearch" type="search" placeholder="Name or employee code"></label><label>Department<select id="directoryDepartment"><option value="">All departments</option>${fieldOptions(fields.filter((f) => f.kind === "CREDIT"))}</select></label></div>${people.map((person) => `<div class="row" data-directory-field="${person.field_id}" data-directory-search="${esc((person.name + " " + (person.employee_code || "")).toLowerCase())}"><div><strong>${esc(person.name)}</strong><div class="muted">Current department: ${esc(person.field_name)}</div><div class="record-identity">${esc(person.employee_code ? "Code: " + person.employee_code : "No employee code")} · ID ${esc(person.id)}</div></div><div><span class="muted">Current outstanding</span><strong class="money employee-balance">${pesos(person.outstanding_minor)}</strong></div><div class="directory-actions"><button class="secondary" data-open-ledger="${person.id}">Ledger</button>${role === "ADMIN" && !person.buyer_id ? `<button type="button" class="secondary" data-link-buyer="${person.id}">Link buyer</button>` : ""}<button type="button" class="secondary" data-edit-person="${person.id}">Edit</button><button type="button" class="secondary danger" data-delete-person="${person.id}">Delete</button></div></div>`).join("") || '<div class="empty">No workers added yet.</div>'}</div>
    <div class="card"><h2>Department directory</h2><div class="field-directory">${fields.map((f) => `<div class="field-directory-item"><div><strong>${esc(f.name)}</strong><div class="muted">${f.kind === "CASH" ? "Immediate cash sales" : `${people.filter((p) => p.field_id === f.id).length} people`}</div></div><div class="directory-actions"><span class="pill">${f.kind === "CASH" ? "Cash" : "Payroll"}</span>${role === "ADMIN" && f.kind !== "CASH" ? `<button type="button" class="secondary" data-edit-field="${f.id}">Edit</button><button type="button" class="secondary danger" data-delete-field="${f.id}">Delete</button>` : ""}</div></div>`).join("")}</div></div>`;
  const filterDirectory = () => {
    const query = view
      .querySelector("#directorySearch")
      .value.trim()
      .toLowerCase();
    const dept = view.querySelector("#directoryDepartment").value;
    view
      .querySelectorAll("[data-directory-field]")
      .forEach(
        (row) =>
          (row.hidden = !(
            row.dataset.directorySearch.includes(query) &&
            (!dept || dept === row.dataset.directoryField)
          )),
      );
  };
  // Counts describe the same visible directory rows.
  const updateDirectory = () => {
    filterDirectory();
    const rows = [...view.querySelectorAll("[data-directory-field]")];
    view.querySelector("#directoryCount").textContent =
      rows.filter((row) => !row.hidden).length +
      " of " +
      rows.length +
      " employees";
  };
  view
    .querySelectorAll("[data-open-ledger]")
    .forEach(
      (button) =>
        (button.onclick = () =>
          run(() =>
            employeeLedgerPage(
              view,
              notice,
              run,
              button.dataset.openLedger,
              () => peoplePage(view, notice, run, role),
            ),
          )),
    );
  view.querySelector("#directorySearch").oninput = updateDirectory;
  view.querySelector("#directoryDepartment").onchange = updateDirectory;
  updateDirectory();
  view.querySelectorAll("[data-link-buyer]").forEach((button) => {
    button.onclick = () =>
      run(async () => {
        const accounts = (await request("/users")).filter(
          (u) => u.role === "BUYER",
        );
        const username = prompt("Buyer login username to link permanently:");
        if (!username) return;
        const buyer = accounts.find(
          (u) => u.username.toLowerCase() === username.trim().toLowerCase(),
        );
        if (!buyer) throw Error("Buyer account not found");
        if (
          !confirm(
            "Link this person permanently to " +
              buyer.name +
              "? Their slip history will appear in this account.",
          )
        )
          return;
        await request("/paper/people/" + button.dataset.linkBuyer + "/buyer", {
          method: "PUT",
          body: JSON.stringify({ buyerId: buyer.id }),
        });
        await peoplePage(view, notice, run, role);
      });
  });
  $("#workerDebtSearch").onsubmit = (event) => {
    event.preventDefault();
    const query = new FormData(event.target).get("query").trim().toLowerCase();
    const matches = people.filter((person) =>
      `${person.name} ${person.employee_code || ""}`
        .toLowerCase()
        .includes(query),
    );
    $("#workerDebtResults").innerHTML = matches.length
      ? matches
          .map(
            (person) =>
              `<div class="row"><div><strong>${esc(person.name)}</strong><div class="muted">${esc(person.field_name)}${person.employee_code ? ` · ${esc(person.employee_code)}` : ""}</div></div><div><span class="muted">Total</span><div class="worker-debt-amount">${pesos(person.outstanding_minor)}</div></div></div>`,
          )
          .join("")
      : '<div class="empty">No matching worker found.</div>';
  };
  view.querySelectorAll("[data-edit-person]").forEach((button) => {
    button.onclick = () => {
      const person = people.find(
        (item) => item.id === button.dataset.editPerson,
      );
      editEmployee(view, person, fields, notice, run, () =>
        peoplePage(view, notice, run, role),
      );
    };
  });
  view.querySelectorAll("[data-delete-person]").forEach((button) => {
    button.onclick = () => {
      const person = people.find(
        (item) => item.id === button.dataset.deletePerson,
      );
      if (
        !confirm(
          `Delete ${person.name}? Existing slips will remain in financial history.`,
        )
      )
        return;
      run(async () => {
        await request(`/paper/people/${person.id}`, { method: "DELETE" });
        await peoplePage(view, notice, run, role);
        notice("Worker deleted; existing slip history was preserved.");
      });
    };
  });
  view.querySelectorAll("[data-edit-field]").forEach((button) => {
    button.onclick = () => {
      const field = fields.find((item) => item.id === button.dataset.editField);
      const name = prompt("Department name:", field.name);
      if (name === null) return;
      run(async () => {
        await request(`/paper/fields/${field.id}`, {
          method: "PATCH",
          body: JSON.stringify({ name }),
        });
        await peoplePage(view, notice, run, role);
        notice("Field updated.");
      });
    };
  });
  view.querySelectorAll("[data-delete-field]").forEach((button) => {
    button.onclick = () => {
      const field = fields.find(
        (item) => item.id === button.dataset.deleteField,
      );
      if (!confirm(`Delete the ${field.name} field?`)) return;
      run(async () => {
        await request(`/paper/fields/${field.id}`, { method: "DELETE" });
        await peoplePage(view, notice, run, role);
        notice("Field deleted.");
      });
    };
  });
  $("#addPaperPerson").onsubmit = (event) => {
    event.preventDefault();
    run(async () => {
      const data = Object.fromEntries(new FormData(event.target));
      await request("/paper/people", {
        method: "POST",
        body: JSON.stringify(data),
      });
      await peoplePage(view, notice, run, role);
      notice("Person added to department.");
    });
  };
  if (role === "ADMIN")
    $("#addPaperField").onsubmit = (event) => {
      event.preventDefault();
      run(async () => {
        const data = Object.fromEntries(new FormData(event.target));
        await request("/paper/fields", {
          method: "POST",
          body: JSON.stringify(data),
        });
        await peoplePage(view, notice, run, role);
        notice("Department added.");
      });
    };
}

async function debtMonitorPage(view, notice, run) {
  const [people, fields] = await Promise.all([
    request("/paper/people"),
    request("/paper/fields"),
  ]);
  const sorted = [...people].sort(
    (a, b) =>
      b.outstanding_minor - a.outstanding_minor || a.name.localeCompare(b.name),
  );
  const total = people.reduce(
    (sum, person) => sum + person.outstanding_minor,
    0,
  );
  const debtors = people.filter(
    (person) => person.outstanding_minor > 0,
  ).length;
  view.innerHTML = `<div class="page-head"><div><div class="eyebrow">WORKER BALANCES</div><h1>Employee ledgers</h1><p>Search registered employees and review their outstanding balances and original paper slips.</p></div><span class="pill">${people.length} workers</span></div>
    <div class="grid paper-kpis">${metric("Total", total, "Across all registered workers")}<div class="card paper-metric"><div class="eyebrow">Workers with a total</div><div class="metric">${debtors}</div><div class="muted">${debtors} of ${people.length} workers</div></div></div>
    <div class="card"><form id="debtMonitorSearch" class="inline"><label>Search by name, employee code, or department<input id="debtMonitorQuery" name="query" type="search" placeholder="Start typing to locate a worker" autocomplete="off"></label><button type="submit">Search</button></form></div>
    <div class="card"><div class="table-wrap"><table><thead><tr><th>Worker</th><th>Employee code</th><th>Current department</th><th>Outstanding</th><th>Actions</th></tr></thead><tbody id="debtMonitorRows"></tbody></table></div></div><div id="debtRecordResults"></div>`;
  const draw = () => {
    const query = $("#debtMonitorQuery").value.trim().toLowerCase();
    const matches = sorted.filter((person) =>
      `${person.name} ${person.employee_code || ""} ${person.field_name}`
        .toLowerCase()
        .includes(query),
    );
    $("#debtMonitorRows").innerHTML = matches.length
      ? matches
          .map(
            (person) =>
              `<tr><td><strong>${esc(person.name)}</strong><div class="record-identity">ID ${esc(person.id)}</div></td><td>${esc(person.employee_code || "—")}</td><td>${esc(person.field_name)}</td><td class="debt-value ${person.outstanding_minor > 0 ? "has-debt" : ""}">${pesos(person.outstanding_minor)}</td><td><button type="button" class="secondary" data-monitor-ledger="${person.id}">View ledger</button><button type="button" class="secondary" data-monitor-edit="${person.id}">Edit</button></td></tr>`,
          )
          .join("")
      : '<tr><td colspan="5"><div class="empty">No matching worker found.</div></td></tr>';
    $("#debtRecordResults").innerHTML =
      '<div class="empty">Choose View ledger to see the original purchases, payments and corrections for one employee.</div>';
    view
      .querySelectorAll("[data-monitor-ledger]")
      .forEach(
        (button) =>
          (button.onclick = () =>
            run(() =>
              employeeLedgerPage(
                view,
                notice,
                run,
                button.dataset.monitorLedger,
                () => debtMonitorPage(view, notice, run),
              ),
            )),
      );
    view.querySelectorAll("[data-monitor-edit]").forEach((button) => {
      button.onclick = () => {
        const person = people.find(
          (item) => item.id === button.dataset.monitorEdit,
        );
        editEmployee(view, person, fields, notice, run, () =>
          debtMonitorPage(view, notice, run),
        );
      };
    });
  };
  $("#debtMonitorQuery").oninput = draw;
  $("#debtMonitorSearch").onsubmit = (event) => {
    event.preventDefault();
    draw();
  };
  draw();
}

function editEmployee(view, person, fields, notice, run, refresh) {
  const previousFocus = document.activeElement;
  view.querySelector("#employeeEditor")?.remove();
  const editor = document.createElement("section");
  editor.className = "card";
  editor.id = "employeeEditor";
  editor.innerHTML = `<h2>Edit employee</h2><p class="record-identity">ID ${esc(person.id)}</p><p>Changing the name or current department preserves original purchases, their recorded departments and permanent buyer link.</p><form id="employeeEditForm"><div class="inline"><label>Full name<input name="name" maxlength="120" value="${esc(person.name)}" required></label><label>Employee code<input name="employeeCode" value="${esc(person.employee_code || "")}"></label><label>Current department<select name="fieldId">${fields
    .filter((f) => f.kind === "CREDIT")
    .map(
      (f) =>
        `<option value="${esc(f.id)}" ${f.id === person.field_id ? "selected" : ""}>${esc(f.name)}</option>`,
    )
    .join(
      "",
    )}</select></label></div><div class="directory-actions"><button>Save employee</button><button type="button" class="secondary" id="cancelEmployeeEdit">Cancel</button></div></form>`;
  view.firstElementChild.after(editor);
  editor.querySelector("#cancelEmployeeEdit").onclick = () => {
    editor.remove();
    if (previousFocus?.isConnected) previousFocus.focus();
  };
  editor.querySelector("input").focus();
  editor.querySelector("form").onsubmit = (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    run(async () => {
      await request(`/paper/people/${person.id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      });
      await refresh();
      notice("Employee updated. Original financial history was retained.");
    });
  };
}

async function employeeLedgerPage(view, notice, run, personId, back) {
  const loading = document.createElement("div");
  loading.className = "loading-panel";
  loading.setAttribute("role", "status");
  loading.textContent = "Loading original purchases and collections…";
  view.replaceChildren(loading);
  let data;
  try {
    data = await request(
      `/paper/people/${encodeURIComponent(personId)}/ledger`,
    );
  } catch (error) {
    if (loading.isConnected) {
      loading.innerHTML =
        '<p>The employee ledger could not load.</p><button id="retryLedger" class="secondary">Retry ledger</button>';
      loading.querySelector("button").onclick = () =>
        run(() => employeeLedgerPage(view, notice, run, personId, back));
    }
    throw error;
  }
  if (!loading.isConnected) return;
  const { person, slips, collections } = data;
  const slipById = new Map(slips.map((s) => [s.id, s]));
  const events = [];
  for (const s of slips) {
    events.push({
      id: s.id,
      date: s.slip_date,
      type: "Purchase",
      amount: s.amount_minor,
      department: s.field_name,
      description: s.item_description,
      reference: s.reference,
    });
    if (s.void_date)
      events.push({
        id: s.id + ":void",
        date: s.void_date,
        type: "Purchase reversal",
        amount: -s.amount_minor,
        department: s.field_name,
        description: s.void_reason,
        reference: s.reference,
      });
  }
  for (const c of collections) {
    const original = slipById.get(c.slip_id);
    const reference = `${c.reference || ""}${c.reference ? " · " : ""}Purchase ${original?.slip_date || c.slip_id}`;
    events.push({
      id: c.id,
      date: c.collection_date,
      type: c.method === "PAYROLL" ? "Payroll collection" : "Cash collection",
      amount: -c.amount_minor,
      department: original?.field_name,
      reference,
    });
    if (c.void_date)
      events.push({
        id: c.id + ":void",
        date: c.void_date,
        type: "Collection reversal",
        amount: c.amount_minor,
        department: original?.field_name,
        description: c.void_reason,
        reference,
      });
  }
  events.sort(
    (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
  );
  view.innerHTML = `<div class="page-head"><div><h1>${esc(person.name)}</h1><p>Current department: ${esc(person.field_name)}</p><div class="record-identity">${esc(person.employee_code ? "Code: " + person.employee_code : "No employee code")} · ID ${esc(person.id)}</div></div><button class="secondary" id="backEmployeeLedger">Back to employees</button></div><div class="card"><p>Current outstanding balance</p><strong class="metric">${pesos(person.outstanding_minor)}</strong><p class="muted">All explicitly linked purchases for your staff account. Original purchase departments are shown below; they may differ from the employee's current department.</p></div><div class="card"><h2>Purchase and collection history</h2><p>Reversals appear as separate dated entries; original records remain visible.</p><div class="table-wrap" tabindex="0" role="region" aria-label="Employee financial history"><table><thead><tr><th>Business date</th><th>Entry</th><th>Original department</th><th>Description / reason</th><th>Reference</th><th class="money">Debt change</th></tr></thead><tbody>${events.map((e) => `<tr><td>${esc(e.date)}</td><td>${esc(e.type)}</td><td>${esc(e.department || "—")}</td><td class="description-text">${esc(e.description ?? "—")}</td><td>${esc(e.reference || "—")}</td><td class="money">${pesos(e.amount)}</td></tr>`).join("") || '<tr><td colspan="6"><div class="empty">No purchases or collections linked to this employee.</div></td></tr>'}</tbody></table></div></div>`;
  view.querySelector("#backEmployeeLedger").onclick = () => run(back);
  const heading = view.querySelector("h1");
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

async function collectionsPage(view, notice, run) {
  const slips = (await request("/paper/slips")).filter(
    (s) => s.field_kind === "CREDIT",
  );
  const end = today();
  const start = weekStart(end);
  let settlementRange = dateRange("Week", end);
  const remaining = (s) => s.amount_minor - s.collected_minor;
  const sum = (rows) => rows.reduce((total, s) => total + remaining(s), 0);
  const overall = new Map();
  for (const slip of slips) {
    const key = slip.person_id || slip.id;
    overall.set(key, (overall.get(key) || 0) + remaining(slip));
  }
  view.innerHTML = `<div class="page-head settlement-page-head"><div><div class="eyebrow">PAYMENT MANAGEMENT</div><h1>Weekly settlement</h1><p>Current balances. Purchases this week: ${esc(start)} through ${esc(end)}. Payments may be recorded on any day.</p></div></div>${periodControls("settlementPeriod", end)}<label class="settlement-date-toggle"><input id="settlementUseDates" type="checkbox">Filter by purchase dates (leave off to include carried-forward debt)</label><div class="grid paper-kpis" id="settlementTotals"></div><div class="card settlement-workspace"><h2>Find outstanding purchases</h2><div class="inline settlement-filters"><label>Search employee or item<input id="settlementSearch" type="search" placeholder="Name, employee code or item" autocomplete="off"></label><label>Purchase department<select id="settlementDepartment"><option value="">All departments</option>${[...new Map(slips.map((s) => [s.field_id, s.field_name]))].map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join("")}</select></label><label>Payment status<select id="settlementStatus"><option value="OPEN">Unpaid and partially paid</option><option value="ALL">All active slips</option><option value="PAID">Fully paid</option><option value="PARTIAL">Partially paid</option></select></label></div><p id="settlementCount" role="status"></p><div id="collectionRows"></div><p class="muted">Filtered subtotals reflect the visible slips. Overall employee balances include all active slips, including future-dated purchases. Free-text slips remain unassigned. Reversed records are available in correction history. Use Financial reports for historical as-of balances.</p></div><div id="collectionEditor"></div>`;
  const filterSettlement = () => {
    const query = view
      .querySelector("#settlementSearch")
      .value.trim()
      .toLowerCase();
    const dept = view.querySelector("#settlementDepartment").value;
    const status = view.querySelector("#settlementStatus").value;
    const visible = slips.filter((s) => {
      const matches =
        [
          s.display_name,
          s.current_person_name,
          s.employee_code,
          s.field_name,
          s.item_description,
          s.slip_date,
          s.person_id,
        ]
          .join(" ")
          .toLowerCase()
          .includes(query) &&
        (!dept || s.field_id === dept);
      const inRange =
        !view.querySelector("#settlementUseDates").checked ||
        (s.slip_date >= settlementRange.from &&
          s.slip_date <= settlementRange.to);
      return (
        matches &&
        inRange &&
        (status === "ALL" ||
          (status === "PAID"
            ? remaining(s) === 0
            : status === "PARTIAL"
              ? s.collected_minor > 0 && remaining(s) > 0
              : remaining(s) > 0))
      );
    });
    const earlier = visible.filter((s) => s.slip_date < start);
    const current = visible.filter(
      (s) => s.slip_date >= start && s.slip_date <= end,
    );
    const later = visible.filter((s) => s.slip_date > end);
    view.querySelector("#settlementTotals").innerHTML =
      metric(
        "Earlier purchases unpaid",
        sum(earlier),
        "Visible purchases before this Monday",
      ) +
      metric(
        "This week's purchases unpaid",
        sum(current),
        "Visible purchases Monday through today",
      ) +
      metric(
        "Future-dated purchases unpaid",
        sum(later),
        "Visible purchases after today",
      ) +
      metric(
        "Total currently outstanding",
        sum(visible),
        "Filtered subtotal, including future-dated purchases",
      );
    view.querySelector("#settlementCount").textContent =
      visible.length +
      " matching active slip(s) · " +
      visible.filter((s) => remaining(s) === 0).length +
      " fully paid · " +
      visible.filter((s) => s.collected_minor > 0 && remaining(s) > 0).length +
      " partially paid";
    const groups = new Map();
    for (const slip of visible) {
      const key = slip.person_id || slip.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(slip);
    }
    view.querySelector("#collectionRows").innerHTML =
      [...groups]
        .map(
          ([key, group]) =>
            `<section class="settlement-group"><div class="settlement-heading"><div><strong>${esc(group[0].current_person_name || group[0].display_name || "Unnamed slip")}</strong><div class="muted">${group[0].person_id ? (group[0].employee_code ? "Code: " + esc(group[0].employee_code) + " · " : "") + "Employee ID: " + esc(group[0].person_id) : "Unassigned handwritten slip"}</div></div><div>Filtered subtotal: ${pesos(sum(group))}<br>${group[0].person_id ? "Overall employee balance" : "Slip balance"}: ${pesos(overall.get(key))}</div></div>${group
              .sort((a, b) => a.slip_date.localeCompare(b.slip_date))
              .map(
                (s) =>
                  `<div class="slip-row"><div><strong>${esc(s.slip_date)}</strong><div class="muted">${esc(s.field_name)} · ${s.slip_date < start ? "Earlier purchase" : s.slip_date > end ? "Future-dated purchase" : "This week's purchase"} · ${remaining(s) === 0 ? "Fully paid" : s.collected_minor > 0 ? "Partially paid" : "Unpaid"}</div><div>${esc(s.item_description ?? "")}</div><div class="settlement-slip-amounts"><div><small>Original</small><strong>${pesos(s.amount_minor)}</strong></div><div><small>Collected</small><strong>${pesos(s.collected_minor)}</strong></div><div class="settlement-remaining"><small>Remaining</small><strong>${pesos(remaining(s))}</strong></div></div></div>${remaining(s) > 0 ? `<button class="secondary" data-collect="${esc(s.id)}">Collect</button>` : ""}</div>`,
              )
              .join("")}</section>`,
        )
        .join("") || '<div class="empty">No matching slips.</div>';
    bindCollectionButtons();
  };
  view.querySelector("#settlementSearch").oninput = filterSettlement;
  view.querySelector("#settlementDepartment").onchange = filterSettlement;
  view.querySelector("#settlementStatus").onchange = filterSettlement;
  view.querySelector("#settlementUseDates").onchange = filterSettlement;
  const bindCollectionButtons = () => {
    view.querySelectorAll("[data-collect]").forEach(
      (button) =>
        (button.onclick = () => {
          if (view.querySelector("#collectForm[data-pending=true]"))
            return notice(
              "Resolve the pending collection by retrying it first.",
              true,
            );
          const slip = slips.find((s) => s.id === button.dataset.collect);
          $("#collectionEditor").innerHTML =
            `<div class="card settlement-editor"><div class="eyebrow">RECORD PAYMENT</div><h2>Collect from ${esc(slip.display_name || "Unnamed slip")}</h2><p class="record-identity">${slip.person_id ? "Employee ID: " + esc(slip.person_id) : "Unassigned handwritten slip"} · Original purchase ${esc(slip.slip_date)} · ${esc(slip.field_name)}</p><div class="settlement-balance"><span>Remaining on this slip</span><strong>${pesos(slip.amount_minor - slip.collected_minor)}</strong></div><form id="collectForm"><label class="settlement-amount">Amount (₱)<input name="amount" type="number" min=".01" max="${((slip.amount_minor - slip.collected_minor) / 100).toFixed(2)}" step=".01" value="${((slip.amount_minor - slip.collected_minor) / 100).toFixed(2)}" required></label><label>Method<select name="method"><option value="PAYROLL">Payroll deduction</option><option value="CASH">Cash payment</option></select></label><label>Collection date<input name="collectionDate" type="date" value="${today()}" required></label><label>Reference (optional)<input name="reference" placeholder="Payroll batch or receipt"></label><div class="directory-actions"><button>Record collection</button><button id="payFull" type="button" class="secondary">Use full remaining amount</button></div><p class="muted">A smaller amount records a partial payment against this original slip.</p></form><button id="resolveCollection" type="button" class="secondary" hidden>Resolve save status</button></div>`;
          $("#collectionEditor").scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
          $("#payFull").onclick = () => {
            const input = $('#collectForm [name="amount"]');
            input.value = (
              (slip.amount_minor - slip.collected_minor) /
              100
            ).toFixed(2);
            input.focus();
          };
          $("#resolveCollection").onclick = () =>
            window.dispatchEvent(new CustomEvent("canteen:recover-submission"));
          $('#collectForm [name="amount"]').focus();
          let pendingCollection;
          $("#collectForm").onsubmit = (event) => {
            event.preventDefault();
            run(async () => {
              const form = event.target;
              const data = Object.fromEntries(new FormData(form));
              const payload =
                pendingCollection?.payload ||
                JSON.stringify({
                  slipId: slip.id,
                  amountMinor: centavos(data.amount),
                  method: data.method,
                  collectionDate: data.collectionDate,
                  reference: data.reference,
                });
              if (pendingCollection && pendingCollection.payload !== payload)
                throw Error(
                  "Retry the exact pending collection before making changes.",
                );
              const retrying = Boolean(pendingCollection);
              if (!pendingCollection) {
                const data = JSON.parse(payload);
                if (
                  !confirm(
                    `Record ${pesos(data.amountMinor)} by ${data.method === "CASH" ? "cash" : "payroll"} on ${data.collectionDate} against the ${slip.slip_date} purchase?`,
                  )
                )
                  return;
                pendingCollection = { payload, key: crypto.randomUUID() };
              }
              const button = event.target.querySelector("button");
              if (button.disabled) return;
              button.disabled = true;
              $("#payFull").disabled = true;
              form.dataset.pending = "true";
              form
                .querySelectorAll("input,select")
                .forEach((el) => (el.disabled = true));
              try {
                await submitFinancial(
                  "COLLECTION",
                  payload,
                  pendingCollection.key,
                );
              } catch (error) {
                if (error.cancelled || (!retrying && error.confirmedFailure)) {
                  pendingCollection = null;
                  $("#payFull").disabled = false;
                  button.textContent = "Record collection";
                  $("#resolveCollection").hidden = true;
                  form.dataset.pending = "false";
                  form
                    .querySelectorAll("input,select")
                    .forEach((el) => (el.disabled = false));
                } else {
                  button.textContent = "Retry same collection";
                  $("#resolveCollection").hidden = false;
                }
                button.disabled = false;
                throw error;
              }
              form.dataset.pending = "false";
              pendingCollection = null;
              button.textContent = "Recorded";
              try {
                await collectionsPage(view, notice, run);
                notice("Collection recorded.");
              } catch {
                notice(
                  "Collection recorded. Reopen Weekly settlement to refresh balances.",
                );
                view
                  .querySelectorAll("[data-collect]")
                  .forEach((el) => (el.disabled = true));
              }
            });
          };
        }),
    );
  };
  await bindPeriod(
    view,
    "settlementPeriod",
    (range) => {
      settlementRange = range;
      filterSettlement();
    },
    (message) => notice(message, true),
    false,
  );
}

async function reportPage(view, notice, run) {
  view.innerHTML = `<div class="page-head"><div><h1>Financial reports</h1><p>Review purchases, collections and balances for any reporting period.</p></div></div>${periodControls("paperReportForm")}<div id="paperReportResult" aria-live="polite">Loading report…</div>`;
  await bindPeriod(
    view,
    "paperReportForm",
    (r) => {
      view.querySelector("#paperReportResult").innerHTML =
        `<p class="period-caption">${esc(r.from)} – ${esc(r.to)}</p><div class="grid paper-kpis">${metric("Purchases", r.salesMinor, "In selected period")}${metric("Collected", r.collectedMinor, "In selected period")}${metric("Cash", r.cashMinor, "Cash slips and payments")}${metric("Payroll", r.payrollMinor, "Deductions received")}</div><div class="card"><div class="page-head"><h2>Department breakdown</h2><button type="button" class="secondary" id="exportReport">Download CSV</button></div><div class="table-wrap"><table><thead><tr><th>Department</th><th>Purchases</th><th>Collected</th><th>Outstanding as of ${esc(r.to)}</th></tr></thead><tbody>${r.fields.map((f) => `<tr><td>${esc(f.name)}</td><td>${pesos(f.salesMinor)}</td><td>${pesos(f.collectedMinor)}</td><td>${pesos(f.outstandingMinor)}</td></tr>`).join("")}</tbody></table></div></div>`;
      notice("");
      view.querySelector("#exportReport").onclick = () =>
        run(async () => {
          const quote = (value) =>
            '"' + String(value).replaceAll('"', '""') + '"';
          const rows = [
            [
              "Department",
              "Sales centavos",
              "Collected centavos",
              "Outstanding centavos",
            ],
            ...r.fields.map((f) => [
              f.name,
              f.salesMinor,
              f.collectedMinor,
              f.outstandingMinor,
            ]),
          ];
          const content = rows
            .map((row) =>
              row
                .map((value) =>
                  quote(
                    typeof value === "string" && /^[=+@-]/.test(value)
                      ? "'" + value
                      : value,
                  ),
                )
                .join(","),
            )
            .join("\r\n");
          const url = URL.createObjectURL(
            new Blob([content], { type: "text/csv;charset=utf-8" }),
          );
          const link = document.createElement("a");
          link.href = url;
          link.download = "canteen-report-" + r.from + "-" + r.to + ".csv";
          link.click();
          URL.revokeObjectURL(url);
        });
    },
    (message) => {
      view.querySelector("#paperReportResult").textContent =
        "Could not load report. Apply dates to retry.";
      notice(message, true);
    },
  );
}

async function correctionsPage(view, notice, run) {
  const history = await request("/paper/history");
  const reversed = new Set(history.voids.map((v) => v.record_id));
  const records = [
    ...history.slips.map((r) => ({ ...r, type: "SLIP", date: r.slip_date })),
    ...history.collections.map((r) => ({
      ...r,
      type: "COLLECTION",
      date: r.collection_date,
    })),
  ];
  view.innerHTML =
    "<h1>Corrections</h1><p>Reverse an incorrect entry, then record its replacement. Reverse collections before reversing a paid slip. Original records remain in the audit history.</p>" +
    records
      .map(
        (r) =>
          `<div class="card"><strong>${esc(r.type)} · ${pesos(r.amount_minor)}</strong><p>${esc(r.date)} · ${esc(r.reference || r.person_name || r.id)}</p><div class="description-text">${esc(r.item_description ?? "")}</div>${reversed.has(r.id) ? '<span class="pill">Reversed</span>' : `<button data-correct="${r.id}">Reverse entry</button>`}</div>`,
      )
      .join("");
  view.querySelectorAll("[data-correct]").forEach(
    (button) =>
      (button.onclick = () =>
        run(async () => {
          const record = records.find((r) => r.id === button.dataset.correct);
          const reason = prompt("Reason for correction:");
          if (!reason) return;
          const voidDate = prompt("Correction date (YYYY-MM-DD):", today());
          if (!voidDate) return;
          if (
            !confirm(
              "Reverse this " +
                record.type.toLowerCase() +
                " for " +
                pesos(record.amount_minor) +
                "?",
            )
          )
            return;
          await request("/paper/void", {
            method: "POST",
            body: JSON.stringify({
              id: record.id,
              type: record.type,
              reason,
              voidDate,
            }),
          });
          await correctionsPage(view, notice, run);
          notice("Reversal recorded.");
        })),
  );
}

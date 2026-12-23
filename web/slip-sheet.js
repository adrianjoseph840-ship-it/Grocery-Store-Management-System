import { request } from "./api.js";
import { today } from "./date-ranges.js";
import { submitFinancial } from "./submission-recovery.js";

/** Spreadsheet-style paper transcription. Totals and financial posting remain server-owned. */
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
const amountInCentavos = (value) => {
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
};

export async function sheetPage(view, notice, run, preferredField = "") {
  const [fields, people, slips] = await Promise.all([
    request("/paper/fields"),
    request("/paper/people"),
    request("/paper/slips"),
  ]);
  let fieldId = fields.some((f) => f.id === preferredField)
    ? preferredField
    : fields[0]?.id;
  // Keep the existing roster of fixed people; extra rows may select a registered
  // person again (multiple paper slips), enter a free-text name, or remain unnamed.
  const selectedField = () => fields.find((field) => field.id === fieldId);
  const matchingPeople = () =>
    people.filter((person) => person.field_id === fieldId);
  const row = (person = null) => {
    const initialDate = today();
    const choices = (person ? [] : matchingPeople())
      .map(
        (p) =>
          `<option value="${esc(p.id)}">${esc(p.name)}${p.employee_code ? ` (${esc(p.employee_code)})` : ` · ID ${esc(p.id)}`}</option>`,
      )
      .join("");
    return `<tr class="sheet-entry" data-person-id="${esc(person?.id || "")}" data-initial-date="${initialDate}">
      <td class="row-number"></td>
      <td class="sheet-person-name" data-label="Employee / name">${person ? `<strong>${esc(person.name)}</strong><small class="record-identity">${esc(person.employee_code || person.id)}</small>` : `<select class="sheet-person" aria-label="Employee"><option value="">Unnamed slip</option>${selectedField()?.kind === "CASH" ? "" : choices}<option value="__manual__">Other / handwritten name</option></select><div class="sheet-manual-wrap" hidden><input class="sheet-manual-name" aria-label="Handwritten name" placeholder="Name on paper" maxlength="120" disabled></div>`}</td>
      <td data-label="Purchase date"><input class="sheet-date" aria-label="Slip date" type="date" value="${initialDate}"></td>
      <td data-label="Amount (PHP)"><input class="sheet-amount" aria-label="Slip amount in pesos" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00"></td>
      <td data-label="Purchased items (optional)"><input class="sheet-items" aria-label="Purchased items (optional)" maxlength="500" placeholder="e.g. Rice, chicken, juice"></td>
      <td class="sheet-remove-cell"><button type="button" class="sheet-remove secondary" aria-label="Remove row">×</button></td>
    </tr>`;
  };

  view.innerHTML = `<div class="page-head"><div><h1>Paper slip sheet</h1><p>Encode the paper slips for one department at a time.</p></div></div>
    <div class="card"><form id="sheetForm" aria-describedby="sheetHelp"><p id="sheetHelp" class="muted">Choose the employee, then the original date and total. Enter moves through date, amount and optional description. Tab moves between controls. Up to 100 purchases per batch.</p><label>Department<select id="sheetFixedField" aria-label="Department">${fields.map((field) => `<option value="${esc(field.id)}" ${field.id === fieldId ? "selected" : ""}>${esc(field.name)}</option>`).join("")}</select></label><p class="muted">Enter the exact amount and date from the paper. Purchased items are optional. Add a row for another slip or a name not yet in the directory.</p><div class="inline roster-tools"><label>Find employee<input id="sheetEmployeeSearch" type="search" placeholder="Name or employee code"></label><label>Employee<select id="sheetEmployeePick"></select></label><button class="secondary" id="addEmployeeRow" type="button">Add employee row</button></div><p id="rosterHint" class="muted"></p><div class="table-wrap sheet-scroll" tabindex="0" role="region" aria-label="Purchase entry rows"><table class="sheet-table"><thead><tr><th>#</th><th>Employee / name</th><th>Purchase date</th><th>Amount (₱)</th><th>Purchased items (optional)</th><th></th></tr></thead><tbody id="sheetRows"></tbody></table></div>
      <div class="sheet-actions"><button id="addSheetRow" type="button" class="secondary">+ Add row</button><div class="sheet-total"><span id="sheetCount" role="status" aria-live="polite">0 slips</span><strong id="sheetTotal">${pesos(0)}</strong></div><button id="reviewSheet" type="button" class="secondary">Review batch</button><button id="saveSheet" type="submit">Save all slips</button></div><p id="sheetError" class="error" role="alert"></p><p id="sheetRetryNote" class="muted" hidden></p><div id="sheetReview" hidden></div></form><button id="resolveSheet" type="button" class="secondary" hidden>Resolve save status</button></div>
    <div class="card"><h2>Recently saved slips</h2><div class="table-wrap"><table class="mobile-slip-history"><thead><tr><th>Purchase date</th><th>Department</th><th>Name</th><th>Purchased items</th><th>Amount</th></tr></thead><tbody>${slips.map((slip) => `<tr><td data-label="Purchase date">${esc(slip.slip_date)}</td><td data-label="Department">${esc(slip.field_name)}</td><td data-label="Employee / name">${esc(slip.display_name || "—")}${!slip.person_id && slip.field_kind === "CREDIT" ? " (unassigned)" : ""}</td><td class="slip-item-text" data-label="Purchased items">${esc(slip.item_description || "—")}</td><td data-label="Amount">${pesos(slip.amount_minor)}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">No slips saved yet.</td></tr>'}</tbody></table></div></div>`;

  const sheetForm = $("#sheetForm");
  const sheetRows = $("#sheetRows");
  const saveButton = $("#saveSheet");
  const retryNote = $("#sheetRetryNote");
  let pendingSubmission;
  let posting = false;
  let saved = false;
  const isDirty = (entry) =>
    Boolean(
      entry.querySelector(".sheet-amount").value ||
      entry.querySelector(".sheet-items").value ||
      entry.querySelector(".sheet-person")?.value ||
      entry.querySelector(".sheet-manual-name")?.value.trim() ||
      entry.querySelector(".sheet-date").value !== entry.dataset.initialDate,
    );
  const hasDraft = () => [...sheetRows.children].some(isDirty);
  const beforeUnload = (event) => {
    if (!sheetForm.isConnected || !(pendingSubmission || hasDraft())) return;
    event.preventDefault();
    event.returnValue = "";
  };
  const enableUnloadGuard = () => {
    window.removeEventListener("beforeunload", beforeUnload);
    if (pendingSubmission || hasDraft())
      window.addEventListener("beforeunload", beforeUnload);
  };
  const syncManualInput = (entry) => {
    const select = entry.querySelector(".sheet-person");
    const input = entry.querySelector(".sheet-manual-name");
    if (!input) return;
    const show = select.value === "__manual__";
    input.closest(".sheet-manual-wrap").hidden = !show;
    input.disabled = !show;
    if (!show) input.value = "";
  };
  const renumber = () =>
    sheetRows.querySelectorAll(".row-number").forEach((cell, index) => {
      cell.textContent = index + 1;
    });
  const updateTotal = () => {
    const values = [...sheetRows.querySelectorAll(".sheet-amount")].map(
      (input) => amountInCentavos(input.value),
    );
    const count = values.filter((value) => value > 0).length;
    $("#sheetCount").textContent = `${count} slip${count === 1 ? "" : "s"}`;
    $("#sheetTotal").textContent = pesos(
      values.reduce(
        (sum, value) =>
          sum + (Number.isSafeInteger(value) && value > 0 ? value : 0),
        0,
      ),
    );
    sheetForm.dataset.dirty = String(hasDraft());
    enableUnloadGuard();
  };
  const updateEmployeePicker = () => {
    const query = $("#sheetEmployeeSearch").value.trim().toLowerCase();
    const matches = matchingPeople().filter((p) =>
      (p.name + " " + (p.employee_code || "") + " " + p.id)
        .toLowerCase()
        .includes(query),
    );
    $("#sheetEmployeePick").innerHTML =
      '<option value="">Choose an employee</option>' +
      matches
        .slice(0, 100)
        .map(
          (p) =>
            `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.employee_code || p.id)}</option>`,
        )
        .join("");
    $("#addEmployeeRow").disabled =
      !matches.length || selectedField()?.kind === "CASH";
    $("#rosterHint").textContent =
      selectedField()?.kind === "CASH"
        ? "Cash purchases are collected immediately. Employee selection is not required."
        : `${matchingPeople().length} employees in this department. ${matches.length > 100 ? "Showing the first 100 matches; narrow your search." : ""}${matchingPeople().length > 40 ? " Use search and Add employee row for this roster." : " Fixed employee rows are ready below."}`;
  };
  $("#sheetEmployeeSearch").oninput = updateEmployeePicker;
  $("#sheetEmployeeSearch").onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      $("#sheetEmployeePick").focus();
    }
  };
  $("#addEmployeeRow").onclick = () => {
    if (pendingSubmission) return;
    const person = matchingPeople().find(
      (p) => p.id === $("#sheetEmployeePick").value,
    );
    if (!person) return notice("Choose an employee to add.", true);
    sheetRows.insertAdjacentHTML("beforeend", row(person));
    renumber();
    updateTotal();
    sheetRows.lastElementChild.querySelector(".sheet-date").focus();
  };
  $("#resolveSheet").onclick = () => {
    window.removeEventListener("beforeunload", beforeUnload);
    window.dispatchEvent(new CustomEvent("canteen:recover-submission"));
  };
  const fillWorkerRows = () => {
    sheetRows.innerHTML =
      (selectedField()?.kind === "CASH" || matchingPeople().length > 40
        ? ""
        : matchingPeople()
            .map((person) => row(person))
            .join("")) + row();
    renumber();
    updateTotal();
    updateEmployeePicker();
  };
  $("#sheetFixedField").onchange = (event) => {
    if (
      hasDraft() &&
      !confirm("Discard the unsaved rows and change department?")
    ) {
      event.target.value = fieldId;
      return;
    }
    fieldId = event.target.value;
    $("#sheetEmployeeSearch").value = "";
    fillWorkerRows();
    sheetRows.querySelector(".sheet-date")?.focus();
  };
  fillWorkerRows();
  sheetRows.oninput = () => {
    $("#sheetError").textContent = "";
    $("#sheetReview").hidden = true;
    updateTotal();
  };
  sheetRows.onkeydown = (event) => {
    if (
      event.key !== "Enter" ||
      pendingSubmission ||
      !event.target.matches(
        ".sheet-date,.sheet-amount,.sheet-items,.sheet-manual-name",
      )
    )
      return;
    event.preventDefault();
    const entry = event.target.closest("tr");
    const controls = [...entry.querySelectorAll("input:not(:disabled)")];
    const next = controls[controls.indexOf(event.target) + 1];
    if (next) next.focus();
    else {
      if (!entry.nextElementSibling) $("#addSheetRow").click();
      const nextEntry = entry.nextElementSibling;
      (
        nextEntry?.querySelector(".sheet-person") ||
        nextEntry?.querySelector(".sheet-date")
      )?.focus();
    }
  };
  sheetRows.onchange = (event) => {
    if (event.target.matches(".sheet-person")) {
      syncManualInput(event.target.closest("tr"));
      if (event.target.value === "__manual__")
        event.target.closest("tr").querySelector(".sheet-manual-name").focus();
    }
    updateTotal();
  };
  sheetRows.onclick = (event) => {
    if (pendingSubmission || !event.target.closest(".sheet-remove")) return;
    const entry = event.target.closest("tr");
    if (isDirty(entry) && !confirm("Remove this unsaved slip?")) return;
    entry.remove();
    if (!sheetRows.children.length)
      sheetRows.insertAdjacentHTML("beforeend", row());
    renumber();
    updateTotal();
  };
  $("#addSheetRow").onclick = () => {
    if (pendingSubmission) return;
    sheetRows.insertAdjacentHTML("beforeend", row());
    renumber();
    sheetRows.lastElementChild.querySelector(".sheet-person")?.focus();
  };
  const setLocked = (locked) => {
    sheetForm.dataset.pending = String(locked);
    sheetForm.querySelectorAll("input,select,button").forEach((control) => {
      if (control !== saveButton) control.disabled = locked;
    });
    if (!locked) sheetRows.querySelectorAll("tr").forEach(syncManualInput);
    enableUnloadGuard();
  };
  const buildPayload = () => {
    const slipsToSave = [...sheetRows.querySelectorAll("tr")]
      .map((entry, index) => {
        const choice = entry.querySelector(".sheet-person")?.value || "";
        const name =
          choice === "__manual__"
            ? entry.querySelector(".sheet-manual-name").value.trim()
            : "";
        const personId =
          entry.dataset.personId || (choice !== "__manual__" ? choice : "");
        const value = entry.querySelector(".sheet-amount").value.trim();
        const itemDescription = entry.querySelector(".sheet-items").value;
        const slipDate = entry.querySelector(".sheet-date").value;
        if (!value) {
          if (
            itemDescription ||
            choice ||
            slipDate !== entry.dataset.initialDate
          )
            throw new Error(
              `Row ${index + 1}: enter an amount or clear the row.`,
            );
          return null;
        }
        const amountMinor = amountInCentavos(value);
        if (
          !Number.isSafeInteger(amountMinor) ||
          amountMinor <= 0 ||
          amountMinor > 2147483647
        )
          throw new Error(
            `Row ${index + 1}: enter a positive amount (up to ₱21,474,836.47) with at most two decimal places.`,
          );
        if (!slipDate)
          throw new Error(`Row ${index + 1}: choose a purchase date.`);
        if (choice === "__manual__" && !name)
          throw new Error(
            `Row ${index + 1}: enter the handwritten name or select Unnamed slip.`,
          );
        return {
          fieldId,
          personId: personId || null,
          ...(name ? { name } : {}),
          amountMinor,
          slipDate,
          ...(itemDescription ? { itemDescription } : {}),
        };
      })
      .filter(Boolean);
    if (!slipsToSave.length) throw new Error("Enter at least one slip amount.");
    if (slipsToSave.length > 100)
      throw new Error("Save at most 100 slips at a time.");
    return {
      count: slipsToSave.length,
      total: slipsToSave.reduce((sum, slip) => sum + slip.amountMinor, 0),
      payload: JSON.stringify({ slips: slipsToSave }),
      key: crypto.randomUUID(),
    };
  };

  const showValidation = (error) => {
    $("#sheetError").textContent = error.message;
    const match = error.message.match(/^Row (\d+):/);
    if (match) {
      const entry = sheetRows.children[Number(match[1]) - 1];
      entry
        ?.querySelector(
          error.message.includes("date") ? ".sheet-date" : ".sheet-amount",
        )
        ?.focus();
    }
  };
  $("#reviewSheet").onclick = () => {
    try {
      const submission = buildPayload();
      const entries = JSON.parse(submission.payload).slips;
      $("#sheetReview").innerHTML =
        `<h2>Review ${submission.count} purchase${submission.count === 1 ? "" : "s"} · ${pesos(submission.total)}</h2><div class="table-wrap" tabindex="0" role="region" aria-label="Batch review"><table class="mobile-batch-review"><thead><tr><th>Employee / name</th><th>Purchase date</th><th>Amount</th><th>Optional description</th></tr></thead><tbody>${entries.map((e) => `<tr><td data-label="Employee / name">${esc(people.find((p) => p.id === e.personId)?.name || e.name || "Unassigned slip")}<div class="record-identity">${esc(e.personId || "Unassigned")}</div></td><td data-label="Purchase date">${esc(e.slipDate)}</td><td class="money" data-label="Amount">${pesos(e.amountMinor)}</td><td class="description-text" data-label="Purchased items">${esc(e.itemDescription ?? "—")}</td></tr>`).join("")}</tbody></table></div>`;
      $("#sheetReview").hidden = false;
      $("#sheetReview").scrollIntoView({ block: "nearest" });
    } catch (error) {
      showValidation(error);
    }
  };
  sheetForm.onsubmit = (event) => {
    event.preventDefault();
    if (posting || saved) return;
    posting = true;
    saveButton.disabled = true;
    run(async () => {
      try {
        if (!pendingSubmission) {
          const draft = buildPayload();
          if (
            !confirm(
              `Save ${draft.count} purchases totaling ${pesos(draft.total)} for ${selectedField()?.name}? Check original dates and employee identities before confirming.`,
            )
          )
            return;
          pendingSubmission = draft;
          setLocked(true);
        }
        const submission = pendingSubmission;
        try {
          await submitFinancial("BATCH", submission.payload, submission.key);
        } catch (error) {
          // A connection failure can occur after a successful commit. Do not
          // change the request key or the draft until the same request succeeds.
          if (
            error.cancelled ||
            (!submission.uncertain && error.confirmedFailure)
          ) {
            pendingSubmission = undefined;
            setLocked(false);
            saveButton.textContent = "Save all slips";
            $("#resolveSheet").hidden = true;
            retryNote.hidden = true;
          } else {
            submission.uncertain = true;
            saveButton.textContent = "Retry same batch";
            retryNote.textContent =
              "Save not confirmed. Retry the same batch or use Resolve save status to check confirmation or cancel the unposted identity.";
            retryNote.hidden = false;
            $("#resolveSheet").hidden = false;
          }
          throw error;
        }
        saved = true;
        pendingSubmission = undefined;
        window.removeEventListener("beforeunload", beforeUnload);
        sheetForm.dataset.dirty = "false";
        saveButton.textContent = "Saved";
        const message = `${submission.count} slip${submission.count === 1 ? "" : "s"} saved · ${pesos(submission.total)} total.`;
        // Once the write is acknowledged, a failing refresh must not cause
        // another submission. The user can revisit the page safely.
        try {
          await sheetPage(view, notice, run, fieldId);
          notice(message);
        } catch {
          notice(
            message +
              " The list could not refresh; reopen Paper slips to view the records.",
          );
        } finally {
          sheetForm.dataset.pending = "false";
        }
      } catch (error) {
        showValidation(error);
        throw error;
      } finally {
        posting = false;
        if (!saved) saveButton.disabled = false;
      }
    });
  };
}

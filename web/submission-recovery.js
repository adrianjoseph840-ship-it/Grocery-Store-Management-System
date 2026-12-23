import { request } from "./api.js";

// Persist opaque identifiers only. The authoritative receipt stays on the server.
let actor;
const storageName = () => `canteen-pending-v1:${actor}`;
export function setSubmissionAccount(id) {
  actor = id;
}
function read() {
  if (!actor)
    throw new Error("Submission account is unavailable. Log in again.");
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(storageName()) || "null");
  } catch {
    throw new Error(
      "Submission recovery storage is unavailable. Resolve it before posting.",
    );
  }
  if (
    stored &&
    (typeof stored.key !== "string" ||
      !["SLIP", "BATCH", "COLLECTION"].includes(stored.operation))
  )
    throw new Error(
      "Submission recovery metadata is invalid. Administrator reconciliation is required.",
    );
  return stored;
}
function forget(entry) {
  const current = read();
  if (current?.key === entry.key && current.operation === entry.operation)
    localStorage.removeItem(storageName());
}
export async function submitFinancial(operation, payload, key) {
  if (!navigator.locks) {
    const error = new Error(
      "Safe financial submission requires a browser with Web Locks on HTTPS or localhost.",
    );
    error.confirmedFailure = true;
    throw error;
  }
  return navigator.locks.request(storageName(), () =>
    send(operation, payload, key),
  );
}
async function send(operation, payload, key) {
  const entry = { operation, key };
  const existing = read();
  if (existing && (existing.key !== key || existing.operation !== operation))
    throw new Error(
      "A previous financial submission is unresolved. Check recovery before entering another.",
    );
  // If storage fails, no financial request is sent.
  try {
    localStorage.setItem(storageName(), JSON.stringify(entry));
  } catch {
    const error = new Error(
      "Recovery metadata could not be saved. No financial request was sent.",
    );
    error.confirmedFailure = !existing;
    throw error;
  }
  const paths = {
    SLIP: "/paper/slips",
    BATCH: "/paper/slips/batch",
    COLLECTION: "/paper/collections",
  };
  try {
    const result = await request(paths[operation], {
      method: "POST",
      body: payload,
      headers: { "Idempotency-Key": key },
    });
    forget(entry);
    return result;
  } catch (error) {
    if (error.status === 409) {
      try {
        const status = await request(
          `/paper/submission-status?operation=${encodeURIComponent(operation)}&key=${encodeURIComponent(key)}`,
        );
        if (status.status === "CANCELLED") {
          forget(entry);
          error.confirmedFailure = true;
          error.cancelled = true;
          error.message =
            "This submission was cancelled on the server. No delayed request using this identity can post. Start a new batch or collection if still needed.";
        }
      } catch {
        /* Retain the marker whenever confirmation is unavailable. */
      }
    }
    // Only a well-formed validation rejection of the FIRST attempt is conclusive.
    // A later failure cannot disprove an earlier commit with a lost response.
    if (!existing && [400, 404, 422].includes(error.status)) {
      forget(entry);
      error.confirmedFailure = true;
    }
    throw error;
  }
}

export async function recoveryGate(view, notice) {
  let entry;
  try {
    entry = read();
  } catch (error) {
    view.textContent = error.message;
    return true;
  }
  if (!entry) return false;
  view.innerHTML =
    '<div class="card recovery-panel"><h1>Resolve a pending save</h1><p id="recoveryStatus" role="status">Checking the original submission…</p><details><summary>Submission reference</summary><p id="recoveryIdentity" class="record-identity"></p><pre id="recoveryResult" hidden></pre></details><div class="directory-actions"><button id="checkRecovery" type="button">Check status again</button><button id="continueRecovery" type="button" hidden>Continue</button></div><form id="cancelSubmission" hidden><h2>Cancel the pending submission</h2><p>The server will check again under the posting lock. If the save already committed, its original result will be shown. Otherwise this identity will be permanently blocked before another save is allowed.</p><label>Reason<textarea name="reason" maxlength="500" required placeholder="Why are you resolving this pending save?"></textarea></label><button class="secondary danger">Resolve and cancel if unposted</button></form></div>';
  view.querySelector("#recoveryIdentity").textContent =
    `${entry.operation} · Submission ${entry.key}`;
  const panel = view.querySelector(".recovery-panel");
  const renderResolution = (response) => {
    if (!panel.isConnected) return;
    const terminal = ["CONFIRMED", "CANCELLED"].includes(response.status);
    panel.querySelector("#cancelSubmission").hidden = terminal;
    if (terminal) {
      forget(entry);
      panel.querySelector("#recoveryStatus").textContent =
        response.status === "CONFIRMED"
          ? "Save confirmed. The original transaction is recorded. Do not enter it again."
          : "Submission cancelled. The server permanently blocks this identity, including delayed requests. You may start a new submission if still needed.";
      if (response.result) {
        panel.querySelector("#recoveryResult").hidden = false;
        panel.querySelector("#recoveryResult").textContent = JSON.stringify(
          response.result,
          null,
          2,
        );
      }
      panel.querySelector("#continueRecovery").hidden = false;
      panel.querySelector("#continueRecovery").onclick = () =>
        location.reload();
    } else {
      panel.querySelector("#recoveryStatus").textContent =
        "Save not confirmed. A missing receipt does not prove failure. Check again, or explicitly cancel this submission on the server before entering a replacement.";
    }
  };
  const check = async () => {
    const button = panel.querySelector("#checkRecovery");
    button.disabled = true;
    try {
      const response = await request(
        `/paper/submission-status?operation=${encodeURIComponent(entry.operation)}&key=${encodeURIComponent(entry.key)}`,
      );
      renderResolution(response);
    } catch (error) {
      if (!panel.isConnected) return;
      panel.querySelector("#recoveryStatus").textContent =
        "Confirmation unavailable. No replacement submission has been sent. " +
        error.message;
      notice(error.message, true);
    } finally {
      button.disabled = false;
    }
  };
  panel.querySelector("#checkRecovery").onclick = check;
  panel.querySelector("#cancelSubmission").onsubmit = async (event) => {
    event.preventDefault();
    if (
      !confirm(
        "Resolve this save on the server? A recorded transaction will be confirmed; an unposted submission will be permanently cancelled.",
      )
    )
      return;
    const form = event.target;
    const reason = new FormData(form).get("reason");
    form.querySelector("button").disabled = true;
    panel.querySelector("#checkRecovery").disabled = true;
    try {
      const response = await request("/paper/submission-cancel", {
        method: "POST",
        body: JSON.stringify({ ...entry, reason }),
      });
      renderResolution(response);
    } catch (error) {
      if (!panel.isConnected) return;
      panel.querySelector("#recoveryStatus").textContent =
        "Resolution not confirmed. Your recovery reference has been kept. Check status before starting another save. " +
        error.message;
      notice(error.message, true);
    } finally {
      form.querySelector("button").disabled = false;
      panel.querySelector("#checkRecovery").disabled = false;
    }
  };
  await check();
  return true;
}

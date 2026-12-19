export const appError = (message, code = 400) =>
  Object.assign(new Error(message), { code });

export async function readJson(req) {
  let raw = "";
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 400000) throw appError("Request too large", 413);
    raw += chunk;
  }
  let value;
  try {
    value = raw ? JSON.parse(raw) : {};
  } catch {
    throw appError("Invalid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw appError("Expected a JSON object");
  return value;
}

export function securityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()",
  );
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
  );
  if (process.env.NODE_ENV === "production")
    res.setHeader("Strict-Transport-Security", "max-age=31536000");
}

export function loginLimiter() {
  const attempts = new Map();
  return (username) => {
    const now = Date.now();
    for (const [key, entry] of attempts)
      if (entry.until <= now) attempts.delete(key);
    const key = String(username).toLowerCase();
    const entry = attempts.get(key) || { count: 0, until: now + 60000 };
    if (entry.count >= 15)
      throw appError("Too many login attempts. Try again in a minute.", 429);
    if (attempts.size >= 10000 && !attempts.has(key))
      throw appError("Login busy. Try again shortly.", 429);
    entry.count++;
    attempts.set(key, entry);
  };
}

export function text(value, label, max, required = true) {
  if (value == null && !required) return "";
  if (
    typeof value !== "string" ||
    value.trim().length > max ||
    (required && !value.trim())
  )
    throw appError(
      `${label} must be ${required ? "1" : "0"}–${max} characters`,
    );
  return value.trim();
}

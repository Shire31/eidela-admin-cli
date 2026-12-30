// ../src/ingestion/source.ts
var IngestionError = class extends Error {
  constructor(code, httpStatus = 422) {
    super(code);
    this.code = code;
    this.httpStatus = httpStatus;
  }
  code;
  httpStatus;
};
function object(value, allowed, code) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !allowed.includes(key))) throw new IngestionError(code);
  return value;
}
function text(value, max, code) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000\u0008\u007f]/u.test(value)) {
    throw new IngestionError(code);
  }
  return value.trim();
}
function normalizeSource(value) {
  const row = object(value, ["system", "scope", "actionId"], "SOURCE_INVALID");
  const system = text(row.system, 80, "SOURCE_INVALID");
  if (!/^[a-z][a-z0-9_.-]*$/.test(system)) throw new IngestionError("SOURCE_INVALID");
  return { system, scope: text(row.scope, 512, "SOURCE_INVALID"), actionId: text(row.actionId, 512, "SOURCE_INVALID") };
}
async function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((n) => n.toString(16).padStart(2, "0")).join("");
}
async function ingestionKey(source) {
  return "ingest_" + await digest([source.system, source.scope, source.actionId]);
}
async function ingestionReceiptPath(source) {
  return "/v1/ingestions/by-key/" + await ingestionKey(normalizeSource(source));
}
function isIngestionJobId(value) {
  return typeof value === "string" && /^job_[a-zA-Z0-9_-]{8,100}$/.test(value);
}
export {
  ingestionReceiptPath,
  isIngestionJobId
};

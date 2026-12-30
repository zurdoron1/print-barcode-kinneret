export type CodeField = string | { value?: string; desc?: string } | null | undefined;

export type AlmaItem = {
  bib_data?: {
    title?: string;
    author?: string;
    isbn?: string;
    issn?: string;
    date_of_publication?: string;
    publisher_const?: string;
  };
  holding_data?: {
    call_number?: string;
    copy_id?: string;
  };
  item_data?: {
    pid?: string;
    barcode?: string;
    description?: string;
    enumeration_a?: string;
    enumeration_b?: string;
    chronology_i?: string;
    chronology_j?: string;
    physical_material_type?: CodeField;
    policy?: CodeField;
    library?: CodeField;
    location?: CodeField;
    imprint?: string;
    title_abcnph?: string;
    parsed_call_number?: { call_no?: string | string[] };
  };
};

export type AlmaSet = {
  id: string;
  name: string;
  memberCount: number | null;
  createdDate: string;
};

export function isBarcodeSet(name: string): boolean {
  return name.includes("ברקוד");
}

export function setTimestamp(set: Pick<AlmaSet, "name" | "createdDate">): number {
  const named = dateFromName(set.name, set.createdDate);
  if (named != null) return named;
  const created = Date.parse(normalizeAlmaDate(set.createdDate));
  return Number.isFinite(created) ? created : 0;
}

export function formatSetDate(set: Pick<AlmaSet, "name" | "createdDate">): string {
  const time = setTimestamp(set);
  if (!time) return "";
  const date = new Date(time);
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${day}.${month}.${date.getUTCFullYear()}`;
}

export function compareSetsNewestFirst(a: AlmaSet, b: AlmaSet): number {
  return setTimestamp(b) - setTimestamp(a) || a.name.localeCompare(b.name, "he");
}

function normalizeAlmaDate(value: string): string {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}Z$/.test(trimmed)) return `${trimmed.slice(0, 10)}T00:00:00Z`;
  return trimmed;
}

function dateFromName(name: string, createdDate: string): number | null {
  const full = name.match(/(^|[^\d])(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})(?!\d)/);
  if (full) {
    const year = Number(full[4]) < 100 ? Number(full[4]) + 2000 : Number(full[4]);
    return utcDate(year, Number(full[3]), Number(full[2]));
  }
  const short = name.match(/(^|[^\d])(\d{1,2})[./-](\d{1,2})(?![./-]?\d)/);
  if (!short) return null;
  const created = Date.parse(normalizeAlmaDate(createdDate));
  const year = Number.isFinite(created)
    ? new Date(created).getUTCFullYear()
    : new Date().getUTCFullYear();
  const stamp = utcDate(year, Number(short[3]), Number(short[2]));
  if (stamp == null) return null;
  if (Number.isFinite(created) && stamp > created + 2 * 86400000) {
    return utcDate(year - 1, Number(short[3]), Number(short[2]));
  }
  return stamp;
}

function utcDate(year: number, month: number, day: number): number | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const stamp = Date.UTC(year, month - 1, day);
  const date = new Date(stamp);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return stamp;
}

export function readMemberCount(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const count = Number(value);
    return Number.isFinite(count) ? count : null;
  }
  if (Array.isArray(value)) return readMemberCount(value[0]);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("value" in record) return readMemberCount(record["value"]);
    if ("#text" in record) return readMemberCount(record["#text"]);
    if ("_" in record) return readMemberCount(record["_"]);
  }
  return null;
}

export function codeValue(field: CodeField): string {
  if (!field) return "";
  if (typeof field === "string") return field.trim();
  return String(field.value ?? "").trim();
}

export function codeDesc(field: CodeField): string {
  if (!field) return "";
  if (typeof field === "string") return field.trim();
  return String(field.desc || field.value || "").trim();
}

export function cleanCallNumber(value: string): string {
  return value.replace(/\$\$h/gi, "").replace(/\s+/g, " ").trim();
}

export function labelTitle(title: string, abcnph: string): string {
  const clean = title.replace(/\s+/g, " ").trim();
  if (/\/\s*$/.test(clean)) return clean;
  const marker = abcnph.indexOf(" /");
  if (marker > 0) return `${abcnph.slice(0, marker).trim()} /`;
  return clean;
}

export function callParts(item: AlmaItem, callNumber: string): string[] {
  const raw = item.item_data?.parsed_call_number?.call_no;
  const parsed = (Array.isArray(raw) ? raw : raw ? [raw] : [])
    .map((part) => cleanCallNumber(String(part ?? "")))
    .filter(Boolean);
  if (parsed.length > 0) return parsed;
  return callNumber.split(/\s+/).filter(Boolean);
}

export function itemDescription(item: AlmaItem): string {
  const description = (item.item_data?.description ?? "").trim();
  if (description) return description;
  return [
    item.item_data?.enumeration_a,
    item.item_data?.enumeration_b,
    item.item_data?.chronology_i,
    item.item_data?.chronology_j,
  ]
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(" ");
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function tag(name: string, value: string): string {
  if (!value) return `<${name}/>`;
  return `<${name}>${escapeXml(value)}</${name}>`;
}

function itemXml(item: AlmaItem): string {
  const bib = item.bib_data ?? {};
  const holding = item.holding_data ?? {};
  const data = item.item_data ?? {};
  const callNumber = cleanCallNumber(holding.call_number ?? "");
  const parts = callParts(item, callNumber);
  const description = itemDescription(item);
  const parsed = parts
    .map((part, index) => tag(`call_no_${index + 1}`, part))
    .join("\n");

  return [
    "<physical_item_display_for_printing>",
    tag("author", (bib.author ?? "").trim()),
    tag("barcode", (data.barcode ?? "").trim()),
    tag("call_number", callNumber),
    tag("copy_id", (holding.copy_id ?? "").trim()),
    tag("description", description),
    tag("enum_a", (data.enumeration_a ?? "").trim()),
    tag("enum_b", (data.enumeration_b ?? "").trim()),
    tag("chron_i", (data.chronology_i ?? "").trim()),
    tag("chron_j", (data.chronology_j ?? "").trim()),
    tag("imprint", (data.imprint || bib.publisher_const || "").trim()),
    tag("inventory_material_type", codeDesc(data.physical_material_type)),
    tag("isbn", (bib.isbn ?? "").trim()),
    tag("issn", (bib.issn ?? "").trim()),
    tag("issue_level_description", description),
    tag("item_pid", (data.pid ?? "").trim()),
    tag("item_policy", codeDesc(data.policy)),
    tag("library_code", codeValue(data.library)),
    tag("library_name", codeDesc(data.library)),
    tag("location_code", codeValue(data.location)),
    tag("location_name", codeDesc(data.location)),
    tag("material_type", codeValue(data.physical_material_type)),
    "<parsed_call_number>",
    parsed,
    "</parsed_call_number>",
    tag("publication_date", (bib.date_of_publication ?? "").trim()),
    tag("title", labelTitle(bib.title ?? "", data.title_abcnph ?? "")),
    tag("title_abcnph", (data.title_abcnph ?? "").trim()),
    "</physical_item_display_for_printing>",
  ].join("\n");
}

export function buildPrintoutXml(items: AlmaItem[]): string {
  const sections = items.map(
    (item) => `<section-01>\n${itemXml(item)}\n</section-01>`,
  );
  return [
    '<?xml version="1.0" ?>',
    "<printout>",
    "<form-name>Default</form-name>",
    "<form-language>eng</form-language>",
    "<form-format>00</form-format>",
    ...sections,
    "</printout>",
    "",
  ].join("\n");
}

export function exportFileName(setName: string, setId: string): string {
  const safe = setName
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return `PHYSICAL_ITEM_${safe || setId}_${setId}.xml`;
}

export function almaPath(link: string): string {
  const trimmed = link.trim();
  if (trimmed.startsWith("/")) return trimmed.split("?")[0] ?? trimmed;
  try {
    return new URL(trimmed).pathname;
  } catch {
    return trimmed.split("?")[0] ?? trimmed;
  }
}

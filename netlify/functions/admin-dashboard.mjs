import {
  buildDashboardSummary,
  getCloudStore,
  json,
  sanitizeRecordForDetail,
  sanitizeRecordForList,
  studentKey,
} from "./_lib/study-cloud.mjs";

export default async function handler(req) {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  if (req.method !== "GET") {
    return json({ error: "Method not allowed" }, { status: 405, headers: corsHeaders() });
  }

  const adminKey = process.env.ADMIN_KEY;
  if (!adminKey) {
    return json({ error: "请先在 Netlify 环境变量中设置 ADMIN_KEY。" }, { status: 500, headers: corsHeaders() });
  }

  const requestKey = req.headers.get("x-admin-key") || "";
  if (requestKey !== adminKey) {
    return json({ error: "管理口令不正确。" }, { status: 401, headers: corsHeaders() });
  }

  const store = getCloudStore();
  const { blobs } = await store.list({ prefix: "students/" });
  const records = [];

  for (const blob of blobs) {
    const record = await store.get(blob.key, { type: "json" });
    if (record) records.push(record);
  }

  records.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));

  const students = records.map(sanitizeRecordForList);
  const dashboard = buildDashboardSummary(students);

  const url = new URL(req.url);
  const requestedCode = String(url.searchParams.get("studentCode") || "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();

  let detail = null;
  if (requestedCode) {
    const matched = await store.get(studentKey(requestedCode), { type: "json" });
    if (matched) detail = sanitizeRecordForDetail(matched);
  }

  return json(
    {
      ok: true,
      dashboard,
      students,
      detail,
      fetchedAt: new Date().toISOString(),
    },
    { headers: corsHeaders() }
  );
}

export const config = {
  path: "/api/admin-dashboard",
};

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,OPTIONS",
    "access-control-allow-headers": "x-admin-key,content-type",
  };
}

import { getCloudStore, json, normalizeProfile, studentKey, verifyPin } from "./_lib/study-cloud.mjs";

export default async function handler(req) {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, { status: 405, headers: corsHeaders() });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "请求体不是有效 JSON" }, { status: 400, headers: corsHeaders() });
  }

  const profile = normalizeProfile(body.profile || {});
  if (!profile.studentCode || !profile.studentPin) {
    return json({ error: "请提供学号和同步口令。" }, { status: 400, headers: corsHeaders() });
  }

  const store = getCloudStore();
  const record = await store.get(studentKey(profile.studentCode), { type: "json" });
  if (!record) {
    return json({ error: "云端还没有这个学生的数据。" }, { status: 404, headers: corsHeaders() });
  }

  if (!verifyPin(profile.studentPin, record.auth?.pinHash)) {
    return json({ error: "同步口令不正确。" }, { status: 403, headers: corsHeaders() });
  }

  return json(
    {
      ok: true,
      restoredAt: new Date().toISOString(),
      snapshot: record.latestSnapshot || null,
    },
    { headers: corsHeaders() }
  );
}

export const config = {
  path: "/api/student-restore",
};

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST,OPTIONS",
    "access-control-allow-headers": "content-type",
  };
}

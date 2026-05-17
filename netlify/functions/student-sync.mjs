import {
  getCloudStore,
  hashPin,
  json,
  normalizeProfile,
  sanitizeRecordForDetail,
  studentKey,
  summarizeSnapshot,
  upsertDaySummary,
  validateProfile,
  verifyPin,
} from "./_lib/study-cloud.mjs";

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
  const profileError = validateProfile(profile);
  if (profileError) {
    return json({ error: profileError }, { status: 400, headers: corsHeaders() });
  }

  const snapshot = body.snapshot && typeof body.snapshot === "object" ? body.snapshot : {};
  const daySummary = body.daySummary && typeof body.daySummary === "object" ? body.daySummary : null;
  const now = new Date().toISOString();
  const store = getCloudStore();
  const key = studentKey(profile.studentCode);
  const existing = (await store.get(key, { type: "json" })) || null;

  if (existing?.auth?.pinHash && !verifyPin(profile.studentPin, existing.auth.pinHash)) {
    return json({ error: "同步口令不正确，无法覆盖该学生记录。" }, { status: 403, headers: corsHeaders() });
  }

  const pinHash = existing?.auth?.pinHash || hashPin(profile.studentPin);
  const nextRecord = {
    schemaVersion: 1,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    student: {
      className: profile.className,
      studentName: profile.studentName,
      studentCode: profile.studentCode,
      createdAt: existing?.student?.createdAt || now,
      updatedAt: now,
    },
    auth: {
      pinHash,
    },
    stats: summarizeSnapshot(snapshot, existing?.stats),
    recentDays: upsertDaySummary(existing?.recentDays || [], daySummary),
    latestSnapshot: snapshot,
    lastReason: String(body.reason || "manual"),
    lastClient: body.client && typeof body.client === "object" ? body.client : {},
  };

  if (nextRecord.recentDays[0]) {
    nextRecord.stats.lastCompletedDay = nextRecord.recentDays[0];
  }

  await store.setJSON(key, nextRecord, {
    metadata: {
      studentCode: profile.studentCode,
      studentName: profile.studentName,
      className: profile.className,
      updatedAt: now,
    },
  });

  return json(
    {
      ok: true,
      syncedAt: now,
      studentCode: profile.studentCode,
      record: sanitizeRecordForDetail(nextRecord),
    },
    { headers: corsHeaders() }
  );
}

export const config = {
  path: "/api/student-sync",
};

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST,OPTIONS",
    "access-control-allow-headers": "content-type",
  };
}

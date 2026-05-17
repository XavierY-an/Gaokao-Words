import { createHash, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";

const STORE_NAME = "gaokao-study-cloud";

export function getCloudStore() {
  return getStore({ name: STORE_NAME, consistency: "strong" });
}

export function json(data, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), {
    ...init,
    headers,
  });
}

export function normalizeProfile(raw = {}) {
  return {
    className: String(raw.className || "").trim(),
    studentName: String(raw.studentName || "").trim(),
    studentCode: String(raw.studentCode || "")
      .trim()
      .replace(/\s+/g, "")
      .toUpperCase(),
    studentPin: String(raw.studentPin || "").trim(),
  };
}

export function validateProfile(profile) {
  if (!profile.className || !profile.studentName || !profile.studentCode) {
    return "请完整填写班级、姓名和学号。";
  }
  if (profile.studentPin.length < 4) {
    return "同步口令至少 4 位。";
  }
  return "";
}

export function studentKey(studentCode) {
  return `students/${studentCode}.json`;
}

export function hashPin(pin) {
  return createHash("sha256").update(String(pin || "")).digest("hex");
}

export function verifyPin(pin, hash) {
  if (!pin || !hash) return false;
  const actual = hashPin(pin);
  if (actual.length !== hash.length) return false;
  return timingSafeEqual(Buffer.from(actual, "utf8"), Buffer.from(hash, "utf8"));
}

export function summarizeSnapshot(snapshot = {}, existingStats = {}) {
  const progress = snapshot.progress || {};
  const app = snapshot.app || {};
  const wordbookCounts = progress.wordbookCounts || {};
  return {
    completedDay: Number(progress.completedDay || 0),
    totalPlanDays: Number(app.totalPlanDays || existingStats.totalPlanDays || 0),
    streakDays: Number(progress.streakDays || 0),
    currentPhase: String(progress.currentPhase || ""),
    activeDay: Number(progress.activeDay || 0),
    wordbookCounts: {
      vague: Number(wordbookCounts.vague || 0),
      unknown: Number(wordbookCounts.unknown || 0),
    },
    lastClientSyncAt: String(progress.syncedAt || existingStats.lastClientSyncAt || ""),
  };
}

export function upsertDaySummary(recentDays = [], rawSummary) {
  if (!rawSummary || !rawSummary.sessionKey) return recentDays;
  const summary = {
    sessionKey: String(rawSummary.sessionKey),
    todayStamp: String(rawSummary.todayStamp || ""),
    day: Number(rawSummary.day || 0),
    knownCount: Number(rawSummary.knownCount || 0),
    vagueCount: Number(rawSummary.vagueCount || 0),
    unknownCount: Number(rawSummary.unknownCount || 0),
    weakWords: Array.isArray(rawSummary.weakWords) ? rawSummary.weakWords.slice(0, 40) : [],
    completedAt: String(rawSummary.completedAt || new Date().toISOString()),
  };
  const next = recentDays.filter((item) => item && item.sessionKey !== summary.sessionKey);
  next.unshift(summary);
  return next.slice(0, 30);
}

export function sanitizeRecordForList(record = {}) {
  return {
    student: {
      className: record.student?.className || "",
      studentName: record.student?.studentName || "",
      studentCode: record.student?.studentCode || "",
    },
    stats: record.stats || {},
    updatedAt: record.updatedAt || "",
    recentDays: Array.isArray(record.recentDays) ? record.recentDays.slice(0, 5) : [],
  };
}

export function sanitizeRecordForDetail(record = {}) {
  return {
    student: {
      className: record.student?.className || "",
      studentName: record.student?.studentName || "",
      studentCode: record.student?.studentCode || "",
      createdAt: record.student?.createdAt || "",
      updatedAt: record.student?.updatedAt || "",
    },
    stats: record.stats || {},
    updatedAt: record.updatedAt || "",
    recentDays: Array.isArray(record.recentDays) ? record.recentDays : [],
    latestSnapshot: record.latestSnapshot || {},
  };
}

export function buildDashboardSummary(students = []) {
  const now = Date.now();
  const totalStudents = students.length;
  const active24h = students.filter((item) => {
    const ts = Date.parse(item.updatedAt || "");
    return !Number.isNaN(ts) && now - ts <= 24 * 60 * 60 * 1000;
  }).length;
  const totalCompletedDays = students.reduce((sum, item) => sum + Number(item.stats?.completedDay || 0), 0);
  const avgCompletedDay = totalStudents ? (totalCompletedDays / totalStudents).toFixed(1) : "0.0";
  const totalWeakWords = students.reduce((sum, item) => {
    const counts = item.stats?.wordbookCounts || {};
    return sum + Number(counts.vague || 0) + Number(counts.unknown || 0);
  }, 0);
  return {
    totalStudents,
    active24h,
    avgCompletedDay,
    totalWeakWords,
  };
}

(function () {
  const PROFILE_KEY = "gaokao_student_profile_v1";
  const STATUS_KEY = "gaokao_cloud_status_v1";
  const SYNC_ENDPOINT = "/api/student-sync";
  const RESTORE_ENDPOINT = "/api/student-restore";

  const ctx = {
    options: null,
    profile: null,
    syncState: null,
    syncTimer: null,
    syncInFlight: null,
    lastDaySummary: null,
    els: {},
  };

  function defaultProfile() {
    return {
      className: "",
      studentName: "",
      studentCode: "",
      studentPin: "",
    };
  }

  function defaultSyncState() {
    return {
      status: "idle",
      lastSyncedAt: "",
      lastError: "",
      pendingReason: "",
    };
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function readProfile() {
    return { ...defaultProfile(), ...loadJson(PROFILE_KEY, {}) };
  }

  function writeProfile(profile) {
    ctx.profile = { ...defaultProfile(), ...profile };
    saveJson(PROFILE_KEY, ctx.profile);
  }

  function readStatus() {
    return { ...defaultSyncState(), ...loadJson(STATUS_KEY, {}) };
  }

  function writeStatus(next) {
    ctx.syncState = { ...defaultSyncState(), ...next };
    saveJson(STATUS_KEY, ctx.syncState);
    renderStatus();
  }

  function isProfileReady(profile) {
    return !!(
      profile &&
      String(profile.className || "").trim() &&
      String(profile.studentName || "").trim() &&
      String(profile.studentCode || "").trim() &&
      String(profile.studentPin || "").trim().length >= 4
    );
  }

  function normalizeProfile(raw) {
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

  function bindElements() {
    ctx.els.cloudPanelBtn = document.querySelector("#cloudPanelBtn");
    ctx.els.cloudStatusText = document.querySelector("#cloudStatusText");
    ctx.els.cloudStatusDot = document.querySelector("#cloudStatusDot");
    ctx.els.cloudSyncBtn = document.querySelector("#cloudSyncBtn");
    ctx.els.cloudModal = document.querySelector("#cloudModal");
    ctx.els.cloudModalClose = document.querySelector("#cloudModalClose");
    ctx.els.studentClassInput = document.querySelector("#studentClassInput");
    ctx.els.studentNameInput = document.querySelector("#studentNameInput");
    ctx.els.studentCodeInput = document.querySelector("#studentCodeInput");
    ctx.els.studentPinInput = document.querySelector("#studentPinInput");
    ctx.els.saveStudentProfileBtn = document.querySelector("#saveStudentProfileBtn");
    ctx.els.syncNowBtn = document.querySelector("#syncNowBtn");
    ctx.els.restoreFromCloudBtn = document.querySelector("#restoreFromCloudBtn");
    ctx.els.cloudSyncSummary = document.querySelector("#cloudSyncSummary");
  }

  function bindEvents() {
    ctx.els.cloudPanelBtn?.addEventListener("click", openModal);
    ctx.els.cloudSyncBtn?.addEventListener("click", openModal);
    ctx.els.cloudModalClose?.addEventListener("click", closeModal);
    ctx.els.cloudModal?.addEventListener("click", (e) => {
      if (e.target === ctx.els.cloudModal) closeModal();
    });
    ctx.els.saveStudentProfileBtn?.addEventListener("click", saveProfileFromForm);
    ctx.els.syncNowBtn?.addEventListener("click", () => {
      void syncNow("manual");
    });
    ctx.els.restoreFromCloudBtn?.addEventListener("click", () => {
      void restoreFromCloud();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && ctx.els.cloudModal && !ctx.els.cloudModal.hidden) {
        closeModal();
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && isProfileReady(ctx.profile)) {
        void syncNow("visibility-hidden", { keepalive: true, silent: true });
      }
    });

    window.addEventListener("beforeunload", () => {
      if (isProfileReady(ctx.profile)) {
        void syncNow("beforeunload", { keepalive: true, silent: true });
      }
    });
  }

  function openModal() {
    renderProfileForm();
    renderStatus();
    if (ctx.els.cloudModal) ctx.els.cloudModal.hidden = false;
  }

  function closeModal() {
    if (ctx.els.cloudModal) ctx.els.cloudModal.hidden = true;
  }

  function renderProfileForm() {
    const profile = ctx.profile || defaultProfile();
    if (ctx.els.studentClassInput) ctx.els.studentClassInput.value = profile.className || "";
    if (ctx.els.studentNameInput) ctx.els.studentNameInput.value = profile.studentName || "";
    if (ctx.els.studentCodeInput) ctx.els.studentCodeInput.value = profile.studentCode || "";
    if (ctx.els.studentPinInput) ctx.els.studentPinInput.value = profile.studentPin || "";
  }

  function formatTime(ts) {
    if (!ts) return "";
    const date = new Date(ts);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function getStatusView() {
    const profile = ctx.profile || defaultProfile();
    const syncState = ctx.syncState || defaultSyncState();

    if (!isProfileReady(profile)) {
      return {
        tone: "idle",
        title: "未绑定学生信息",
        detail: "请先填写班级、姓名、学号和同步口令。",
      };
    }

    if (ctx.syncInFlight || syncState.status === "syncing" || syncState.status === "queued") {
      return {
        tone: "syncing",
        title: syncState.status === "queued" ? "等待同步" : "同步中",
        detail: syncState.status === "queued" ? "学习进度已加入同步队列。" : "正在把学习进度上传到云端。",
      };
    }

    if (syncState.status === "error") {
      return {
        tone: "error",
        title: "同步失败",
        detail: syncState.lastError || "请稍后重试。",
      };
    }

    if (syncState.lastSyncedAt) {
      return {
        tone: "ok",
        title: "已同步",
        detail: `最近同步：${formatTime(syncState.lastSyncedAt)}`,
      };
    }

    return {
      tone: "idle",
      title: "待首次同步",
      detail: "保存学生信息后，点击“立即同步”。",
    };
  }

  function renderStatus() {
    const view = getStatusView();
    if (ctx.els.cloudStatusText) ctx.els.cloudStatusText.textContent = view.title;
    if (ctx.els.cloudStatusDot) ctx.els.cloudStatusDot.dataset.tone = view.tone;
    if (ctx.els.cloudPanelBtn) ctx.els.cloudPanelBtn.dataset.tone = view.tone;
    if (ctx.els.cloudSyncSummary) {
      ctx.els.cloudSyncSummary.innerHTML = `
        <strong>${escapeHtml(view.title)}</strong>
        <span>${escapeHtml(view.detail)}</span>
      `;
    }
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function saveProfileFromForm() {
    const profile = normalizeProfile({
      className: ctx.els.studentClassInput?.value,
      studentName: ctx.els.studentNameInput?.value,
      studentCode: ctx.els.studentCodeInput?.value,
      studentPin: ctx.els.studentPinInput?.value,
    });

    if (!isProfileReady(profile)) {
      alert("请完整填写班级、姓名、学号和 4 位以上同步口令。");
      return;
    }

    writeProfile(profile);
    writeStatus({
      ...ctx.syncState,
      status: "idle",
      lastError: "",
    });
    void syncNow("profile-saved");
  }

  function buildPayload(reason) {
    const getSnapshot = ctx.options && typeof ctx.options.getSnapshot === "function" ? ctx.options.getSnapshot : null;
    const snapshot = getSnapshot ? getSnapshot() : {};

    return {
      profile: {
        className: ctx.profile.className,
        studentName: ctx.profile.studentName,
        studentCode: ctx.profile.studentCode,
        studentPin: ctx.profile.studentPin,
      },
      reason,
      snapshot,
      daySummary: ctx.lastDaySummary,
      client: {
        syncedAt: new Date().toISOString(),
        userAgent: navigator.userAgent,
        url: window.location.href,
      },
    };
  }

  function scheduleSync(reason) {
    if (!isProfileReady(ctx.profile)) return;
    if (ctx.syncTimer) window.clearTimeout(ctx.syncTimer);
    writeStatus({
      ...ctx.syncState,
      status: "queued",
      pendingReason: reason,
      lastError: "",
    });
    ctx.syncTimer = window.setTimeout(() => {
      ctx.syncTimer = null;
      void syncNow(reason);
    }, 1200);
  }

  async function syncNow(reason, options = {}) {
    if (!isProfileReady(ctx.profile)) return false;
    if (ctx.syncInFlight) return ctx.syncInFlight;

    writeStatus({
      ...ctx.syncState,
      status: "syncing",
      pendingReason: reason,
      lastError: "",
    });

    const payload = buildPayload(reason);
    const fetchOptions = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: !!options.keepalive,
    };

    ctx.syncInFlight = fetch(SYNC_ENDPOINT, fetchOptions)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || "云端返回异常");
        }
        writeStatus({
          status: "ok",
          lastSyncedAt: data.syncedAt || new Date().toISOString(),
          lastError: "",
          pendingReason: "",
        });
        if (payload.daySummary && payload.daySummary.sessionKey) {
          ctx.lastDaySummary = null;
        }
        return true;
      })
      .catch((error) => {
        writeStatus({
          ...ctx.syncState,
          status: "error",
          lastError: error && error.message ? error.message : "同步失败",
        });
        if (!options.silent) console.error(error);
        return false;
      })
      .finally(() => {
        ctx.syncInFlight = null;
      });

    return ctx.syncInFlight;
  }

  async function restoreFromCloud() {
    if (!isProfileReady(ctx.profile)) {
      alert("请先填写学生信息和同步口令。");
      return false;
    }
    const applySnapshot =
      ctx.options && typeof ctx.options.applySnapshot === "function" ? ctx.options.applySnapshot : null;
    if (!applySnapshot) return false;

    writeStatus({
      ...ctx.syncState,
      status: "syncing",
      lastError: "",
    });

    try {
      const res = await fetch(RESTORE_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          profile: {
            studentCode: ctx.profile.studentCode,
            studentPin: ctx.profile.studentPin,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "恢复失败");
      }
      if (!data.snapshot || typeof data.snapshot !== "object") {
        throw new Error("云端还没有可恢复的数据");
      }
      applySnapshot(data.snapshot);
      writeStatus({
        status: "ok",
        lastSyncedAt: data.restoredAt || new Date().toISOString(),
        lastError: "",
        pendingReason: "",
      });
      alert("已从云端恢复学习进度。");
      return true;
    } catch (error) {
      writeStatus({
        ...ctx.syncState,
        status: "error",
        lastError: error && error.message ? error.message : "恢复失败",
      });
      return false;
    }
  }

  function noteDayCompleted(summary) {
    ctx.lastDaySummary = summary || null;
    scheduleSync("day-complete");
  }

  function boot(options) {
    ctx.options = options || {};
    ctx.profile = readProfile();
    ctx.syncState = readStatus();
    bindElements();
    bindEvents();
    renderProfileForm();
    renderStatus();

    if (isProfileReady(ctx.profile) && !ctx.syncState.lastSyncedAt) {
      scheduleSync("boot");
    }
  }

  window.GaokaoCloud = {
    boot,
    scheduleSync,
    noteDayCompleted,
    openModal,
    restoreFromCloud,
    syncNow,
    getProfile() {
      return { ...(ctx.profile || defaultProfile()) };
    },
  };
})();

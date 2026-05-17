(function () {
  const STORAGE_KEY = "gaokao_admin_key_v1";
  const state = {
    adminKey: sessionStorage.getItem(STORAGE_KEY) || "",
    students: [],
    detail: null,
    filterText: "",
  };

  const els = {};

  document.addEventListener("DOMContentLoaded", init);

  function init() {
    bindElements();
    bindEvents();
    if (state.adminKey) {
      showPanel();
      void loadDashboard();
    } else {
      showLogin();
    }
  }

  function bindElements() {
    els.adminLoginCard = document.querySelector("#adminLoginCard");
    els.adminPanel = document.querySelector("#adminPanel");
    els.adminKeyInput = document.querySelector("#adminKeyInput");
    els.adminLoginBtn = document.querySelector("#adminLoginBtn");
    els.adminLoginError = document.querySelector("#adminLoginError");
    els.studentSearchInput = document.querySelector("#studentSearchInput");
    els.adminRefreshBtn = document.querySelector("#adminRefreshBtn");
    els.adminLogoutBtn = document.querySelector("#adminLogoutBtn");
    els.dashboardStats = document.querySelector("#dashboardStats");
    els.studentTableWrap = document.querySelector("#studentTableWrap");
    els.studentDetailPane = document.querySelector("#studentDetailPane");
    els.detailStudentCode = document.querySelector("#detailStudentCode");
    els.adminFetchedAt = document.querySelector("#adminFetchedAt");
  }

  function bindEvents() {
    els.adminLoginBtn?.addEventListener("click", onLogin);
    els.adminKeyInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") onLogin();
    });
    els.adminRefreshBtn?.addEventListener("click", () => {
      void loadDashboard(state.detail?.student?.studentCode || "");
    });
    els.adminLogoutBtn?.addEventListener("click", () => {
      sessionStorage.removeItem(STORAGE_KEY);
      state.adminKey = "";
      state.students = [];
      state.detail = null;
      showLogin();
    });
    els.studentSearchInput?.addEventListener("input", () => {
      state.filterText = String(els.studentSearchInput.value || "").trim().toLowerCase();
      renderTable();
    });
  }

  function showLogin() {
    if (els.adminLoginCard) els.adminLoginCard.hidden = false;
    if (els.adminPanel) els.adminPanel.hidden = true;
  }

  function showPanel() {
    if (els.adminLoginCard) els.adminLoginCard.hidden = true;
    if (els.adminPanel) els.adminPanel.hidden = false;
  }

  function setLoginError(text) {
    if (!els.adminLoginError) return;
    els.adminLoginError.hidden = !text;
    els.adminLoginError.textContent = text || "";
  }

  async function onLogin() {
    const key = String(els.adminKeyInput?.value || "").trim();
    if (!key) {
      setLoginError("请输入管理口令。");
      return;
    }
    state.adminKey = key;
    sessionStorage.setItem(STORAGE_KEY, key);
    showPanel();
    await loadDashboard();
  }

  async function fetchDashboard(studentCode) {
    const url = new URL("/api/admin-dashboard", window.location.origin);
    if (studentCode) url.searchParams.set("studentCode", studentCode);
    const res = await fetch(url.toString(), {
      headers: {
        "x-admin-key": state.adminKey,
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || "后台请求失败");
    }
    return data;
  }

  async function loadDashboard(studentCode) {
    try {
      const data = await fetchDashboard(studentCode);
      state.students = Array.isArray(data.students) ? data.students : [];
      state.detail = data.detail || (state.students[0] ? null : null);
      renderStats(data.dashboard || {});
      renderTable();
      if (studentCode && data.detail) {
        renderDetail(data.detail);
      } else if (!studentCode && state.students[0]) {
        await loadStudentDetail(state.students[0].student.studentCode);
      } else {
        renderDetail(null);
      }
      if (els.adminFetchedAt) {
        els.adminFetchedAt.textContent = data.fetchedAt ? `更新于 ${formatTime(data.fetchedAt)}` : "";
      }
      setLoginError("");
    } catch (error) {
      sessionStorage.removeItem(STORAGE_KEY);
      state.adminKey = "";
      showLogin();
      setLoginError(error && error.message ? error.message : "后台加载失败");
    }
  }

  async function loadStudentDetail(studentCode) {
    try {
      const data = await fetchDashboard(studentCode);
      state.detail = data.detail || null;
      renderDetail(state.detail);
    } catch (error) {
      renderDetail(null, error && error.message ? error.message : "学生详情加载失败");
    }
  }

  function renderStats(dashboard) {
    if (!els.dashboardStats) return;
    const items = [
      ["学生总数", dashboard.totalStudents || 0],
      ["24 小时活跃", dashboard.active24h || 0],
      ["平均完成天数", dashboard.avgCompletedDay || "0.0"],
      ["总弱项词数", dashboard.totalWeakWords || 0],
    ];
    els.dashboardStats.innerHTML = items
      .map(
        ([label, value]) => `
          <article class="admin-stat">
            <div class="admin-stat__label">${escapeHtml(label)}</div>
            <div class="admin-stat__value">${escapeHtml(String(value))}</div>
          </article>
        `
      )
      .join("");
  }

  function getFilteredStudents() {
    if (!state.filterText) return state.students;
    return state.students.filter((item) => {
      const student = item.student || {};
      const haystack = [student.className, student.studentName, student.studentCode].join(" ").toLowerCase();
      return haystack.includes(state.filterText);
    });
  }

  function renderTable() {
    if (!els.studentTableWrap) return;
    const rows = getFilteredStudents();
    if (!rows.length) {
      els.studentTableWrap.innerHTML = `<div class="admin-empty">还没有学生数据，或者当前搜索没有结果。</div>`;
      return;
    }
    els.studentTableWrap.innerHTML = `
      <table class="admin-table">
        <thead>
          <tr>
            <th>学生</th>
            <th>进度</th>
            <th>连学</th>
            <th>生词本</th>
            <th>最近同步</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((item) => {
              const student = item.student || {};
              const stats = item.stats || {};
              const counts = stats.wordbookCounts || {};
              return `
                <tr>
                  <td>
                    <button type="button" class="admin-row-btn" data-student-code="${escapeHtml(student.studentCode || "")}">
                      ${escapeHtml(student.studentName || "未命名")}
                    </button>
                    <div class="admin-muted">${escapeHtml(student.className || "")} · ${escapeHtml(student.studentCode || "")}</div>
                  </td>
                  <td>第 ${escapeHtml(String(stats.completedDay || 0))} / ${escapeHtml(String(stats.totalPlanDays || 20))} 天</td>
                  <td>${escapeHtml(String(stats.streakDays || 0))} 天</td>
                  <td>不稳 ${escapeHtml(String(counts.vague || 0))} · 不会 ${escapeHtml(String(counts.unknown || 0))}</td>
                  <td>${escapeHtml(formatTime(item.updatedAt || ""))}</td>
                </tr>
              `;
            })
            .join("")}
        </tbody>
      </table>
    `;

    els.studentTableWrap.querySelectorAll("[data-student-code]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.getAttribute("data-student-code");
        if (!code) return;
        void loadStudentDetail(code);
      });
    });
  }

  function renderDetail(detail, errorText) {
    if (!els.studentDetailPane || !els.detailStudentCode) return;
    if (errorText) {
      els.detailStudentCode.textContent = "";
      els.studentDetailPane.textContent = errorText;
      return;
    }
    if (!detail) {
      els.detailStudentCode.textContent = "";
      els.studentDetailPane.textContent = "点击左侧学生查看详情。";
      return;
    }

    const stats = detail.stats || {};
    const counts = stats.wordbookCounts || {};
    const recentDays = Array.isArray(detail.recentDays) ? detail.recentDays : [];
    els.detailStudentCode.textContent = detail.student?.studentCode || "";
    els.studentDetailPane.innerHTML = `
      <dl class="admin-kv">
        <dt>学生</dt>
        <dd>${escapeHtml(detail.student?.studentName || "")}</dd>
        <dt>班级</dt>
        <dd>${escapeHtml(detail.student?.className || "")}</dd>
        <dt>当前进度</dt>
        <dd>第 ${escapeHtml(String(stats.completedDay || 0))} 天</dd>
        <dt>连续学习</dt>
        <dd>${escapeHtml(String(stats.streakDays || 0))} 天</dd>
        <dt>当前阶段</dt>
        <dd>${escapeHtml(stats.currentPhase || "未开始")}</dd>
        <dt>生词本</dt>
        <dd>不稳 ${escapeHtml(String(counts.vague || 0))} · 不会 ${escapeHtml(String(counts.unknown || 0))}</dd>
        <dt>最近同步</dt>
        <dd>${escapeHtml(formatTime(detail.updatedAt || ""))}</dd>
      </dl>

      <h3 class="admin-card__title" style="margin-top:16px;">最近完成记录</h3>
      ${
        recentDays.length
          ? `<ul class="admin-list">
              ${recentDays
                .map(
                  (item) => `
                    <li>
                      第 ${escapeHtml(String(item.day || 0))} 天 · 熟 ${escapeHtml(String(item.knownCount || 0))} · 不稳 ${escapeHtml(
                        String(item.vagueCount || 0)
                      )} · 不会 ${escapeHtml(String(item.unknownCount || 0))}
                      <div class="admin-muted">${escapeHtml(item.todayStamp || "")} · ${escapeHtml(formatTime(item.completedAt || ""))}</div>
                    </li>
                  `
                )
                .join("")}
            </ul>`
          : `<div class="admin-empty">还没有同步到“完成一天”的记录。</div>`
      }
    `;
  }

  function formatTime(ts) {
    if (!ts) return "";
    const date = new Date(ts);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
})();

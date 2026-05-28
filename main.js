const {
  App,
  ItemView,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  requestUrl,
  Setting,
} = require("obsidian");

const VIEW_TYPE = "visual-task-planner-view";

const DEFAULT_DATA = {
  tasks: [
    {
      id: "sample-1",
      title: "论文研读计划",
      status: "doing",
      priority: "high",
      date: todayKey(),
      start: "09:30",
      end: "10:30",
      note: "精读并记录关键结论",
      done: false,
      createdAt: Date.now(),
    },
    {
      id: "sample-2",
      title: "网络编程学习计划",
      status: "todo",
      priority: "medium",
      date: todayKey(),
      start: "14:10",
      end: "15:10",
      note: "完成 TCP/IP 章节整理",
      done: false,
      createdAt: Date.now(),
    },
    {
      id: "sample-3",
      title: "整理 Obsidian 任务系统",
      status: "done",
      priority: "low",
      date: todayKey(),
      start: "20:00",
      end: "20:30",
      note: "检查看板和日历",
      done: true,
      createdAt: Date.now(),
    },
  ],
  settings: {
    weekStartsOn: 1,
    dayStart: "00:00",
    dayEnd: "24:00",
    slotMinutes: 15,
    barkEnabled: false,
    barkKey: "",
  },
  notificationLog: {},
};

const STATUSES = [
  { id: "todo", label: "待完成" },
  { id: "doing", label: "进行中" },
  { id: "paused", label: "搁置" },
  { id: "done", label: "已完成" },
];

const PRIORITIES = {
  high: { label: "高", icon: "🔥" },
  medium: { label: "中", icon: "📌" },
  low: { label: "低", icon: "🌱" },
};

const DEFAULT_ESTIMATE_MINUTES = 30;

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function uid() {
  return "task-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

function parseDate(dateKey) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function displayDate(dateKey) {
  const date = parseDate(dateKey);
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function weekDates(baseKey, startsOn) {
  const base = parseDate(baseKey);
  const day = base.getDay();
  const normalized = day === 0 ? 7 : day;
  const diff = normalized - startsOn;
  const start = addDays(base, -diff);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

function minutesOf(time) {
  if (time === "24:00") return 24 * 60;
  if (!time || !time.includes(":")) return null;
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

function timeFromMinutes(totalMinutes) {
  const hour = Math.floor(totalMinutes / 60);
  const minute = totalMinutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function clockTextFromMinutes(totalMinutes) {
  const normalized = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const hour = Math.floor(normalized / 60);
  const minute = normalized % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function clockText(time) {
  const minutes = minutesOf(time);
  return minutes === null ? time || "--:--" : clockTextFromMinutes(minutes);
}

function rangeLabel(range) {
  return `${clockText(range.start)}-${clockText(range.end)}`;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function durationText(task) {
  const start = minutesOf(task.start);
  const end = minutesOf(task.end);
  return rangeDurationText({ start: task.start, end: task.end });
}

function rangeDurationText(range) {
  const start = minutesOf(range.start);
  const end = minutesOf(range.end);
  if (start === null || end === null || end <= start) return "未规划";
  const mins = end - start;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (!hours) return `${rest}m`;
  if (!rest) return `${hours}h`;
  return `${hours}h ${rest}m`;
}

function normalizeEstimateMinutes(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return DEFAULT_ESTIMATE_MINUTES;
  return clamp(Math.round(numeric / 5) * 5, 5, 12 * 60);
}

function formatMinutesText(minutes) {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (!hours) return `${rest}m`;
  if (!rest) return `${hours}h`;
  return `${hours}h ${rest}m`;
}

function durationMinutesText(minutes) {
  return formatMinutesText(normalizeEstimateMinutes(minutes));
}

function scheduledMinutes(task) {
  return normalizeSchedules(task).reduce((sum, range) => {
    const start = minutesOf(range.start);
    const end = minutesOf(range.end);
    if (start === null || end === null || end <= start) return sum;
    return sum + end - start;
  }, 0);
}

function normalizeSchedules(task) {
  if (Array.isArray(task.schedules)) {
    return task.schedules
      .filter((item) => item && item.date)
      .map((item) => ({
        date: item.date,
        start: item.start || "",
        end: item.end || "",
      }));
  }
  if (task.date) {
    return [{ date: task.date, start: task.start || "", end: task.end || "" }];
  }
  return [];
}

function schedulesForDate(task, dateKey) {
  return normalizeSchedules(task).filter((item) => item.date === dateKey);
}

function taskOccursOnDate(task, dateKey) {
  return schedulesForDate(task, dateKey).length > 0;
}

function firstScheduleForDate(task, dateKey) {
  return schedulesForDate(task, dateKey)[0] || normalizeSchedules(task)[0] || {};
}

function plannedSchedulesForDate(task, dateKey) {
  return schedulesForDate(task, dateKey).filter((item) => item.start || item.end);
}

function scheduleSummary(task, dateKey) {
  const ranges = plannedSchedulesForDate(task, dateKey);
  if (!ranges.length) return "未排期";
  const text = ranges.slice(0, 2).map((item) => rangeLabel(item)).join(" / ");
  return ranges.length > 2 ? `${text} +${ranges.length - 2}` : text;
}

function totalDurationForDate(task, dateKey) {
  const mins = plannedSchedulesForDate(task, dateKey).reduce((sum, item) => {
    const start = minutesOf(item.start);
    const end = minutesOf(item.end);
    if (start === null || end === null || end <= start) return sum;
    return sum + end - start;
  }, 0);
  if (!mins) return "未规划";
  return rangeDurationText({ start: "00:00", end: timeFromMinutes(mins) });
}

function firstPlannedSchedule(task) {
  return normalizeSchedules(task)
    .filter((range) => range.date && range.start && range.end)
    .sort((a, b) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`))[0];
}

function compactDate(dateKey) {
  if (!dateKey) return "";
  const date = parseDate(dateKey);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function dateTimeFromSchedule(range) {
  const date = parseDate(range.date);
  const start = minutesOf(range.start);
  if (start === null) return null;
  date.setHours(0, start, 0, 0);
  return date;
}

function cleanBarkKey(value) {
  return String(value || "").trim().replace(/^https:\/\/api\.day\.app\//, "").replace(/^\/+|\/+$/g, "");
}

function setCleanDragImage(event, sourceEl) {
  const rect = sourceEl.getBoundingClientRect();
  const card = sourceEl.cloneNode(true);
  card.classList.add("vtp-drag-ghost");
  card.style.width = `${rect.width}px`;
  card.style.height = `${rect.height}px`;
  card.style.position = "fixed";
  card.style.left = "-1000px";
  card.style.top = "-1000px";
  card.style.pointerEvents = "none";
  document.body.appendChild(card);
  event.dataTransfer.setDragImage(card, Math.min(rect.width / 2, 80), Math.min(rect.height / 2, 24));
  window.setTimeout(() => card.remove(), 0);
}

function setInvisibleDragImage(event) {
  const ghost = document.createElement("canvas");
  ghost.width = 1;
  ghost.height = 1;
  event.dataTransfer.setDragImage(ghost, 0, 0);
}

function renderEstimateSlider(parent, draft) {
  draft.estimateMinutes = normalizeEstimateMinutes(draft.estimateMinutes);
  const wrap = parent.createDiv({ cls: "vtp-estimate-field" });
  const top = wrap.createDiv({ cls: "vtp-estimate-top" });
  top.createEl("label", { text: "预估时间" });
  const value = top.createEl("span", { text: durationMinutesText(draft.estimateMinutes) });
  const slider = wrap.createEl("input", {
    type: "range",
    attr: {
      min: "5",
      max: "720",
      step: "5",
      value: String(draft.estimateMinutes),
    },
  });
  slider.addEventListener("input", () => {
    draft.estimateMinutes = normalizeEstimateMinutes(slider.value);
    value.setText(durationMinutesText(draft.estimateMinutes));
  });
  return wrap;
}

class VisualTaskPlannerPlugin extends Plugin {
  async onload() {
    this.data = Object.assign({}, DEFAULT_DATA, await this.loadData());
    this.data.tasks = this.data.tasks || [];
    this.data.settings = Object.assign({}, DEFAULT_DATA.settings, this.data.settings || {});
    this.data.notificationLog = this.data.notificationLog || {};
    this.data.settings.dayStart = "08:00";
    this.data.settings.dayEnd = "28:00";
    this.data.settings.slotMinutes = 15;

    this.registerView(VIEW_TYPE, (leaf) => new PlannerView(leaf, this));

    this.addRibbonIcon("calendar-check", "打开任务规划", () => {
      this.activateView();
    });

    this.addCommand({
      id: "open-visual-task-planner",
      name: "打开任务规划面板",
      callback: () => this.activateView(),
    });

    this.addCommand({
      id: "add-visual-task",
      name: "新增任务",
      callback: () => new TaskModal(this.app, this, null, () => this.refreshViews()).open(),
    });

    this.addSettingTab(new PlannerSettingTab(this.app, this));
    this.startBarkReminderLoop();
  }

  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  async activateView() {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE);
    let leaf = leaves[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
  }

  async savePlannerData() {
    await this.saveData(this.data);
  }

  async upsertTask(task) {
    task.estimateMinutes = normalizeEstimateMinutes(task.estimateMinutes);
    const existing = this.data.tasks.findIndex((item) => item.id === task.id);
    if (existing >= 0) {
      this.data.tasks[existing] = task;
    } else {
      this.data.tasks.unshift(task);
    }
    await this.savePlannerData();
    this.refreshViews();
  }

  async deleteTask(taskId) {
    this.data.tasks = this.data.tasks.filter((task) => task.id !== taskId);
    await this.savePlannerData();
    this.refreshViews();
  }

  async updateTask(taskId, patch) {
    const task = this.data.tasks.find((item) => item.id === taskId);
    if (!task) return;
    if (Object.prototype.hasOwnProperty.call(patch, "estimateMinutes")) {
      patch.estimateMinutes = normalizeEstimateMinutes(patch.estimateMinutes);
    }
    Object.assign(task, patch);
    if (patch.status === "done") task.done = true;
    if (patch.status && patch.status !== "done") task.done = false;
    await this.savePlannerData();
    this.refreshViews();
  }

  refreshViews() {
    this.app.workspace.getLeavesOfType(VIEW_TYPE).forEach((leaf) => {
      if (leaf.view && leaf.view.render) leaf.view.render();
    });
  }

  startBarkReminderLoop() {
    this.checkBarkReminders();
    this.registerInterval(window.setInterval(() => this.checkBarkReminders(), 60 * 1000));
  }

  async checkBarkReminders() {
    const settings = this.data.settings || {};
    const barkKey = cleanBarkKey(settings.barkKey);
    if (!settings.barkEnabled || !barkKey) return;
    const now = new Date();
    const sent = this.data.notificationLog || {};
    let changed = false;
    for (const task of this.data.tasks || []) {
      if (!task || task.status === "done" || task.done) continue;
      const schedules = normalizeSchedules(task).filter((range) => range.date && range.start);
      for (let index = 0; index < schedules.length; index += 1) {
        const range = schedules[index];
        const startAt = dateTimeFromSchedule(range);
        if (!startAt) continue;
        const diffMinutes = (startAt.getTime() - now.getTime()) / 60000;
        for (const minutesBefore of [15, 5]) {
          if (diffMinutes > minutesBefore || diffMinutes <= minutesBefore - 1) continue;
          const key = `${task.id}:${range.date}:${range.start}:${index}:${minutesBefore}`;
          if (sent[key]) continue;
          sent[key] = Date.now();
          changed = true;
          await this.sendBarkReminder(barkKey, task, range, minutesBefore);
        }
      }
    }
    if (changed) {
      this.data.notificationLog = Object.fromEntries(
        Object.entries(sent)
          .filter(([, timestamp]) => Date.now() - Number(timestamp) < 14 * 24 * 60 * 60 * 1000)
          .slice(-500)
      );
      await this.savePlannerData();
    }
  }

  async sendBarkReminder(barkKey, task, range, minutesBefore) {
    const title = `任务提醒 · ${minutesBefore} 分钟后开始`;
    const body = `${task.title}\n时间：${displayDate(range.date)} ${rangeLabel(range)}${task.note ? `\n备注：${task.note}` : ""}`;
    const url = `https://api.day.app/${encodeURIComponent(barkKey)}/${encodeURIComponent(title)}/${encodeURIComponent(body)}`;
    try {
      await requestUrl({ url, method: "GET" });
    } catch (error) {
      console.error("Visual Task Planner Bark reminder failed", error);
      new Notice("Bark 推送失败，请检查 Key 或网络");
    }
  }

  async sendBarkTest() {
    const barkKey = cleanBarkKey(this.data.settings.barkKey);
    if (!barkKey) {
      new Notice("请先填写 Bark Key");
      return;
    }
    await this.sendBarkReminder(
      barkKey,
      { title: "Visual Task Planner 测试推送", note: "如果你收到这条通知，说明 Bark 已连接成功。" },
      { date: todayKey(), start: "00:00", end: "00:05" },
      5
    );
    new Notice("已发送 Bark 测试推送");
  }
}

class PlannerView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.selectedDate = todayKey();
    this.scheduleDrag = null;
    this.calendarResizeCleanup = null;
    this.dateRailCleanup = null;
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    return "任务规划";
  }

  getIcon() {
    return "calendar-check";
  }

  async onOpen() {
    this.render();
  }

  async onClose() {
    this.clearFloatingDrag();
    this.clearCalendarResize();
    this.clearDateRailMotion();
  }

  clearFloatingDrag() {
    this.scheduleDrag?.cleanup?.();
    this.scheduleDrag?.float?.remove();
    this.scheduleDrag = null;
    document.querySelectorAll(".vtp-schedule-float").forEach((item) => item.remove());
  }

  clearCalendarResize() {
    this.calendarResizeCleanup?.();
    this.calendarResizeCleanup = null;
  }

  clearDateRailMotion() {
    this.dateRailCleanup?.();
    this.dateRailCleanup = null;
  }

  render() {
    this.clearFloatingDrag();
    this.clearCalendarResize();
    this.clearDateRailMotion();
    const root = this.containerEl.children[1];
    root.empty();
    root.addClass("vtp-root");

    const shell = root.createDiv({ cls: "vtp-shell" });
    this.renderHeader(shell);

    const topLayout = shell.createDiv({ cls: "vtp-layout" });
    this.renderSidebar(topLayout);

    const main = topLayout.createDiv({ cls: "vtp-main" });
    this.renderBoard(main);

    this.renderCalendarPage(shell, true);
  }

  tasksForDate(dateKey = this.selectedDate) {
    return this.plugin.data.tasks.filter((task) => taskOccursOnDate(task, dateKey));
  }

  renderHeader(parent) {
    const header = parent.createDiv({ cls: "vtp-header" });
    const left = header.createDiv();
    left.createEl("div", { cls: "vtp-kicker", text: "Visual Task Planner" });
    left.createEl("h1", { text: "任务规划中心" });

    const actions = header.createDiv({ cls: "vtp-actions" });

    const addBtn = actions.createEl("button", { text: "新增任务", cls: "vtp-primary" });
    addBtn.addEventListener("click", () => {
      new TaskModal(this.app, this.plugin, { date: "", schedules: [] }, () => this.render()).open();
    });
  }

  renderDateSlider(parent) {
    const slider = parent.createDiv({ cls: "vtp-date-slider" });
    const prev = slider.createEl("button", { text: "‹", cls: "vtp-date-arrow" });
    const strip = slider.createDiv({ cls: "vtp-date-strip" });
    const next = slider.createEl("button", { text: "›", cls: "vtp-date-arrow" });

    prev.addEventListener("click", () => {
      this.selectedDate = formatDateKey(addDays(parseDate(this.selectedDate), -1));
      this.render();
    });
    next.addEventListener("click", () => {
      this.selectedDate = formatDateKey(addDays(parseDate(this.selectedDate), 1));
      this.render();
    });

    Array.from({ length: 9 }, (_, index) => addDays(parseDate(this.selectedDate), index - 4)).forEach((date) => {
      const key = formatDateKey(date);
      const button = strip.createEl("button", {
        cls: key === this.selectedDate ? "vtp-date-pill is-selected" : "vtp-date-pill",
      });
      button.createEl("span", { text: "日一二三四五六"[date.getDay()] });
      button.createEl("b", { text: `${date.getMonth() + 1}/${date.getDate()}` });
      button.addEventListener("click", () => {
        this.selectedDate = key;
        this.render();
      });
    });
  }

  renderCalendarDateRail(parent) {
    this.clearDateRailMotion();
    const rail = parent.createDiv({ cls: "vtp-cal-date-rail" });
    const strip = rail.createDiv({ cls: "vtp-cal-date-strip" });
    const base = parseDate(this.selectedDate);
    const dates = Array.from({ length: 31 }, (_, index) => addDays(base, index - 15));
    let disposed = false;
    let dragging = false;
    let pointerMoved = false;
    let startX = 0;
    let startScrollLeft = 0;
    let lastX = 0;
    let lastTime = 0;
    let velocity = 0;
    let momentumFrame = null;
    let scrollConfirmTimer = null;

    dates.forEach((date) => {
      const key = formatDateKey(date);
      const item = strip.createDiv({ cls: key === this.selectedDate ? "vtp-cal-date-item is-selected" : "vtp-cal-date-item" });
      item.dataset.date = key;
      item.createEl("span", { text: "日一二三四五六"[date.getDay()] });
      item.createEl("b", { text: `${date.getMonth() + 1}/${date.getDate()}` });
    });

    const centerSelected = () => {
      if (disposed) return;
      const selected = strip.querySelector(".vtp-cal-date-item.is-selected");
      if (!selected) return;
      const nextLeft = selected.offsetLeft - strip.clientWidth / 2 + selected.clientWidth / 2;
      if (Math.abs(strip.scrollLeft - nextLeft) > 1) strip.scrollLeft = nextLeft;
    };

    const selectCentered = () => {
      if (disposed) return;
      const rect = strip.getBoundingClientRect();
      const center = rect.left + rect.width / 2;
      let nearest = null;
      let distance = Infinity;
      strip.querySelectorAll(".vtp-cal-date-item").forEach((node) => {
        const itemRect = node.getBoundingClientRect();
        const itemCenter = itemRect.left + itemRect.width / 2;
        const nextDistance = Math.abs(itemCenter - center);
        if (nextDistance < distance) {
          distance = nextDistance;
          nearest = node;
        }
      });
      const nextDate = nearest?.dataset?.date;
      if (nextDate && nextDate !== this.selectedDate) {
        this.selectedDate = nextDate;
        this.render();
      } else if (nextDate) {
        centerSelected();
      }
    };

    const stopMomentum = () => {
      if (momentumFrame) {
        window.cancelAnimationFrame(momentumFrame);
        momentumFrame = null;
      }
    };

    const stopScrollConfirm = () => {
      if (scrollConfirmTimer) {
        window.clearTimeout(scrollConfirmTimer);
        scrollConfirmTimer = null;
      }
    };

    const queueScrollConfirm = () => {
      if (disposed || dragging || momentumFrame) return;
      stopScrollConfirm();
      scrollConfirmTimer = window.setTimeout(() => {
        scrollConfirmTimer = null;
        if (!disposed && !dragging && !momentumFrame) selectCentered();
      }, 140);
    };

    const startMomentum = () => {
      stopMomentum();
      stopScrollConfirm();
      let currentVelocity = velocity;
      let lastFrame = performance.now();
      const startedAt = lastFrame;
      const step = (now) => {
        if (disposed || dragging) {
          momentumFrame = null;
          return;
        }
        const elapsed = Math.min(32, now - lastFrame);
        lastFrame = now;
        const before = strip.scrollLeft;
        strip.scrollLeft -= currentVelocity * elapsed;
        const atBoundary = Math.abs(strip.scrollLeft - before) < 0.1;
        currentVelocity *= Math.pow(0.72, elapsed / 16);
        if (atBoundary || now - startedAt > 520 || Math.abs(currentVelocity) < 0.04) {
          momentumFrame = null;
          selectCentered();
          return;
        }
        momentumFrame = window.requestAnimationFrame(step);
      };
      momentumFrame = window.requestAnimationFrame(step);
    };

    strip.addEventListener("pointerdown", (event) => {
      stopMomentum();
      stopScrollConfirm();
      dragging = true;
      pointerMoved = false;
      startX = event.clientX;
      startScrollLeft = strip.scrollLeft;
      lastX = event.clientX;
      lastTime = performance.now();
      velocity = 0;
      strip.addClass("is-dragging");
      strip.setPointerCapture(event.pointerId);
    });

    strip.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      const delta = event.clientX - startX;
      if (Math.abs(delta) > 2) pointerMoved = true;
      strip.scrollLeft = startScrollLeft - delta;
      const now = performance.now();
      const elapsed = Math.max(1, now - lastTime);
      velocity = (event.clientX - lastX) / elapsed;
      lastX = event.clientX;
      lastTime = now;
    });

    strip.addEventListener("pointerup", (event) => {
      if (!dragging) return;
      dragging = false;
      strip.removeClass("is-dragging");
      if (strip.hasPointerCapture(event.pointerId)) strip.releasePointerCapture(event.pointerId);
      if (pointerMoved && Math.abs(velocity) > 0.08) startMomentum();
      else if (pointerMoved) selectCentered();
      else queueScrollConfirm();
    });

    strip.addEventListener("pointercancel", () => {
      dragging = false;
      strip.removeClass("is-dragging");
      stopMomentum();
      stopScrollConfirm();
    });
    strip.addEventListener("scroll", queueScrollConfirm, { passive: true });
    window.setTimeout(centerSelected, 0);
    this.dateRailCleanup = () => {
      disposed = true;
      dragging = false;
      stopMomentum();
      stopScrollConfirm();
    };
  }

  renderSidebar(parent) {
    const sidebar = parent.createDiv({ cls: "vtp-sidebar" });
    const quick = sidebar.createDiv({ cls: "vtp-panel vtp-quick" });
    quick.createEl("h2", { text: "快速记录" });
    const input = quick.createEl("input", {
      type: "text",
      placeholder: "你现在在做什么？",
    });

    const row = quick.createDiv({ cls: "vtp-inline" });
    const status = row.createEl("select");
    STATUSES.forEach((item) => {
      status.createEl("option", { value: item.id, text: item.label });
    });
    status.value = "todo";

    const priority = row.createEl("select");
    Object.entries(PRIORITIES).forEach(([id, item]) => {
      priority.createEl("option", { value: id, text: `${item.icon} ${item.label}` });
    });

    const estimate = row.createEl("select", { cls: "vtp-estimate-select" });
    [5, 10, 15, 20, 25, 30, 45, 60, 90, 120, 180, 240].forEach((minutes) => {
      estimate.createEl("option", { value: String(minutes), text: `预估 ${durationMinutesText(minutes)}` });
    });
    estimate.value = String(DEFAULT_ESTIMATE_MINUTES);

    const addQuickTask = async () => {
      const title = input.value.trim();
      if (!title) {
        new Notice("先写一个任务名称");
        input.focus();
        return;
      }
      await this.plugin.upsertTask({
        id: uid(),
        title,
        status: status.value,
        priority: priority.value,
        date: "",
        start: "",
        end: "",
        schedules: [],
        estimateMinutes: normalizeEstimateMinutes(estimate.value),
        note: "",
        done: false,
        createdAt: Date.now(),
      });
      input.value = "";
      input.focus();
    };

    input.addEventListener("keydown", async (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      await addQuickTask();
    });

    const add = quick.createEl("button", { text: "加入任务", cls: "vtp-primary vtp-wide" });
    add.addEventListener("click", addQuickTask);

    const summary = sidebar.createDiv({ cls: "vtp-panel" });
    summary.createEl("h2", { text: "任务汇总" });
    this.renderStatusStats(summary, this.plugin.data.tasks);

  }

  renderTimeline(parent) {
    const timeline = parent.createDiv({ cls: "vtp-panel vtp-timeline" });
    timeline.createEl("h2", { text: "时间规划" });
    timeline.createEl("div", { cls: "vtp-timeline-date", text: displayDate(this.selectedDate) });
    const tasks = this.tasksForDate();
    const plannedItems = tasks
      .flatMap((task) => plannedSchedulesForDate(task, this.selectedDate).map((range) => ({ task, range })))
      .sort((a, b) => (a.range.start || "99:99").localeCompare(b.range.start || "99:99"));
    if (!plannedItems.length) {
      timeline.createDiv({ cls: "vtp-empty", text: "还没有安排具体时间" });
    }
    plannedItems.forEach(({ task, range }) => {
      const item = timeline.createDiv({ cls: "vtp-time-item" });
      item.createEl("span", { cls: "vtp-time", text: rangeLabel(range) });
      const body = item.createDiv({ cls: "vtp-time-body" });
      body.createEl("strong", { text: task.title });
      body.createEl("small", { text: rangeDurationText(range) });
      item.addEventListener("click", () => new TaskModal(this.app, this.plugin, task, () => this.render()).open());
    });
  }

  statCard(parent, number, label) {
    const card = parent.createDiv({ cls: "vtp-stat" });
    card.createEl("b", { text: number });
    card.createEl("span", { text: label });
  }

  renderStatusStats(parent, tasks) {
    const stats = parent.createDiv({ cls: "vtp-stats vtp-stats-four" });
    STATUSES.forEach((status) => {
      const count = tasks.filter((task) => task.status === status.id).length;
      this.statCard(stats, String(count), status.label);
    });
  }

  renderBoard(parent) {
    const boardWrap = parent.createDiv({ cls: "vtp-board-wrap" });
    const toolbar = boardWrap.createDiv({ cls: "vtp-toolbar" });
    toolbar.createEl("h2", { text: "任务看板" });
    const hint = toolbar.createDiv({ cls: "vtp-hint", text: "拖动卡片可改变状态" });

    const board = boardWrap.createDiv({ cls: "vtp-board" });
    STATUSES.forEach((status) => {
      const col = board.createDiv({ cls: "vtp-column" });
      col.dataset.status = status.id;
      const colHead = col.createDiv({ cls: "vtp-column-head" });
      colHead.createEl("h3", { text: status.label });
      const count = this.plugin.data.tasks.filter((task) => task.status === status.id).length;
      colHead.createEl("span", { text: String(count) });

      col.addEventListener("dragover", (event) => {
        event.preventDefault();
        col.addClass("is-over");
      });
      col.addEventListener("dragleave", () => col.removeClass("is-over"));
      col.addEventListener("drop", async (event) => {
        event.preventDefault();
        col.removeClass("is-over");
        const id = event.dataTransfer.getData("text/plain");
        await this.plugin.updateTask(id, { status: status.id });
      });

      const list = col.createDiv({ cls: "vtp-card-list" });
      const tasks = this.plugin.data.tasks
        .filter((task) => task.status === status.id)
        .sort((a, b) => priorityWeight(a.priority) - priorityWeight(b.priority));
      if (!tasks.length) {
        list.createDiv({ cls: "vtp-empty", text: "暂无任务" });
      }
      tasks.forEach((task) => this.renderTaskCard(list, task));
    });
  }

  renderTaskCard(parent, task) {
    const card = parent.createDiv({ cls: "vtp-task-card" });
    card.draggable = true;
    card.dataset.taskId = task.id;
    card.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData("text/plain", task.id);
      event.dataTransfer.setData("application/x-vtp-task", JSON.stringify({ taskId: task.id }));
      event.dataTransfer.effectAllowed = "move";
      setCleanDragImage(event, card);
    });

    const top = card.createDiv({ cls: "vtp-card-top" });
    const title = top.createEl("button", { cls: "vtp-card-title", text: task.title });
    title.addEventListener("click", () => new TaskModal(this.app, this.plugin, task, () => this.render()).open());

    const done = top.createEl("button", {
      cls: task.status === "done" ? "vtp-done is-on" : "vtp-done",
      text: task.status === "done" ? "✓" : "○",
    });
    done.addEventListener("click", async (event) => {
      event.stopPropagation();
      await this.plugin.updateTask(task.id, {
        status: task.status === "done" ? "todo" : "done",
      });
    });

    const meta = card.createDiv({ cls: "vtp-meta" });
    const priority = PRIORITIES[task.priority] || PRIORITIES.medium;
    meta.createEl("span", { text: `${priority.icon} ${priority.label}` });
    meta.createEl("span", { text: `预估时间：${durationMinutesText(task.estimateMinutes)}` });
    const plannedMinutes = scheduledMinutes(task);
    meta.createEl("span", { text: `已排时间：${formatMinutesText(plannedMinutes)}` });

    if (task.note) {
      card.createDiv({ cls: "vtp-note", text: task.note });
    }
  }

  renderWeek(parent) {
    const week = parent.createDiv({ cls: "vtp-week" });
    const head = week.createDiv({ cls: "vtp-week-head" });
    const title = head.createEl("button", { text: "计划日历", cls: "vtp-week-title-button" });
    title.addEventListener("click", () => {
      this.mode = "calendar";
      this.render();
    });
    const nav = head.createDiv({ cls: "vtp-inline" });
    const open = nav.createEl("button", { text: "打开日历", cls: "vtp-primary" });
    open.addEventListener("click", () => {
      this.mode = "calendar";
      this.render();
    });
    const prev = nav.createEl("button", { text: "←", cls: "vtp-ghost" });
    const next = nav.createEl("button", { text: "→", cls: "vtp-ghost" });
    prev.addEventListener("click", () => {
      this.selectedDate = formatDateKey(addDays(parseDate(this.selectedDate), -7));
      this.render();
    });
    next.addEventListener("click", () => {
      this.selectedDate = formatDateKey(addDays(parseDate(this.selectedDate), 7));
      this.render();
    });

    const grid = week.createDiv({ cls: "vtp-week-grid" });
    weekDates(this.selectedDate, this.plugin.data.settings.weekStartsOn).forEach((date) => {
      const key = formatDateKey(date);
      const day = grid.createDiv({ cls: key === this.selectedDate ? "vtp-day is-selected" : "vtp-day" });
      day.addEventListener("click", () => {
        this.selectedDate = key;
        this.render();
      });
      day.createEl("h3", { text: `${"日一二三四五六"[date.getDay()]} ${date.getMonth() + 1}/${date.getDate()}` });
      const tasks = this.plugin.data.tasks
        .filter((task) => taskOccursOnDate(task, key))
        .sort((a, b) => (firstScheduleForDate(a, key).start || "99:99").localeCompare(firstScheduleForDate(b, key).start || "99:99"));
      if (!tasks.length) day.createDiv({ cls: "vtp-empty", text: "暂无任务" });
      const chips = tasks.flatMap((task) => {
        const ranges = plannedSchedulesForDate(task, key);
        if (!ranges.length) return [{ task, range: { start: "□", end: "" } }];
        return ranges.map((range) => ({ task, range }));
      });
      chips.slice(0, 5).forEach(({ task, range }) => {
        const chip = day.createDiv({ cls: `vtp-chip priority-${task.priority || "medium"}` });
        chip.createEl("span", { text: range.start || "□" });
        chip.createEl("b", { text: task.title });
      });
      if (chips.length > 5) {
        day.createDiv({ cls: "vtp-more", text: `+${chips.length - 5} more` });
      }
    });
  }

  renderCalendarPage(parent, integrated = false) {
    const dayStart = 8 * 60;
    const dayEnd = 28 * 60;
    const slot = this.plugin.data.settings.slotMinutes || 15;
    const minRange = slot;
    const total = dayEnd - dayStart;
    const hourHeight = 48;
    const totalHeight = ((dayEnd - dayStart) / 60) * hourHeight;
    const dates = weekDates(this.selectedDate, this.plugin.data.settings.weekStartsOn);
    const now = new Date();
    const today = todayKey();
    const currentMinute = now.getHours() * 60 + now.getMinutes();
    const markerMinute = currentMinute < dayStart ? currentMinute + 24 * 60 : currentMinute;
    const showNowMarker = dates.some((date) => formatDateKey(date) === today) && markerMinute >= dayStart && markerMinute <= dayEnd;
    const nowTop = `${((markerMinute - dayStart) / total) * 100}%`;

    const section = parent.createDiv({ cls: integrated ? "vtp-calendar-section is-integrated" : "vtp-calendar-section" });
    const header = section.createDiv({ cls: "vtp-cal-header" });
    const left = header.createDiv({ cls: "vtp-cal-title" });
    if (!integrated) {
      const back = left.createEl("button", { text: "←", cls: "vtp-ghost" });
      back.addEventListener("click", () => this.render());
    }
    const titleGroup = left.createDiv();
    titleGroup.createEl("div", { cls: "vtp-kicker", text: "Weekly Planning" });
    titleGroup.createEl("h1", { text: "计划日历" });

    const mobileToday = header.createDiv({ cls: "vtp-cal-mobile-today" });
    this.renderCalendarToday(mobileToday);

    const actions = header.createDiv({ cls: "vtp-actions" });
    const todayBtn = actions.createEl("button", { text: "Today", cls: "vtp-ghost vtp-cal-today-button" });
    todayBtn.addEventListener("click", () => {
      this.selectedDate = todayKey();
      this.render();
    });
    this.renderCalendarDateRail(actions);
    const prev = actions.createEl("button", { text: "←", cls: "vtp-ghost" });
    const next = actions.createEl("button", { text: "→", cls: "vtp-ghost" });
    prev.addEventListener("click", () => {
      this.selectedDate = formatDateKey(addDays(parseDate(this.selectedDate), -7));
      this.render();
    });
    next.addEventListener("click", () => {
      this.selectedDate = formatDateKey(addDays(parseDate(this.selectedDate), 7));
      this.render();
    });

    const layout = section.createDiv({ cls: "vtp-cal-layout" });
    this.renderCalendarToday(layout);

    const calendar = layout.createDiv({ cls: "vtp-cal-main" });
    const grid = calendar.createDiv({ cls: "vtp-cal-grid" });
    grid.style.setProperty("--vtp-cal-height", `${totalHeight}px`);

    const corner = grid.createDiv({ cls: "vtp-cal-corner" });
    corner.createEl("span", { text: "GMT+8" });
    dates.forEach((date) => {
      const key = formatDateKey(date);
      const dayHead = grid.createDiv({ cls: key === this.selectedDate ? "vtp-cal-day-head is-selected" : "vtp-cal-day-head" });
      dayHead.createEl("span", { text: `周${"日一二三四五六"[date.getDay()]}` });
      dayHead.createEl("b", { text: String(date.getDate()) });
    });

    const axis = grid.createDiv({ cls: "vtp-cal-axis" });
    for (let minute = dayStart; minute <= dayEnd; minute += 60) {
      const overlapsNowLabel = showNowMarker && Math.abs(minute - markerMinute) < 28;
      const label = axis.createEl("span", {
        text: clockTextFromMinutes(minute),
        cls: [minute === dayEnd ? "is-end" : "", overlapsNowLabel ? "is-now-overlap" : ""].filter(Boolean).join(" "),
      });
      label.style.top = `${((minute - dayStart) / total) * 100}%`;
    }
    if (showNowMarker) {
      const nowLabel = axis.createEl("span", { text: clockTextFromMinutes(markerMinute), cls: "vtp-now-label" });
      nowLabel.style.top = nowTop;
    }

    dates.forEach((date) => {
      const key = formatDateKey(date);
      const col = grid.createDiv({ cls: "vtp-cal-column" });
      col.dataset.date = key;
      for (let minute = dayStart; minute <= dayEnd; minute += 60) {
        const line = col.createDiv({ cls: "vtp-cal-line" });
        line.style.top = `${((minute - dayStart) / total) * 100}%`;
      }
      if (showNowMarker) {
        const nowLine = col.createDiv({ cls: key === today ? "vtp-now-line is-today" : "vtp-now-line" });
        nowLine.style.top = nowTop;
        if (key === today) nowLine.createDiv({ cls: "vtp-now-dot" });
      }
      this.attachCalendarSelection(col, key, dayStart, dayEnd, slot, minRange, total);
      this.attachCalendarDrop(col, key, dayStart, dayEnd, slot, total);
      this.renderCalendarBlocks(col, key, dayStart, dayEnd, total);
    });
  }

  bindAdaptiveCalendarHeight(grid, integrated) {
    const applyHeight = () => {
      if (!grid.isConnected) return;
      const rect = grid.getBoundingClientRect();
      const bottomGap = integrated ? 18 : 28;
      const available = Math.floor(window.innerHeight - rect.top - bottomGap);
      const minHeight = integrated ? 260 : 520;
      const maxHeight = integrated ? 1100 : 1200;
      const height = clamp(Number.isFinite(available) ? available : 520, minHeight, maxHeight);
      grid.style.setProperty("--vtp-cal-height", `${height}px`);
    };
    const onResize = () => window.requestAnimationFrame(applyHeight);
    window.requestAnimationFrame(applyHeight);
    window.addEventListener("resize", onResize);
    this.calendarResizeCleanup = () => window.removeEventListener("resize", onResize);
  }

  renderCalendarToday(parent) {
    const panel = parent.createDiv({ cls: "vtp-cal-today" });
    panel.createEl("h2", { text: "当日计划" });
    panel.createEl("div", { cls: "vtp-timeline-date", text: displayDate(this.selectedDate) });
    const plannedItems = this.plugin.data.tasks
      .flatMap((task) => plannedSchedulesForDate(task, this.selectedDate).map((range) => ({ task, range })))
      .sort((a, b) => (a.range.start || "99:99").localeCompare(b.range.start || "99:99"));
    const plannedTasks = Array.from(new Map(plannedItems.map(({ task }) => [task.id, task])).values());
    this.renderStatusStats(panel, plannedTasks);

    const list = panel.createDiv({ cls: "vtp-cal-today-list" });
    if (!plannedItems.length) {
      list.createDiv({ cls: "vtp-empty", text: "当天还没有计划" });
    }
    plannedItems.forEach(({ task, range }) => {
      const item = list.createDiv({ cls: "vtp-cal-task-row" });
      item.createEl("b", { text: task.title });
      item.createEl("span", { text: rangeLabel(range) });
      item.addEventListener("click", () => new TaskModal(this.app, this.plugin, task, () => this.render()).open());
    });
  }

  minuteFromCalendarEvent(event, column, dayStart, dayEnd, slot) {
    const rect = column.getBoundingClientRect();
    const total = dayEnd - dayStart;
    const ratio = clamp((event.clientY - rect.top) / rect.height, 0, 1);
    const raw = dayStart + ratio * total;
    return clamp(Math.round(raw / slot) * slot, dayStart, dayEnd);
  }

  attachCalendarSelection(column, dateKey, dayStart, dayEnd, slot, minRange, total) {
    let anchor = null;
    let preview = null;
    const renderPreview = (start, end) => {
      if (!preview) {
        preview = column.createDiv({ cls: "vtp-cal-preview" });
      }
      preview.style.top = `${((start - dayStart) / total) * 100}%`;
      preview.style.height = `${((end - start) / total) * 100}%`;
      preview.setText(`${clockTextFromMinutes(start)} - ${clockTextFromMinutes(end)}`);
    };

    column.addEventListener("pointerdown", (event) => {
      if (event.target.closest(".vtp-cal-event")) return;
      event.preventDefault();
      anchor = clamp(this.minuteFromCalendarEvent(event, column, dayStart, dayEnd, slot), dayStart, dayEnd - minRange);
      renderPreview(anchor, Math.min(anchor + minRange, dayEnd));
      column.setPointerCapture(event.pointerId);
    });

    column.addEventListener("pointermove", (event) => {
      if (anchor === null) return;
      const current = this.minuteFromCalendarEvent(event, column, dayStart, dayEnd, slot);
      const start = Math.min(anchor, current);
      const end = Math.max(anchor, current);
      renderPreview(start, end === start ? start + minRange : end);
    });

    column.addEventListener("pointerup", (event) => {
      if (anchor === null) return;
      const current = this.minuteFromCalendarEvent(event, column, dayStart, dayEnd, slot);
      const start = clamp(Math.min(anchor, current), dayStart, dayEnd - minRange);
      const end = Math.max(anchor, current);
      const finalEnd = clamp(end === start ? start + minRange : end, start + minRange, dayEnd);
      anchor = null;
      if (preview) {
        preview.remove();
        preview = null;
      }
      if (column.hasPointerCapture(event.pointerId)) column.releasePointerCapture(event.pointerId);
      new TaskModal(
        this.app,
        this.plugin,
        {
          date: dateKey,
          start: timeFromMinutes(start),
          end: timeFromMinutes(finalEnd),
          schedules: [{ date: dateKey, start: timeFromMinutes(start), end: timeFromMinutes(finalEnd) }],
          status: "todo",
          priority: "medium",
        },
        () => this.render()
      ).open();
    });

    column.addEventListener("pointercancel", () => {
      anchor = null;
      if (preview) {
        preview.remove();
        preview = null;
      }
    });
  }

  attachCalendarDrop(column, dateKey, dayStart, dayEnd, slot, total) {
    column.addEventListener("dragover", (event) => {
      event.preventDefault();
      column.addClass("is-drop-target");
    });
    column.addEventListener("dragleave", () => column.removeClass("is-drop-target"));
    column.addEventListener("drop", async (event) => {
      event.preventDefault();
      column.removeClass("is-drop-target");
      const raw = event.dataTransfer.getData("application/x-vtp-schedule");
      const taskRaw = event.dataTransfer.getData("application/x-vtp-task");
      if (!raw && !taskRaw) return;
      if (this.scheduleDrag) this.scheduleDrag.dropped = true;
      const data = raw ? JSON.parse(raw) : JSON.parse(taskRaw);
      const task = this.plugin.data.tasks.find((item) => item.id === data.taskId);
      if (!task) return;
      task.schedules = normalizeSchedules(task);
      let range = raw ? task.schedules[data.scheduleIndex] : null;
      const start = this.minuteFromCalendarEvent(event, column, dayStart, dayEnd, slot);
      if (!range) {
        const estimate = normalizeEstimateMinutes(task.estimateMinutes);
        range = { date: dateKey, start: timeFromMinutes(start), end: timeFromMinutes(Math.min(start + estimate, dayEnd)) };
        task.schedules.push(range);
      }
      const oldStart = minutesOf(range.start) ?? start;
      const oldEnd = minutesOf(range.end) ?? oldStart + 60;
      const duration = Math.max(slot, oldEnd - oldStart);
      const nextStart = clamp(start, dayStart, dayEnd - duration);
      range.date = dateKey;
      range.start = timeFromMinutes(nextStart);
      range.end = timeFromMinutes(nextStart + duration);
      const first = task.schedules[0] || { date: "", start: "", end: "" };
      task.date = first.date || "";
      task.start = first.start || "";
      task.end = first.end || "";
      await this.plugin.savePlannerData();
      this.render();
    });
  }

  async removeSchedule(taskId, scheduleIndex) {
    const task = this.plugin.data.tasks.find((item) => item.id === taskId);
    if (!task) return;
    task.schedules = normalizeSchedules(task);
    if (scheduleIndex < 0 || scheduleIndex >= task.schedules.length) return;
    task.schedules.splice(scheduleIndex, 1);
    const first = task.schedules[0] || { date: "", start: "", end: "" };
    task.date = first.date || "";
    task.start = first.start || "";
    task.end = first.end || "";
    await this.plugin.savePlannerData();
    this.render();
  }

  updateScheduleCancelHint(event) {
    if (!this.scheduleDrag) return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const outsideTimeline = !target?.closest?.(".vtp-cal-main");
    this.scheduleDrag.outside = outsideTimeline;
    this.scheduleDrag.block?.toggleClass("is-outside-cancel", outsideTimeline);
    const float = this.scheduleDrag.float;
    if (!float) return;
    float.toggleClass("is-cancel", outsideTimeline);
    float.style.left = `${event.clientX - (this.scheduleDrag.anchorX || 0)}px`;
    float.style.top = `${event.clientY - (this.scheduleDrag.anchorY || 0)}px`;
  }

  createScheduleFloat(block, event) {
    const rect = block.getBoundingClientRect();
    const float = document.createElement("div");
    float.className = "vtp-schedule-float";
    const card = block.cloneNode(true);
    card.classList.remove("is-dragging", "is-outside-cancel");
    card.classList.add("vtp-schedule-float-card");
    card.style.width = `${rect.width}px`;
    card.style.height = `${rect.height}px`;
    float.appendChild(card);
    const hint = document.createElement("div");
    hint.className = "vtp-schedule-float-hint";
    hint.textContent = "松开即取消此排期";
    float.appendChild(hint);
    const anchorX = clamp(event.clientX - rect.left, 0, rect.width);
    const anchorY = clamp(event.clientY - rect.top, 0, rect.height);
    float.style.left = `${event.clientX - anchorX}px`;
    float.style.top = `${event.clientY - anchorY}px`;
    document.body.appendChild(float);
    return { float, anchorX, anchorY };
  }

  async moveScheduleToPointer(taskId, scheduleIndex, event, dayStart, dayEnd, slot, offsetY = 0) {
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const column = target?.closest?.(".vtp-cal-column");
    if (!column) return false;
    const task = this.plugin.data.tasks.find((item) => item.id === taskId);
    if (!task) return false;
    task.schedules = normalizeSchedules(task);
    const range = task.schedules[scheduleIndex];
    if (!range) return false;
    const rect = column.getBoundingClientRect();
    const total = dayEnd - dayStart;
    const ratio = clamp((event.clientY - offsetY - rect.top) / rect.height, 0, 1);
    const raw = dayStart + ratio * total;
    const start = clamp(Math.round(raw / slot) * slot, dayStart, dayEnd);
    const oldStart = minutesOf(range.start) ?? start;
    const oldEnd = minutesOf(range.end) ?? oldStart + 60;
    const duration = Math.max(slot, oldEnd - oldStart);
    const nextStart = clamp(start, dayStart, dayEnd - duration);
    range.date = column.dataset.date;
    range.start = timeFromMinutes(nextStart);
    range.end = timeFromMinutes(nextStart + duration);
    const first = task.schedules[0] || { date: "", start: "", end: "" };
    task.date = first.date || "";
    task.start = first.start || "";
    task.end = first.end || "";
    await this.plugin.savePlannerData();
    this.render();
    return true;
  }

  async resizeScheduleEndToPointer(taskId, scheduleIndex, event, column, dayStart, dayEnd, slot) {
    const task = this.plugin.data.tasks.find((item) => item.id === taskId);
    if (!task) return false;
    task.schedules = normalizeSchedules(task);
    const range = task.schedules[scheduleIndex];
    if (!range) return false;
    const start = minutesOf(range.start);
    if (start === null) return false;
    const end = this.minuteFromCalendarEvent(event, column, dayStart, dayEnd, slot);
    range.end = timeFromMinutes(clamp(end, start + slot, dayEnd));
    const first = task.schedules[0] || { date: "", start: "", end: "" };
    task.date = first.date || "";
    task.start = first.start || "";
    task.end = first.end || "";
    await this.plugin.savePlannerData();
    this.render();
    return true;
  }

  async finishScheduleDrag(event, dayStart, dayEnd) {
    if (!this.scheduleDrag) return false;
    this.updateScheduleCancelHint(event);
    const drag = this.scheduleDrag;
    drag.cleanup?.();
    if (drag.block?.hasPointerCapture?.(event.pointerId)) drag.block.releasePointerCapture(event.pointerId);
    drag.block?.removeClass("is-dragging");
    drag.block?.removeClass("is-outside-cancel");
    this.scheduleDrag = null;
    drag.float?.remove();
    if (drag.outside) {
      drag.block?.remove();
      await this.removeSchedule(drag.taskId, drag.scheduleIndex);
      return true;
    }
    if (drag.moved) {
      await this.moveScheduleToPointer(drag.taskId, drag.scheduleIndex, event, dayStart, dayEnd, this.plugin.data.settings.slotMinutes || 15, drag.anchorY);
    }
    return drag.moved;
  }

  renderCalendarBlocks(column, dateKey, dayStart, dayEnd, total) {
    const events = [];
    this.plugin.data.tasks.forEach((task) => {
      task.schedules = normalizeSchedules(task);
      task.schedules.forEach((range, index) => {
        if (range.date !== dateKey || !range.start || !range.end) return;
        const start = minutesOf(range.start);
        const end = minutesOf(range.end);
        if (start === null || end === null || end <= start) return;
        events.push({ task, range, index, start, end });
      });
    });

    const groups = [];
    events
      .sort((a, b) => a.start - b.start || a.end - b.end)
      .forEach((eventItem) => {
        const group = groups.find((item) => eventItem.start < item.end && eventItem.end > item.start);
        if (group) {
          group.items.push(eventItem);
          group.start = Math.min(group.start, eventItem.start);
          group.end = Math.max(group.end, eventItem.end);
        } else {
          groups.push({ start: eventItem.start, end: eventItem.end, items: [eventItem] });
        }
      });

    const positioned = [];
    groups.forEach((group) => {
      const columnEnds = [];
      group.items
        .sort((a, b) => a.start - b.start || a.end - b.end)
        .forEach((eventItem) => {
          let lane = columnEnds.findIndex((end) => eventItem.start >= end);
          if (lane < 0) {
            lane = columnEnds.length;
            columnEnds.push(eventItem.end);
          } else {
            columnEnds[lane] = eventItem.end;
          }
          eventItem.lane = lane;
        });
      const laneCount = Math.max(1, columnEnds.length);
      group.items.forEach((eventItem) => positioned.push(Object.assign(eventItem, { laneCount })));
    });

    positioned.forEach(({ task, range, index, start, end, lane, laneCount }) => {
        const block = column.createDiv({ cls: `vtp-cal-event priority-${task.priority || "medium"}` });
        block.draggable = false;
        block.style.top = `${((start - dayStart) / total) * 100}%`;
        block.style.height = `${((end - start) / total) * 100}%`;
        if (laneCount > 1) {
          const width = 100 / laneCount;
          block.style.left = `calc(${lane * width}% + 3px)`;
          block.style.right = `calc(${100 - (lane + 1) * width}% + 3px)`;
        }
        if (end - start < 60) block.addClass("is-compact");
        block.createEl("b", { text: task.title });
        block.createEl("span", { text: rangeLabel(range) });
        const resizeHandle = block.createDiv({ cls: "vtp-cal-resize-handle" });
        let suppressClick = false;
        let resizing = false;
        const previewResize = (event) => {
          const nextEnd = this.minuteFromCalendarEvent(event, column, dayStart, dayEnd, this.plugin.data.settings.slotMinutes || 15);
          const height = ((clamp(nextEnd, start + (this.plugin.data.settings.slotMinutes || 15), dayEnd) - start) / total) * 100;
          block.style.height = `${height}%`;
        };
        resizeHandle.addEventListener("pointerdown", (event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          resizing = true;
          suppressClick = true;
          block.addClass("is-resizing");
          resizeHandle.setPointerCapture(event.pointerId);
          const onWindowPointerMove = (moveEvent) => {
            if (!resizing) return;
            previewResize(moveEvent);
          };
          const onWindowPointerUp = async (upEvent) => {
            if (!resizing) return;
            resizing = false;
            window.removeEventListener("pointermove", onWindowPointerMove, true);
            window.removeEventListener("pointerup", onWindowPointerUp, true);
            if (resizeHandle.hasPointerCapture(upEvent.pointerId)) resizeHandle.releasePointerCapture(upEvent.pointerId);
            block.removeClass("is-resizing");
            await this.resizeScheduleEndToPointer(task.id, index, upEvent, column, dayStart, dayEnd, this.plugin.data.settings.slotMinutes || 15);
          };
          window.addEventListener("pointermove", onWindowPointerMove, true);
          window.addEventListener("pointerup", onWindowPointerUp, true);
        });
        block.addEventListener("click", (event) => {
          if (suppressClick) {
            suppressClick = false;
            event.preventDefault();
            return;
          }
          this.openInlineTaskEditor(task, range, block);
        });
        block.addEventListener("pointerdown", (event) => {
          if (event.button !== 0) return;
          if (event.target?.closest?.(".vtp-cal-resize-handle")) return;
          event.preventDefault();
          event.stopPropagation();
          const { float, anchorX, anchorY } = this.createScheduleFloat(block, event);
          this.scheduleDrag = { taskId: task.id, scheduleIndex: index, dropped: false, outside: false, block, float, anchorX, anchorY, moved: false };
          block.addClass("is-dragging");
          block.setPointerCapture(event.pointerId);
          const onWindowPointerMove = (moveEvent) => {
            if (!this.scheduleDrag || this.scheduleDrag.block !== block) return;
            this.scheduleDrag.moved = true;
            this.updateScheduleCancelHint(moveEvent);
          };
          const onWindowPointerUp = async (upEvent) => {
            if (!this.scheduleDrag || this.scheduleDrag.block !== block) return;
            suppressClick = !!this.scheduleDrag.moved;
            await this.finishScheduleDrag(upEvent, dayStart, dayEnd);
          };
          const cleanup = () => {
            window.removeEventListener("pointermove", onWindowPointerMove, true);
            window.removeEventListener("pointerup", onWindowPointerUp, true);
          };
          this.scheduleDrag.cleanup = cleanup;
          window.addEventListener("pointermove", onWindowPointerMove, true);
          window.addEventListener("pointerup", onWindowPointerUp, true);
        });
        block.addEventListener("pointermove", (event) => {
          if (!this.scheduleDrag || this.scheduleDrag.block !== block) return;
          this.scheduleDrag.moved = true;
          this.updateScheduleCancelHint(event);
        });
        block.addEventListener("pointerup", async (event) => {
          if (!this.scheduleDrag || this.scheduleDrag.block !== block) return;
          suppressClick = !!this.scheduleDrag.moved;
          await this.finishScheduleDrag(event, dayStart, dayEnd);
        });
        block.addEventListener("pointercancel", () => {
          if (!this.scheduleDrag || this.scheduleDrag.block !== block) return;
          this.scheduleDrag.cleanup?.();
          block.removeClass("is-dragging");
          block.removeClass("is-outside-cancel");
          this.scheduleDrag.float?.remove();
          this.scheduleDrag = null;
        });
    });
  }

  openInlineTaskEditor(task, range, anchorEl) {
    this.containerEl.querySelectorAll(".vtp-inline-editor").forEach((node) => node.remove());

    const draft = Object.assign(
      {
        id: uid(),
        title: "",
        status: "todo",
        priority: "medium",
        date: range?.date || todayKey(),
        start: range?.start || "",
        end: range?.end || "",
        estimateMinutes: DEFAULT_ESTIMATE_MINUTES,
        note: "",
        done: false,
        createdAt: Date.now(),
      },
      task || {}
    );
    draft.schedules = normalizeSchedules(draft);

    if (!draft.schedules.length) {
      draft.schedules.push({ date: range?.date || todayKey(), start: range?.start || "", end: range?.end || "" });
    }
    draft.date = range?.date || draft.schedules[0]?.date || todayKey();

    const editor = this.containerEl.createDiv({ cls: "vtp-inline-editor" });
    const viewRect = this.containerEl.getBoundingClientRect();
    const blockRect = anchorEl.getBoundingClientRect();
    const editorWidth = Math.min(480, Math.max(360, viewRect.width - 32));
    const editorHeight = Math.min(720, Math.max(480, window.innerHeight - 96));
    const rangeDate = parseDate(range?.date || draft.date || todayKey());
    const dayIndex = rangeDate.getDay() === 0 ? 7 : rangeDate.getDay();
    const preferRight = dayIndex <= 2;
    const rawLeft = preferRight ? blockRect.right + 18 : blockRect.left - editorWidth - 18;
    const minLeft = viewRect.left + 16;
    const maxLeft = Math.max(minLeft, viewRect.right - editorWidth - 16);
    const maxTop = Math.max(viewRect.top + 56, window.innerHeight - editorHeight - 16);
    editor.style.width = `${editorWidth}px`;
    editor.style.left = `${clamp(rawLeft, minLeft, maxLeft)}px`;
    editor.style.top = `${clamp(blockRect.top - 18, viewRect.top + 56, maxTop)}px`;

    const head = editor.createDiv({ cls: "vtp-inline-editor-head" });
    head.createEl("h3", { text: "编辑任务" });
    const close = head.createEl("button", { text: "×", cls: "vtp-inline-close" });
    close.addEventListener("click", () => editor.remove());

    const makeField = (labelText, inputEl) => {
      const row = editor.createDiv({ cls: "vtp-inline-field" });
      row.createEl("label", { text: labelText });
      row.appendChild(inputEl);
      return inputEl;
    };

    const titleInput = makeField("任务名称", document.createElement("input"));
    titleInput.type = "text";
    titleInput.value = draft.title || "";
    renderEstimateSlider(editor, draft);

    const dateHost = editor.createDiv({ cls: "vtp-inline-picker-host" });
    const timeHost = editor.createDiv({ cls: "vtp-inline-picker-host" });
    const pickerHost = {
      plugin: this.plugin,
      renderTimeRangePicker(contentEl, pickerDraft, replaceExisting = false) {
        return TaskModal.prototype.renderTimeRangePicker.call(pickerHost, contentEl, pickerDraft, replaceExisting);
      },
    };
    TaskModal.prototype.renderDateMultiPicker.call(pickerHost, dateHost, draft, timeHost);
    TaskModal.prototype.renderTimeRangePicker.call(pickerHost, timeHost, draft);

    const statusSelect = makeField("状态", document.createElement("select"));
    STATUSES.forEach((item) => {
      const option = statusSelect.createEl("option", { text: item.label, value: item.id });
      option.selected = item.id === draft.status;
    });

    const prioritySelect = makeField("优先级", document.createElement("select"));
    Object.entries(PRIORITIES).forEach(([id, item]) => {
      const option = prioritySelect.createEl("option", { text: item.label, value: id });
      option.selected = id === draft.priority;
    });

    const noteInput = makeField("备注", document.createElement("textarea"));
    noteInput.value = draft.note || "";

    const actions = editor.createDiv({ cls: "vtp-inline-actions" });
    const del = actions.createEl("button", { text: "删除任务", cls: "vtp-inline-danger" });
    const cancel = actions.createEl("button", { text: "取消" });
    const save = actions.createEl("button", { text: "保存", cls: "vtp-inline-primary" });

    cancel.addEventListener("click", () => editor.remove());
    del.addEventListener("click", async () => {
      await this.plugin.deleteTask(draft.id);
      editor.remove();
      this.render();
    });
    save.addEventListener("click", async () => {
      const title = titleInput.value.trim();
      if (!title) {
        new Notice("任务名称不能为空");
        return;
      }
      draft.title = title;
      draft.estimateMinutes = normalizeEstimateMinutes(draft.estimateMinutes);
      draft.status = statusSelect.value;
      draft.priority = prioritySelect.value;
      draft.note = noteInput.value;
      draft.done = draft.status === "done";
      draft.schedules = normalizeSchedules(draft);
      const hasBadRange = draft.schedules.some((item) => item.start && item.end && minutesOf(item.end) <= minutesOf(item.start));
      if (hasBadRange) {
        new Notice("结束时间需要晚于开始时间");
        return;
      }
      const first = draft.schedules[0] || { date: "", start: "", end: "" };
      draft.date = first.date || "";
      draft.start = first.start || "";
      draft.end = first.end || "";
      await this.plugin.upsertTask(draft);
      editor.remove();
      this.render();
    });
  }
}

function priorityWeight(priority) {
  if (priority === "high") return 0;
  if (priority === "medium") return 1;
  return 2;
}

class TaskModal extends Modal {
  constructor(app, plugin, task, onCloseCallback) {
    super(app);
    this.plugin = plugin;
    this.task = task;
    this.onCloseCallback = onCloseCallback;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vtp-modal");
    contentEl.createEl("h2", { text: this.task && this.task.id ? "编辑任务" : "新增任务" });

    const draft = Object.assign(
      {
        id: uid(),
        title: "",
        status: "todo",
        priority: "medium",
        date: todayKey(),
        start: "",
        end: "",
        estimateMinutes: DEFAULT_ESTIMATE_MINUTES,
        note: "",
        done: false,
        createdAt: Date.now(),
      },
      this.task || {}
    );
    draft.schedules = normalizeSchedules(draft);
    draft.date = draft.schedules[0]?.date || draft.date || "";

    new Setting(contentEl)
      .setName("任务名称")
      .addText((text) => text.setValue(draft.title).onChange((value) => (draft.title = value)));

    renderEstimateSlider(contentEl, draft);

    new Setting(contentEl)
      .setName("状态")
      .addDropdown((dropdown) => {
        STATUSES.forEach((item) => dropdown.addOption(item.id, item.label));
        dropdown.setValue(draft.status).onChange((value) => (draft.status = value));
      });

    new Setting(contentEl)
      .setName("优先级")
      .addDropdown((dropdown) => {
        Object.entries(PRIORITIES).forEach(([id, item]) => dropdown.addOption(id, item.label));
        dropdown.setValue(draft.priority).onChange((value) => (draft.priority = value));
      });

    new Setting(contentEl)
      .setName("备注")
      .addTextArea((text) => text.setValue(draft.note).onChange((value) => (draft.note = value)));

    const actions = contentEl.createDiv({ cls: "vtp-modal-actions" });
    if (this.task && this.task.id) {
      const del = actions.createEl("button", { text: "删除", cls: "mod-warning" });
      del.addEventListener("click", async () => {
        await this.plugin.deleteTask(draft.id);
        this.close();
      });
    }
    const save = actions.createEl("button", { text: "保存", cls: "mod-cta" });
    save.addEventListener("click", async () => {
      if (!draft.title.trim()) {
        new Notice("任务名称不能为空");
        return;
      }
      draft.title = draft.title.trim();
      draft.estimateMinutes = normalizeEstimateMinutes(draft.estimateMinutes);
      draft.done = draft.status === "done";
      draft.schedules = normalizeSchedules(draft);
      const first = draft.schedules[0] || { date: "", start: "", end: "" };
      draft.date = first.date || "";
      draft.start = first.start || "";
      draft.end = first.end || "";
      await this.plugin.upsertTask(draft);
      new Notice("任务已保存");
      this.close();
      });
  }

  renderDateMultiPicker(contentEl, draft, timeHost) {
    let anchorDate = parseDate(draft.date || todayKey());
    const wrap = contentEl.createDiv({ cls: "vtp-date-picker-setting" });
    const top = wrap.createDiv({ cls: "vtp-date-picker-top" });
    top.createEl("div", { cls: "setting-item-name", text: "日期" });
    const summary = top.createEl("div", { cls: "vtp-date-readout" });
    const selectedBar = wrap.createDiv({ cls: "vtp-date-selected-bar" });
    const slider = wrap.createDiv({ cls: "vtp-date-slider vtp-date-slider-modal" });
    const prev = slider.createEl("button", { text: "‹", cls: "vtp-date-arrow" });
    const strip = slider.createDiv({ cls: "vtp-date-strip" });
    const next = slider.createEl("button", { text: "›", cls: "vtp-date-arrow" });

    const selectedDates = () => Array.from(new Set(normalizeSchedules(draft).map((item) => item.date))).sort();

    const ensureDate = (dateKey) => {
      if (!draft.schedules.some((item) => item.date === dateKey)) {
        draft.schedules.push({ date: dateKey, start: "", end: "" });
      }
      draft.date = dateKey;
    };

    const removeDate = (dateKey) => {
      const dates = selectedDates();
      if (dates.length <= 1) {
        new Notice("至少保留一个日期");
        return;
      }
      draft.schedules = draft.schedules.filter((item) => item.date !== dateKey);
      draft.date = selectedDates()[0] || todayKey();
    };

    const renderDates = () => {
      strip.empty();
      selectedBar.empty();
      const dates = selectedDates();
      summary.setText(`已选 ${dates.length} 天`);
      if (!dates.length) {
        selectedBar.createEl("span", { text: "未选择日期，任务会留在任务看板中" });
      }
      dates.forEach((dateKey) => {
        const chip = selectedBar.createEl("button", { text: displayDate(dateKey), cls: "vtp-selected-date-chip" });
        chip.addEventListener("click", () => {
          removeDate(dateKey);
          renderDates();
          this.renderTimeRangePicker(timeHost, draft, true);
        });
      });
      Array.from({ length: 14 }, (_, index) => addDays(anchorDate, index - 5)).forEach((date) => {
        const key = formatDateKey(date);
        const isSelected = dates.includes(key);
        const button = strip.createEl("button", {
          cls: isSelected ? "vtp-date-pill is-selected is-multi" : "vtp-date-pill",
        });
        button.createEl("span", { text: "日一二三四五六"[date.getDay()] });
        button.createEl("b", { text: `${date.getMonth() + 1}/${date.getDate()}` });
        button.addEventListener("click", () => {
          if (isSelected) removeDate(key);
          else ensureDate(key);
          renderDates();
          this.renderTimeRangePicker(timeHost, draft, true);
        });
      });
    };

    prev.addEventListener("click", () => {
      anchorDate = addDays(anchorDate, -7);
      renderDates();
    });
    next.addEventListener("click", () => {
      anchorDate = addDays(anchorDate, 7);
      renderDates();
    });

    renderDates();
  }

  renderTimeRangePicker(contentEl, draft, replaceExisting = false) {
    if (replaceExisting) {
      contentEl.querySelectorAll(".vtp-time-picker-setting").forEach((node) => node.remove());
    }
    const dayStart = minutesOf(this.plugin.data.settings.dayStart) || 8 * 60;
    const dayEnd = minutesOf(this.plugin.data.settings.dayEnd) || 22 * 60;
    const slot = this.plugin.data.settings.slotMinutes || 15;
    const minRange = slot;
    draft.schedules = normalizeSchedules(draft);
    if (!draft.schedules.length) {
      const empty = contentEl.createDiv({ cls: "vtp-time-picker-setting" });
      const top = empty.createDiv({ cls: "vtp-time-picker-top" });
      top.createEl("div", { cls: "setting-item-name", text: "时间段" });
      top.createEl("div", { cls: "vtp-time-readout", text: "先选择日期，再框选时间段" });
      return;
    }
    let activeDate = draft.date || draft.schedules[0]?.date || todayKey();

    const wrap = contentEl.createDiv({ cls: "vtp-time-picker-setting" });
    const top = wrap.createDiv({ cls: "vtp-time-picker-top" });
    top.createEl("div", { cls: "setting-item-name", text: "时间段" });
    const readout = top.createEl("div", { cls: "vtp-time-readout" });
    const tabs = wrap.createDiv({ cls: "vtp-time-date-tabs" });

    const picker = wrap.createDiv({ cls: "vtp-time-picker" });
    const axis = picker.createDiv({ cls: "vtp-time-axis" });
    const grid = picker.createDiv({ cls: "vtp-time-grid" });

    const total = dayEnd - dayStart;
    for (let minute = dayStart; minute <= dayEnd; minute += 60) {
      const row = axis.createEl("span", { text: clockTextFromMinutes(minute) });
      row.style.top = `${((minute - dayStart) / total) * 100}%`;
      const line = grid.createDiv({ cls: "vtp-time-line" });
      line.style.top = `${((minute - dayStart) / total) * 100}%`;
    }

    const rangesForActiveDate = () => draft.schedules.filter((item) => item.date === activeDate && item.start && item.end);

    const setRange = (range, nextStart, nextEnd) => {
      const start = clamp(nextStart, dayStart, dayEnd - minRange);
      const end = clamp(nextEnd, start + minRange, dayEnd);
      range.start = timeFromMinutes(start);
      range.end = timeFromMinutes(end);
      draft.date = activeDate;
      renderSelections();
    };

    const minuteFromEvent = (event) => {
      const rect = grid.getBoundingClientRect();
      const ratio = clamp((event.clientY - rect.top) / rect.height, 0, 1);
      const raw = dayStart + ratio * total;
      return clamp(Math.round(raw / slot) * slot, dayStart, dayEnd);
    };

    const renderTabs = () => {
      tabs.empty();
      Array.from(new Set(normalizeSchedules(draft).map((item) => item.date))).sort().forEach((dateKey) => {
        const tab = tabs.createEl("button", {
          text: displayDate(dateKey),
          cls: dateKey === activeDate ? "vtp-time-date-tab is-active" : "vtp-time-date-tab",
        });
        tab.addEventListener("click", () => {
          activeDate = dateKey;
          draft.date = dateKey;
          renderTabs();
          renderSelections();
        });
      });
    };

    const renderSelections = () => {
      grid.querySelectorAll(".vtp-time-selection").forEach((node) => node.remove());
      const ranges = rangesForActiveDate().sort((a, b) => (a.start || "99:99").localeCompare(b.start || "99:99"));
      readout.setText(ranges.length ? `${displayDate(activeDate)} · ${ranges.length} 个时间段` : `${displayDate(activeDate)} · 拖拽添加时间段`);
      ranges.forEach((range, index) => {
        const start = minutesOf(range.start);
        const end = minutesOf(range.end);
        if (start === null || end === null || end <= start) return;
        const selection = grid.createDiv({ cls: "vtp-time-selection" });
        selection.style.top = `${((start - dayStart) / total) * 100}%`;
        selection.style.height = `${((end - start) / total) * 100}%`;
        selection.createEl("span", { text: rangeLabel(range) });
        const remove = selection.createEl("button", { text: "×", cls: "vtp-time-remove" });
        remove.addEventListener("click", (event) => {
          event.stopPropagation();
          const rangeIndex = draft.schedules.indexOf(range);
          if (rangeIndex >= 0) draft.schedules.splice(rangeIndex, 1);
          if (!draft.schedules.some((item) => item.date === activeDate)) {
            draft.schedules.push({ date: activeDate, start: "", end: "" });
          }
          renderSelections();
        });
        selection.createEl("small", { text: rangeDurationText(range) });
        const resizeHandle = selection.createDiv({ cls: "vtp-time-resize-handle" });
        let resizing = false;
        const previewResize = (event) => {
          const nextEnd = clamp(minuteFromEvent(event), start + slot, dayEnd);
          selection.style.height = `${((nextEnd - start) / total) * 100}%`;
          const label = selection.querySelector("span");
          const duration = selection.querySelector("small");
          if (label) label.textContent = rangeLabel({ start: range.start, end: timeFromMinutes(nextEnd) });
          if (duration) duration.textContent = rangeDurationText({ start: range.start, end: timeFromMinutes(nextEnd) });
        };
        resizeHandle.addEventListener("pointerdown", (event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          resizing = true;
          selection.addClass("is-resizing");
          resizeHandle.setPointerCapture(event.pointerId);
          const onWindowPointerMove = (moveEvent) => {
            if (!resizing) return;
            previewResize(moveEvent);
          };
          const onWindowPointerUp = (upEvent) => {
            if (!resizing) return;
            resizing = false;
            window.removeEventListener("pointermove", onWindowPointerMove, true);
            window.removeEventListener("pointerup", onWindowPointerUp, true);
            if (resizeHandle.hasPointerCapture(upEvent.pointerId)) resizeHandle.releasePointerCapture(upEvent.pointerId);
            selection.removeClass("is-resizing");
            setRange(range, start, clamp(minuteFromEvent(upEvent), start + slot, dayEnd));
          };
          window.addEventListener("pointermove", onWindowPointerMove, true);
          window.addEventListener("pointerup", onWindowPointerUp, true);
        });
      });
    };

    let dragAnchor = null;
    let dragRange = null;
    grid.addEventListener("pointerdown", (event) => {
      if (event.target.closest(".vtp-time-selection")) return;
      event.preventDefault();
      dragAnchor = minuteFromEvent(event);
      dragRange = { date: activeDate, start: "", end: "" };
      draft.schedules.push(dragRange);
      setRange(dragRange, dragAnchor, Math.min(dragAnchor + minRange, dayEnd));
      grid.setPointerCapture(event.pointerId);
    });

    grid.addEventListener("pointermove", (event) => {
      if (dragAnchor === null || !dragRange) return;
      const current = minuteFromEvent(event);
      const nextStart = Math.min(dragAnchor, current);
      const nextEnd = Math.max(dragAnchor, current);
      setRange(dragRange, nextStart, nextEnd === nextStart ? nextStart + minRange : nextEnd);
    });

    grid.addEventListener("pointerup", (event) => {
      dragAnchor = null;
      dragRange = null;
      if (grid.hasPointerCapture(event.pointerId)) grid.releasePointerCapture(event.pointerId);
    });

    grid.addEventListener("pointercancel", () => {
      dragAnchor = null;
      dragRange = null;
    });

    renderTabs();
    renderSelections();
  }

  onClose() {
    this.contentEl.empty();
    if (this.onCloseCallback) this.onCloseCallback();
  }
}

class PlannerSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Visual Task Planner 设置" });

    new Setting(containerEl)
      .setName("一周开始日")
      .setDesc("1 表示周一，7 表示周日。")
      .addText((text) =>
        text.setValue(String(this.plugin.data.settings.weekStartsOn)).onChange(async (value) => {
          const next = Number(value);
          this.plugin.data.settings.weekStartsOn = next === 7 ? 7 : 1;
          await this.plugin.savePlannerData();
          this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("启用 Bark iPhone 推送")
      .setDesc("开启后，任务开始前 15 分钟和 5 分钟会推送到你的 iPhone。")
      .addToggle((toggle) =>
        toggle.setValue(!!this.plugin.data.settings.barkEnabled).onChange(async (value) => {
          this.plugin.data.settings.barkEnabled = value;
          await this.plugin.savePlannerData();
        })
      );

    new Setting(containerEl)
      .setName("Bark Key")
      .setDesc("填写 Bark App 里的 Key，也可以粘贴 https://api.day.app/你的key。")
      .addText((text) =>
        text
          .setPlaceholder("你的 Bark Key")
          .setValue(this.plugin.data.settings.barkKey || "")
          .onChange(async (value) => {
            this.plugin.data.settings.barkKey = cleanBarkKey(value);
            await this.plugin.savePlannerData();
          })
      );

    new Setting(containerEl)
      .setName("测试 Bark 推送")
      .setDesc("保存 Key 后点击测试，确认 iPhone 可以收到通知。")
      .addButton((button) =>
        button
          .setButtonText("发送测试")
          .onClick(async () => {
            await this.plugin.sendBarkTest();
          })
      );
  }
}

module.exports = VisualTaskPlannerPlugin;

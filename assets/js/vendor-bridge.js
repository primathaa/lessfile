const chartInstances = new Map();
const datePickerInstances = new Map();

function cssVar(name, fallback = "") {
  try {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  } catch (_) {
    return fallback;
  }
}

async function copyToClipboard(text) {
  const str = String(text ?? "");
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(str);
      return true;
    }
  } catch (_) {
    // Fall through to execCommand fallback
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = str;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return Boolean(ok);
  } catch (_) {
    return false;
  }
}

function downloadTextFile(filename, content, mimeType = "text/plain;charset=utf-8") {
  const blob = new Blob([String(content ?? "")], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = String(filename || "download.txt");
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function destroyChart(canvasId) {
  const existing = chartInstances.get(canvasId);
  if (existing && typeof existing.destroy === "function") {
    existing.destroy();
  }
  chartInstances.delete(canvasId);
}

function renderChart(canvasId, defaultType, configJson) {
  if (typeof window === "undefined" || typeof window.Chart !== "function") return;
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  destroyChart(canvasId);

  const parsed = typeof configJson === "string" ? JSON.parse(configJson) : configJson || {};
  const textColor = cssVar("--text-secondary", "#64748b");
  const titleColor = cssVar("--text-primary", "#0f172a");
  const gridColor = cssVar("--border-subtle", "rgba(148, 163, 184, 0.2)");

  const config = {
    type: parsed.type || defaultType,
    data: parsed.data || { labels: [], datasets: [] },
    options: parsed.options || {},
  };

  config.options.plugins = config.options.plugins || {};
  config.options.plugins.legend = {
    labels: { color: titleColor },
    ...(config.options.plugins.legend || {}),
  };

  if (config.type === "bar" || config.type === "line") {
    config.options.scales = config.options.scales || {};
    config.options.scales.x = {
      ticks: { color: textColor },
      grid: { color: gridColor },
      ...(config.options.scales.x || {}),
    };
    config.options.scales.y = {
      ticks: { color: textColor },
      grid: { color: gridColor },
      ...(config.options.scales.y || {}),
    };
  }

  const instance = new window.Chart(canvas, config);
  chartInstances.set(canvasId, instance);
}

function renderBarChart(canvasId, configJson) {
  renderChart(canvasId, "bar", configJson);
}

function renderPieChart(canvasId, configJson) {
  renderChart(canvasId, "pie", configJson);
}

function initDatePicker(selector, optionsJson, onChangeCb) {
  if (typeof window === "undefined" || typeof window.flatpickr !== "function") return;
  const el = document.querySelector(selector);
  if (!el) return;

  const existing = datePickerInstances.get(selector);
  if (existing && typeof existing.destroy === "function") {
    existing.destroy();
  }

  let options = {};
  try {
    options = optionsJson ? JSON.parse(optionsJson) : {};
  } catch (_) {
    options = {};
  }

  const inst = window.flatpickr(el, {
    dateFormat: "Y-m-d",
    allowInput: true,
    ...options,
    onChange(_selectedDates, dateStr) {
      if (typeof onChangeCb === "function") {
        onChangeCb(dateStr || "");
      }
    },
  });
  datePickerInstances.set(selector, inst);
}

function setDatePickerValue(selector, isoDate) {
  const inst = datePickerInstances.get(selector);
  if (inst && typeof inst.setDate === "function") {
    inst.setDate(isoDate || null, false);
    return;
  }
  const el = document.querySelector(selector);
  if (el) el.value = isoDate || "";
}

function clearDatePicker(selector) {
  const inst = datePickerInstances.get(selector);
  if (inst && typeof inst.clear === "function") {
    inst.clear(false);
    return;
  }
  const el = document.querySelector(selector);
  if (el) el.value = "";
}

const bridge = {
  copyToClipboard,
  downloadTextFile,
  renderBarChart,
  renderPieChart,
  destroyChart,
  initDatePicker,
  setDatePickerValue,
  clearDatePicker,
};

globalThis.__lessfileBridge = bridge;

export function initVendorBridge() {
  globalThis.__lessfileBridge = bridge;
  return bridge;
}

export default bridge;

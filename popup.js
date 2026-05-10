// MindCracks Popup v2.3 — matches index.html exactly

// ── Helper: safe getElementById ───────────────────────────────────────────────
function el(id) { return document.getElementById(id); }

// ── Show/hide views ───────────────────────────────────────────────────────────
function showView(id) {
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  el(id).classList.add("active");
}

// ── Init: check if user already logged in ─────────────────────────────────────
chrome.storage.local.get(["userName", "isMonitoring", "stressEvents"], (data) => {
  if (data.userName) {
    loadDashboard(data);
    showView("view-dash");
  } else {
    showView("view-onboard");
  }
});

// ── Onboarding ────────────────────────────────────────────────────────────────
el("btn-start").addEventListener("click", () => {
  const name = el("user-name").value.trim();
  if (!name) { el("user-name").focus(); return; }

  chrome.storage.local.set({ userName: name, isMonitoring: true });
  chrome.runtime.sendMessage({ type: "SAVE_USER", name }, () => {
    void chrome.runtime.lastError;
  });
  chrome.runtime.sendMessage({ type: "SET_MONITORING", value: true }, () => {
    void chrome.runtime.lastError;
  });

  loadDashboard({ userName: name, isMonitoring: true, stressEvents: [] });
  showView("view-dash");
});

el("user-name").addEventListener("keydown", (e) => {
  if (e.key === "Enter") el("btn-start").click();
});

// ── Dashboard ─────────────────────────────────────────────────────────────────
function loadDashboard(data) {
  const name = data.userName || "You";
  const initials = name.split(" ").map(w => w[0]).join("").substring(0, 2).toUpperCase();

  // Elements that exist in your index.html
  if (el("dash-greeting")) el("dash-greeting").textContent = `Hi, ${name.split(" ")[0]} 👋`;
  if (el("user-avatar")) el("user-avatar").textContent = initials;

  // Stats
  const events = Array.isArray(data.stressEvents) ? data.stressEvents : [];
  const today = new Date().toDateString();
  const todayEvents = events.filter(e => new Date(e.time).toDateString() === today);

  // Your HTML has stat values as plain divs with class stat-value (no IDs)
  // Select them by position
  const statValues = document.querySelectorAll(".stat-value");
  if (statValues[0]) statValues[0].textContent = todayEvents.length;       // Stress Events
  if (statValues[1]) statValues[1].textContent = todayEvents.length;       // Calm Sessions

  // heartRate display
  if (el("heartRate")) el("heartRate").textContent = "Heart Rate: --";

  // Toggle
  const toggle = el("monitor-toggle");
  if (toggle) {
    toggle.checked = data.isMonitoring !== false;
    toggle.addEventListener("change", function () {
      const isOn = this.checked;
      chrome.storage.local.set({ isMonitoring: isOn });
      chrome.runtime.sendMessage({ type: "SET_MONITORING", value: isOn }, () => {
        void chrome.runtime.lastError;
      });
    });
  }
}

// ── Test Breathing button ─────────────────────────────────────────────────────
// Your HTML has a button with class btn-test (no id), find it
const testBtn = document.querySelector(".btn-test");
if (testBtn) {
  testBtn.addEventListener("click", () => {
    const miniBreath = el("mini-breath");
    const circle = el("mini-breath-circle");
    const breathText = el("mini-breath-text");
    if (!miniBreath || !circle || !breathText) return;

    const phases = [
      { label: "Inhale…", scale: "scale(1.5)", dur: 4000 },
      { label: "Hold…", scale: "scale(1.5)", dur: 2000 },
      { label: "Exhale…", scale: "scale(1)", dur: 4000 },
      { label: "Rest…", scale: "scale(1)", dur: 2000 },
      { label: "Inhale…", scale: "scale(1.5)", dur: 4000 },
      { label: "Exhale…", scale: "scale(1)", dur: 4000 },
      { label: "Done ✓", scale: "scale(1)", dur: 2000 }
    ];

    let i = 0;
    function step() {
      if (i >= phases.length) {
        breathText.textContent = "Breathe with me…";
        circle.style.transform = "scale(1)";
        return;
      }
      const p = phases[i++];
      breathText.textContent = p.label;
      circle.style.transition = `transform ${p.dur}ms ease-in-out`;
      circle.style.transform = p.scale;
      setTimeout(step, p.dur);
    }
    step();
  });
}

// ── Connect Smartwatch button ─────────────────────────────────────────────────
const watchBtn = el("connect-watch-btn");
if (watchBtn) {
  watchBtn.addEventListener("click", async () => {
    const hrDisplay = el("heartRate");
    if (!hrDisplay) return;

    try {
      // Web Bluetooth API — requests the user to pair a BLE device
      if (!navigator.bluetooth) {
        hrDisplay.textContent = "Heart Rate: Bluetooth not supported in this browser";
        return;
      }

      watchBtn.textContent = "Connecting…";
      watchBtn.disabled = true;

      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: ["heart_rate"] }]
      });

      const server = await device.gatt.connect();
      const service = await server.getPrimaryService("heart_rate");
      const characteristic = await service.getCharacteristic("heart_rate_measurement");

      await characteristic.startNotifications();
      characteristic.addEventListener("characteristicvaluechanged", (event) => {
        const value = event.target.value;
        const bpm = value.getUint8(1); // byte 1 is the BPM value
        hrDisplay.textContent = `Heart Rate: ${bpm} BPM`;
        hrDisplay.style.color = bpm > 100 ? "#f87171" : "#34d399";

        // Trigger stress if heart rate is very high
        if (bpm > 110) {
          chrome.runtime.sendMessage({ type: "STRESS_DETECTED", source: "heart-rate" }, () => {
            void chrome.runtime.lastError;
          });
        }
      });

      watchBtn.textContent = "✓ Connected";
      watchBtn.style.background = "rgba(52,211,153,0.2)";
      watchBtn.style.color = "#34d399";

    } catch (err) {
      watchBtn.textContent = "Connect Smartwatch";
      watchBtn.disabled = false;
      if (el("heartRate")) {
        el("heartRate").textContent = err.name === "NotFoundError"
          ? "Heart Rate: No device selected"
          : `Heart Rate: ${err.message}`;
      }
    }
  });
}
// ── Detector status badges (On/Off based on monitoring state) ─────────────────
function updateDetectorBadges(isOn) {
  const badges = document.querySelectorAll(".detector-status");
  badges.forEach(badge => {
    if (isOn) {
      badge.textContent = "On";
      badge.className = "detector-status active-status";
    } else {
      badge.textContent = "Off";
      badge.className = "detector-status off-status";
    }
  });
}

// Run on load
chrome.storage.local.get(["isMonitoring"], (data) => {
  updateDetectorBadges(data.isMonitoring !== false);
});

// Update when toggle is changed
const toggleEl = document.getElementById("monitor-toggle");
if (toggleEl) {
  toggleEl.addEventListener("change", function () {
    updateDetectorBadges(this.checked);
  });
}
// MindCracks Content Script v2.3

(function () {
  "use strict";

  // ── State ────────────────────────────────────────────────────────────────────
  let isMonitoring = false;
  let stressKeyTimes = [];
  let keyTimes = [];
  let backspaceWindow = [];
  let overlayVisible = false;

  // ── Thresholds (easy to trigger for testing) ─────────────────────────────────
  const STRESS_BURST_NEEDED = 3;     // 3x ! or ? within 5s
  const STRESS_BURST_WINDOW = 5000;
  const CPM_THRESHOLD = 180;   // chars per minute
  const CPM_WINDOW = 2000;  // measure over 8s
  const BACKSPACE_THRESHOLD = 15;     // 15 backspaces in 8s

  // ── Debug HUD (small corner widget showing live stats) ───────────────────────
  let hudEl, hudCpm, hudBs, hudStatus;

  function createHUD() {
    if (document.getElementById("mc-hud")) return;
    const hud = document.createElement("div");
    hud.id = "mc-hud";
    hud.style.cssText = `
      position:fixed; bottom:12px; right:12px; z-index:2147483646;
      background:rgba(15,17,27,0.92); color:#e8eaf2;
      font:12px/1.5 monospace; padding:8px 12px; border-radius:10px;
      border:1px solid rgba(255,255,255,0.1); pointer-events:none;
      min-width:160px; backdrop-filter:blur(4px);
    `;
    hud.innerHTML = `
      <div style="font-size:10px;color:#6b7494;margin-bottom:4px;">🫁 MindTracks HUD</div>
      <div>CPM: <span id="mc-hud-cpm" style="color:#34d399">0</span></div>
      <div>Backspaces: <span id="mc-hud-bs" style="color:#fbbf24">0</span></div>
      <div>Status: <span id="mc-hud-status" style="color:#3b82f6">waiting…</span></div>
    `;
    document.body.appendChild(hud);
    hudEl = hud;
    hudCpm = document.getElementById("mc-hud-cpm");
    hudBs = document.getElementById("mc-hud-bs");
    hudStatus = document.getElementById("mc-hud-status");
  }

  function updateHUD(cpm, bs, status) {
    if (!hudCpm) return;
    hudCpm.textContent = cpm;
    hudBs.textContent = bs;
    hudStatus.textContent = status;
    hudCpm.style.color = cpm > CPM_THRESHOLD ? "#f87171" : "#34d399";
    hudBs.style.color = bs >= BACKSPACE_THRESHOLD ? "#f87171" : "#fbbf24";
  }

  // ── Init: start immediately, THEN check storage ───────────────────────────────
  // Don't wait for storage — attach listeners right away so we never miss events
  attachKeyListeners();
  createHUD();

  chrome.storage.local.get(["isMonitoring", "userName"], (data) => {
    // If user has logged in (has a name), monitor. Otherwise show HUD as inactive.
    if (data.userName) {
      isMonitoring = true;
      if (hudStatus) hudStatus.textContent = "monitoring ✓";
    } else {
      if (hudStatus) hudStatus.textContent = "open popup first";
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "MONITORING_CHANGED") {
      isMonitoring = msg.value;
      if (hudStatus) hudStatus.textContent = msg.value ? "monitoring ✓" : "paused";
    }
    if (msg.type === "SHOW_BREATHING") {
      showBreathingOverlay(msg.source || "stress");
    }
  });

  // ── Key Listeners ─────────────────────────────────────────────────────────────
  function attachKeyListeners() {
    // useCapture=true → catches events inside iframes / shadow DOM (WhatsApp, Gmail)
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("input", onInput, true);
  }

  function onKeyDown(e) {
    // Always handle Escape regardless of monitoring state
    if (e.key === "Escape" && overlayVisible) { dismissOverlay(); return; }
    if (!isMonitoring) return;

    const now = Date.now();

    // ── ! or ? burst ──────────────────────────────────────────
    if (e.key === "!" || e.key === "?") {
      stressKeyTimes.push(now);
      stressKeyTimes = stressKeyTimes.filter(t => now - t < STRESS_BURST_WINDOW);
      if (hudStatus) hudStatus.textContent = `stress keys: ${stressKeyTimes.length}/${STRESS_BURST_NEEDED}`;
      if (stressKeyTimes.length >= STRESS_BURST_NEEDED) {
        stressKeyTimes = [];
        triggerStress("typing-stress-keys");
        return;
      }
    }

    // ── Backspace ─────────────────────────────────────────────
    if (e.key === "Backspace") {
      backspaceWindow.push(now);
      backspaceWindow = backspaceWindow.filter(t => now - t < CPM_WINDOW);
    }

    // ── CPM (every printable key + backspace) ─────────────────
    if (e.key.length === 1 || e.key === "Backspace") {
      keyTimes.push(now);
      keyTimes = keyTimes.filter(t => now - t < CPM_WINDOW);
    }

    checkTypingStress(now);
  }

  // input events catch contenteditable divs (WhatsApp Web message box)
  function onInput(e) {
    if (!isMonitoring) return;
    const t = e.target;
    if (!t) return;
    if (!t.isContentEditable && t.tagName !== "TEXTAREA" && t.tagName !== "INPUT") return;

    const now = Date.now();
    keyTimes.push(now);
    keyTimes = keyTimes.filter(ts => now - ts < CPM_WINDOW);
    checkTypingStress(now);
  }

  function checkTypingStress(now) {
    const windowMs = keyTimes.length > 1 ? now - keyTimes[0] : 0;
    const cpm = windowMs > 500 ? Math.round((keyTimes.length / windowMs) * 60000) : 0;
    const recentBackspaces = backspaceWindow.filter(t => now - t < CPM_WINDOW).length;

    updateHUD(cpm, recentBackspaces, `cpm:${cpm} bs:${recentBackspaces}`);

    if (keyTimes.length < 5) return;
    if (windowMs < 2000) return;

    if (cpm > CPM_THRESHOLD && recentBackspaces >= BACKSPACE_THRESHOLD) {
      keyTimes = [];
      backspaceWindow = [];
      triggerStress("typing-speed");
    }
  }

  // ── Stress Trigger ────────────────────────────────────────────────────────────
  function triggerStress(source) {
    if (overlayVisible) return;
    // Show overlay directly — don't wait for background roundtrip
    showBreathingOverlay(source);
    // Also notify background to log the event
    chrome.runtime.sendMessage({ type: "STRESS_DETECTED", source }, () => {
      void chrome.runtime.lastError; // suppress error if SW is inactive
    });
  }

  // ── Breathing Overlay ─────────────────────────────────────────────────────────
  const MESSAGES = {
    "typing-speed": "Typing fast with lots of corrections.<br>Let's pause a moment. 🌿",
    "typing-stress-keys": "Lots of ! and ? — seems intense.<br>Breathe with me. 🫁",
    "voice-anger": "Your voice sounds tense.<br>Let's calm down. 🎙️",
    "camera-anger": "You look stressed. It's okay.<br>Let's reset. 📷",
    "stress": "Stress detected. Let's pause. 🌿"
  };

  function showBreathingOverlay(source) {
    if (document.getElementById("mc-overlay")) return;
    overlayVisible = true;
    injectStyles();

    const overlay = document.createElement("div");
    overlay.id = "mc-overlay";
    overlay.innerHTML = `
      <div id="mc-card">
        <button id="mc-close" aria-label="Dismiss">✕</button>
        <div id="mc-logo">🫁</div>
        <p id="mc-msg">${MESSAGES[source] || MESSAGES["stress"]}</p>
        <div id="mc-circle-wrap"><div id="mc-circle"></div></div>
        <p id="mc-breath-text">Get ready…</p>
        <div id="mc-phase-bar"><div id="mc-phase-fill"></div></div>
        <p id="mc-cycle-count"></p>
        <button id="mc-calm-btn" style="display:none">I am calm ✓</button>
      </div>`;

    document.body.appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add("mc-visible"));
    document.getElementById("mc-close").onclick = dismissOverlay;
    document.getElementById("mc-calm-btn").onclick = dismissOverlay;
    setTimeout(runBreathing, 600);
  }

  const PHASES = [
    { label: "Inhale…", dur: 4000, scale: 1.5 },
    { label: "Hold…", dur: 3000, scale: 1.5 },
    { label: "Exhale…", dur: 5000, scale: 1.0 },
    { label: "Hold…", dur: 2000, scale: 1.0 }
  ];

  function runBreathing() {
    const circle = document.getElementById("mc-circle");
    const txt = document.getElementById("mc-breath-text");
    const fill = document.getElementById("mc-phase-fill");
    const ctxt = document.getElementById("mc-cycle-count");
    const btn = document.getElementById("mc-calm-btn");
    if (!circle) return;

    let cycle = 0, phase = 0;
    const TOTAL = 4;

    function step() {
      if (!document.getElementById("mc-overlay")) return;
      if (cycle >= TOTAL) {
        txt.textContent = "Well done 💙 You're calm.";
        fill.style.width = "100%";
        ctxt.textContent = "";
        btn.style.display = "block";
        if (hudStatus) hudStatus.textContent = "monitoring ✓";
        return;
      }
      const p = PHASES[phase];
      txt.textContent = p.label;
      circle.style.transition = `transform ${p.dur}ms ease-in-out`;
      circle.style.transform = `scale(${p.scale})`;
      fill.style.transition = "none";
      fill.style.width = "0%";
      requestAnimationFrame(() => {
        fill.style.transition = `width ${p.dur}ms linear`;
        fill.style.width = "100%";
      });
      ctxt.textContent = `Round ${cycle + 1} of ${TOTAL}`;
      phase++;
      if (phase >= PHASES.length) { phase = 0; cycle++; }
      setTimeout(step, p.dur);
    }
    step();
  }

  function dismissOverlay() {
    const ov = document.getElementById("mc-overlay");
    if (ov) { ov.classList.remove("mc-visible"); setTimeout(() => ov.remove(), 400); }
    overlayVisible = false;
    if (hudStatus) hudStatus.textContent = "monitoring ✓";
  }

  function injectStyles() {
    if (document.getElementById("mc-styles")) return;
    const s = document.createElement("style");
    s.id = "mc-styles";
    s.textContent = `
      #mc-overlay {
        position:fixed;inset:0;z-index:2147483647;
        display:flex;align-items:center;justify-content:center;
        background:rgba(10,12,24,0.78);
        opacity:0;transition:opacity 0.35s ease;
        backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
      }
      #mc-overlay.mc-visible{opacity:1;}
      #mc-card{
        position:relative;width:310px;padding:34px 26px 26px;
        border-radius:20px;text-align:center;
        font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;
        box-shadow:0 20px 70px rgba(0,0,0,0.45);
        animation:mc-up 0.38s cubic-bezier(0.34,1.56,0.64,1) forwards;
      }
      @keyframes mc-up{from{transform:translateY(20px) scale(0.95);opacity:0}to{transform:none;opacity:1}}
      @media(prefers-color-scheme:dark){
        #mc-card{background:#1a1f2e;color:#e8eaf2;border:1px solid rgba(255,255,255,0.08);}
        #mc-msg{color:#a0a8c0;}#mc-cycle-count{color:#6b7494;}
        #mc-circle{background:radial-gradient(circle at 35% 35%,#6ee7d4,#3b82f6);}
        #mc-phase-bar{background:rgba(255,255,255,0.1);}
        #mc-close{color:#6b7494;}#mc-close:hover{background:rgba(255,255,255,0.08);color:#e8eaf2;}
      }
      @media(prefers-color-scheme:light){
        #mc-card{background:#fff;color:#1a1f2e;border:1px solid rgba(0,0,0,0.08);}
        #mc-msg{color:#5a6180;}#mc-cycle-count{color:#8892b0;}
        #mc-circle{background:radial-gradient(circle at 35% 35%,#34d399,#3b82f6);}
        #mc-phase-bar{background:rgba(0,0,0,0.08);}
        #mc-close{color:#8892b0;}#mc-close:hover{background:rgba(0,0,0,0.06);color:#1a1f2e;}
      }
      #mc-close{
        position:absolute;top:12px;right:12px;width:28px;height:28px;
        border:none;border-radius:50%;background:transparent;font-size:13px;
        cursor:pointer;display:flex;align-items:center;justify-content:center;
        transition:background 0.2s,color 0.2s;
      }
      #mc-logo{font-size:28px;margin-bottom:8px;}
      #mc-msg{font-size:13px;line-height:1.6;margin-bottom:18px;}
      #mc-circle-wrap{width:86px;height:86px;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;}
      #mc-circle{width:52px;height:52px;border-radius:50%;transform:scale(1);box-shadow:0 0 28px rgba(59,130,246,0.3);}
      #mc-breath-text{font-size:19px;font-weight:600;letter-spacing:-0.3px;margin-bottom:12px;}
      #mc-phase-bar{height:4px;border-radius:4px;margin-bottom:8px;overflow:hidden;}
      #mc-phase-fill{height:100%;background:linear-gradient(90deg,#3b82f6,#34d399);border-radius:4px;width:0%;}
      #mc-cycle-count{font-size:11px;margin-bottom:16px;}
      #mc-calm-btn{
        background:linear-gradient(135deg,#3b82f6,#34d399);color:#fff;
        border:none;padding:10px 24px;border-radius:50px;
        font-size:14px;font-weight:600;cursor:pointer;
        transition:transform 0.15s,box-shadow 0.15s;
      }
      #mc-calm-btn:hover{transform:scale(1.04);box-shadow:0 8px 22px rgba(59,130,246,0.35);}
    `;
    document.head.appendChild(s);
  }

})();

const PBKDF2_ITERS = 210000;
const SESSION_KEY = "hmw_session_pass";
const keyCache = new Map();
let activeUrls = [];
let catalogData = null;
let activePass = "";
let bubblesVisible = true;
let loadSeq = 0;

function hexOf(u8) {
  return Array.from(u8, b => b.toString(16).padStart(2, "0")).join("");
}

function revokeBlobs() {
  for (const u of activeUrls) URL.revokeObjectURL(u);
  activeUrls = [];
}

async function deriveKey(password, saltBytes) {
  const cacheId = password + ":" + hexOf(saltBytes);
  if (keyCache.has(cacheId)) return keyCache.get(cacheId);
  const baseKey = await window.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  const aesKey = await window.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes, iterations: PBKDF2_ITERS, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
  keyCache.set(cacheId, aesKey);
  return aesKey;
}

async function fetchAndDecrypt(relUrl, password) {
  const resp = await fetch(relUrl, { cache: "no-cache" });
  if (!resp.ok) throw new Error("Fetch failed: " + resp.status);
  const raw = new Uint8Array(await resp.arrayBuffer());
  if (raw.byteLength < 48 || String.fromCharCode(raw[0], raw[1], raw[2], raw[3]) !== "HMW1") {
    throw new Error("Invalid HMW1 header");
  }
  const salt = raw.slice(4, 20);
  const iv = raw.slice(20, 32);
  const ct = raw.slice(32);
  const key = await deriveKey(password, salt);
  return await window.crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
}

function makeLetterNode(item, isOverlay) {
  const kind = ["bubble", "monologue", "whisper", "sfx"].includes(item.kind) ? item.kind : "bubble";
  const el = document.createElement("div");
  el.className = "letter-item kind-" + kind;
  const cleanText = String(item.text || "").trim();
  if (kind === "bubble" && item.speaker) {
    const spk = document.createElement("span");
    spk.className = "spk";
    spk.textContent = String(item.speaker);
    el.appendChild(spk);
  }
  el.appendChild(document.createTextNode(cleanText));

  const xPct = Math.min(86, Math.max(14, Number(item.x_pct || 50)));
  if (isOverlay) {
    el.style.left = xPct + "%";
    el.style.transform = kind === "sfx"
      ? ("translateX(-" + xPct + "%) rotate(-7deg)")
      : ("translateX(-" + xPct + "%)");
    if (item.y_zone === "bottom") {
      el.style.bottom = "4%";
    } else if (item.y_zone === "lower") {
      el.style.bottom = "16%";
    } else if (item.y_zone === "upper") {
      el.style.top = "17%";
    } else {
      el.style.top = "4%";
    }
  } else {
    el.style.position = "relative";
    if (xPct < 38) el.style.alignSelf = "flex-start";
    else if (xPct > 62) el.style.alignSelf = "flex-end";
    else el.style.alignSelf = "center";
  }
  return el;
}

async function loadEpisode(epId) {
  const mySeq = ++loadSeq;
  const strip = document.getElementById("strip");
  const baseDir = "./episodes/" + encodeURIComponent(epId) + "/";
  const epBuf = await fetchAndDecrypt(baseDir + "episode.json.enc", activePass);
  const ep = JSON.parse(new TextDecoder().decode(epBuf));
  const panels = ep.panels || [];
  const decryptedWebps = await Promise.all(
    panels.map(p => fetchAndDecrypt(baseDir + p.file, activePass))
  );
  if (mySeq !== loadSeq) return;

  revokeBlobs();
  strip.innerHTML = "";
  document.getElementById("ep-title").textContent = ep.title || epId;
  document.getElementById("ep-sub").textContent = ep.subtitle || "Webtoon Screening";

  panels.forEach((p, idx) => {
    const dropPx = Math.max(0, Math.min(360, Number(p.drop_before || 0)));
    if (dropPx > 0) {
      const drop = document.createElement("div");
      drop.className = "scroll-drop";
      drop.style.height = dropPx + "px";
      strip.appendChild(drop);
    }

    const letters = Array.isArray(p.lettering) ? p.lettering : [];
    const above = letters.filter(l => l.y_zone === "gutter_above");
    const below = letters.filter(l => l.y_zone === "gutter_below");
    const inside = letters.filter(l => l.y_zone !== "gutter_above" && l.y_zone !== "gutter_below");

    if (above.length) {
      const gTop = document.createElement("div");
      gTop.className = "gutter-slot";
      above.forEach(item => gTop.appendChild(makeLetterNode(item, false)));
      strip.appendChild(gTop);
    }

    const wrap = document.createElement("div");
    wrap.className = "panel-wrap" + (p.inset_overlap ? " inset" : "");
    const blobUrl = URL.createObjectURL(new Blob([decryptedWebps[idx]], { type: "image/webp" }));
    activeUrls.push(blobUrl);
    const img = document.createElement("img");
    img.src = blobUrl;
    img.alt = p.panel_id || ("Panel " + (idx + 1));
    img.decoding = "async";
    wrap.appendChild(img);

    if (inside.length) {
      const layer = document.createElement("div");
      layer.className = "overlay-layer";
      inside.forEach(item => layer.appendChild(makeLetterNode(item, true)));
      wrap.appendChild(layer);
    }
    strip.appendChild(wrap);

    if (below.length) {
      const gBot = document.createElement("div");
      gBot.className = "gutter-slot";
      below.forEach(item => gBot.appendChild(makeLetterNode(item, false)));
      strip.appendChild(gBot);
    }
  });
  window.scrollTo({ top: 0, behavior: "instant" });
}

async function unlockWithPassword(pw) {
  const errEl = document.getElementById("gate-err");
  errEl.textContent = "";
  const btn = document.getElementById("unlock-btn");
  btn.disabled = true;
  try {
    const catBuf = await fetchAndDecrypt("./catalog.json.enc", pw);
    catalogData = JSON.parse(new TextDecoder().decode(catBuf));
    activePass = pw;
    sessionStorage.setItem(SESSION_KEY, pw);
    const sel = document.getElementById("ep-select");
    sel.innerHTML = "";
    (catalogData.episodes || []).forEach(e => {
      const opt = document.createElement("option");
      opt.value = e.episode_id;
      opt.textContent = e.title || e.episode_id;
      sel.appendChild(opt);
    });
    document.getElementById("gate").classList.add("hidden");
    document.getElementById("reader").classList.remove("hidden");
    if (catalogData.episodes && catalogData.episodes.length) {
      await loadEpisode(catalogData.episodes[0].episode_id);
    }
  } catch (_e) {
    sessionStorage.removeItem(SESSION_KEY);
    errEl.textContent = "Invalid key or unable to decrypt episode.";
  } finally {
    btn.disabled = false;
  }
}

document.getElementById("unlock-form").addEventListener("submit", e => {
  e.preventDefault();
  const pw = document.getElementById("pw-input").value;
  if (pw) unlockWithPassword(pw);
});

document.getElementById("ep-select").addEventListener("change", async e => {
  if (!e.target.value) return;
  try {
    await loadEpisode(e.target.value);
  } catch (_err) {
    const strip = document.getElementById("strip");
    strip.innerHTML = '<div class="strip-err">Unable to load or decrypt selected episode.</div>';
  }
});

document.getElementById("bubble-btn").addEventListener("click", e => {
  bubblesVisible = !bubblesVisible;
  document.getElementById("strip").classList.toggle("hide-lettering", !bubblesVisible);
  e.target.textContent = bubblesVisible ? "Bubbles: ON" : "Bubbles: ART ONLY";
});

document.getElementById("lock-btn").addEventListener("click", () => {
  loadSeq++;
  sessionStorage.removeItem(SESSION_KEY);
  activePass = "";
  keyCache.clear();
  revokeBlobs();
  document.getElementById("strip").innerHTML = "";
  document.getElementById("pw-input").value = "";
  document.getElementById("reader").classList.add("hidden");
  document.getElementById("gate").classList.remove("hidden");
});

const saved = sessionStorage.getItem(SESSION_KEY);
if (saved) unlockWithPassword(saved);

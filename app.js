"use strict";

// Алиса PRO. Ключ хранится только в localStorage этого браузера.
// Прямой вызов GigaChat из браузера может быть заблокирован CORS-политикой.

const CONFIG = {
  oauthUrl: "https://ngw.devices.sberbank.ru:9443/api/v2/oauth",
  apiUrl: "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
  scope: "GIGACHAT_API_PERS",
  systemPrompt: "Ты — голосовой помощник Алиса. Отвечай кратко (1–2 предложения), дружелюбно, на русском.",
  maxHistory: 50,
  contextMessages: 10
};

const STORAGE = {
  key: "alice_auth_key", name: "alice_user_name",
  history: "alice_history", voice: "alice_voice",
  model: "alice_model", speak: "alice_speak"
};

const $ = id => document.getElementById(id);
const chat = $("chat"), statusEl = $("status"), micBtn = $("micBtn"), micLabel = $("micLabel"), modeBadge = $("modeBadge");

let history = loadHistory();
let accessToken = null, tokenExpires = 0, busy = false, recognition = null, recognitionActive = false, deferredInstallPrompt = null;

function loadHistory() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE.history) || "[]");
    return Array.isArray(value) ? value.slice(-CONFIG.maxHistory) : [];
  } catch { return []; }
}
function saveHistory() {
  history = history.slice(-CONFIG.maxHistory);
  localStorage.setItem(STORAGE.history, JSON.stringify(history));
}
function saveMessage(role, content) {
  history.push({role, content, time: Date.now()});
  saveHistory();
}
function getName() { return localStorage.getItem(STORAGE.name) || ""; }
function setStatus(value) { statusEl.textContent = value; }

function renderMessage(role, content) {
  const item = document.createElement("div");
  item.className = "message " + (role === "user" ? "user" : "assistant");
  const label = document.createElement("span");
  label.className = "message-label";
  label.textContent = role === "user" ? "ВЫ" : "АЛИСА";
  const body = document.createElement("div");
  body.textContent = content;
  item.append(label, body);
  chat.appendChild(item);
  chat.scrollTop = chat.scrollHeight;
}
function renderHistory() {
  chat.replaceChildren();
  if (!history.length) {
    renderMessage("assistant", "Привет! Я Алиса. Чем могу помочь?");
    return;
  }
  history.forEach(item => renderMessage(item.role, item.content));
}
function updateMode() {
  modeBadge.classList.toggle("hidden", !!localStorage.getItem(STORAGE.key)?.trim());
}

function fallbackAnswer(text) {
  const q = text.toLowerCase().trim(), name = getName();
  if (/^(привет|здравствуй|добрый день|доброе утро)/.test(q)) return name ? `Привет, ${name}! Рада тебя слышать.` : "Привет! Рада нашему знакомству.";
  if (/как меня зовут|моё имя|мое имя/.test(q)) return name ? `Тебя зовут ${name}.` : "Ты ещё не указал своё имя в настройках.";
  if (/как дела/.test(q)) return "У меня всё отлично! Готова помочь.";
  if (/который час|сколько времени|время сейчас/.test(q)) return "Сейчас " + new Date().toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit"});
  if (/какое сегодня число|какая сегодня дата|сегодняшняя дата/.test(q)) return "Сегодня " + new Date().toLocaleDateString("ru-RU", {weekday:"long", day:"numeric", month:"long", year:"numeric"});
  if (/что ты умеешь|твои возможности|помощь/.test(q)) return "Я могу общаться голосом, отвечать на вопросы через GigaChat, сохранять историю и помогать с повседневными задачами.";
  return "Сейчас я работаю в упрощённом режиме. Добавь Authorization key GigaChat в настройках, чтобы включить полноценный искусственный интеллект.";
}
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === "x" ? r : (r & 3 | 8)).toString(16);
  });
}
function explainError(status, data) {
  if (status === 400) return "GigaChat отклонил запрос. Проверь выбранную модель и формат запроса.";
  if (status === 401) return "Ошибка авторизации. Проверь Authorization key.";
  if (status === 402) return "Недостаточно доступных токенов. Проверь тариф и баланс.";
  if (status === 403) return "Доступ запрещён. Проверь права проекта GigaChat.";
  if (status === 429) return "Превышен лимит запросов. Подожди немного и повтори.";
  if (status >= 500) return "Сервер GigaChat временно недоступен. Попробуй позже.";
  return data?.message || data?.error_description || `Ошибка GigaChat: HTTP ${status}`;
}
async function getAccessToken(force = false) {
  if (!force && accessToken && Date.now() < tokenExpires - 60000) return accessToken;
  const key = localStorage.getItem(STORAGE.key)?.trim();
  if (!key) throw new Error("NO_KEY");
  setStatus("Получаю доступ к GigaChat…");
  let response;
  try {
    response = await fetch(CONFIG.oauthUrl, {
      method: "POST",
      headers: {"Content-Type":"application/x-www-form-urlencoded", "Accept":"application/json", "RqUID":uuid(), "Authorization":"Basic " + key},
      body: "scope=" + encodeURIComponent(CONFIG.scope)
    });
  } catch {
    throw new Error("Не удалось подключиться к OAuth. Возможны проблемы с интернетом, CORS или сертификатом Сбера.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(explainError(response.status, data));
  if (!data.access_token) throw new Error("OAuth не вернул токен доступа.");
  accessToken = data.access_token;
  tokenExpires = data.expires_at ? (data.expires_at < 1e12 ? data.expires_at * 1000 : data.expires_at) : Date.now() + 30 * 60 * 1000;
  return accessToken;
}

async function requestGigaChat(userText) {
  const model = localStorage.getItem(STORAGE.model) || "GigaChat";
  // Текущее сообщение уже сохранено в истории, поэтому исключаем его из контекста.
  const context = history.slice(0, -1).slice(-CONFIG.contextMessages).map(item => ({role:item.role, content:item.content}));
  const messages = [{role:"system", content:CONFIG.systemPrompt}, ...context];
  const name = getName();
  messages.push({role:"user", content:name ? `Обращайся ко мне по имени ${name}, если это уместно.\n${userText}` : userText});

  async function send(token) {
    return fetch(CONFIG.apiUrl, {
      method:"POST",
      headers:{"Content-Type":"application/json", "Accept":"application/json", "Authorization":"Bearer " + token},
      body:JSON.stringify({model, messages, temperature:0.7, max_tokens:512})
    });
  }
  let response = await send(await getAccessToken());
  if (response.status === 401) response = await send(await getAccessToken(true));
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(explainError(response.status, data));
  const answer = data?.choices?.[0]?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) throw new Error("GigaChat вернул пустой ответ.");
  return answer.trim();
}

function getRussianVoice() {
  const voices = speechSynthesis.getVoices();
  const selected = localStorage.getItem(STORAGE.voice);
  if (selected) {
    const found = voices.find(v => v.name === selected);
    if (found) return found;
  }
  return voices.find(v => v.lang?.toLowerCase() === "ru-ru") || voices.find(v => v.lang?.toLowerCase().startsWith("ru")) || null;
}
function speak(text) {
  if (!("speechSynthesis" in window) || localStorage.getItem(STORAGE.speak) === "false") return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "ru-RU"; utterance.rate = 1; utterance.pitch = 1;
  const voice = getRussianVoice(); if (voice) utterance.voice = voice;
  utterance.onstart = () => setStatus("Говорю…");
  utterance.onend = () => setStatus("Готова к общению");
  utterance.onerror = () => setStatus("Готова к общению");
  speechSynthesis.speak(utterance);
}

function initRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    micBtn.disabled = true;
    micLabel.textContent = "Распознавание недоступно. Используй текстовый ввод.";
    return;
  }
  recognition = new SpeechRecognition();
  recognition.lang = "ru-RU"; recognition.continuous = false; recognition.interimResults = false; recognition.maxAlternatives = 1;
  recognition.onstart = () => { recognitionActive = true; micBtn.classList.add("listening"); micLabel.textContent = "Слушаю…"; setStatus("Слушаю…"); };
  recognition.onresult = event => {
    const result = event.results[0][0].transcript;
    $("userInput").value = result;
    sendMessage(result);
  };
  recognition.onerror = event => setStatus(event.error === "not-allowed" ? "Разреши доступ к микрофону." : "Ошибка распознавания речи.");
  recognition.onend = () => { recognitionActive = false; micBtn.classList.remove("listening"); if (!busy) micLabel.textContent = "Нажми и говори"; };
}
micBtn.addEventListener("click", () => {
  if (!recognition || busy) return;
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  try { recognition.start(); } catch { setStatus("Микрофон уже активен."); }
});

async function sendMessage(text) {
  text = String(text || "").trim();
  if (!text || busy) return;
  busy = true;
  $("userInput").value = "";
  renderMessage("user", text);
  saveMessage("user", text);
  try {
    setStatus("Думаю…");
    let answer;
    if (!localStorage.getItem(STORAGE.key)?.trim()) {
      answer = fallbackAnswer(text);
      modeBadge.classList.remove("hidden");
    } else {
      modeBadge.classList.add("hidden");
      answer = await requestGigaChat(text);
    }
    saveMessage("assistant", answer);
    renderMessage("assistant", answer);
    speak(answer);
    if (localStorage.getItem(STORAGE.speak) === "false") setStatus("Готова к общению");
  } catch (error) {
    console.error("Alice error:", error);
    renderMessage("assistant", "⚠ " + (error.message || "Неизвестная ошибка."));
    setStatus("Ошибка подключения");
  } finally {
    busy = false;
    micBtn.classList.remove("listening");
    micLabel.textContent = "Нажми и говори";
  }
}
$("chatForm").addEventListener("submit", event => { event.preventDefault(); sendMessage($("userInput").value); });
$("stopBtn").addEventListener("click", () => {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  if (recognition && recognitionActive) recognition.stop();
  setStatus("Остановлено");
});
$("clearBtn").addEventListener("click", () => {
  if (!confirm("Очистить всю историю сообщений?")) return;
  history = []; localStorage.removeItem(STORAGE.history); renderHistory(); setStatus("История очищена");
});

$("settingsBtn").addEventListener("click", event => { event.preventDefault(); openSettings(); });
$("settingsBtn").addEventListener("pointerup", event => { event.preventDefault(); openSettings(); });
$("closeSettings").addEventListener("click", () => $("settings").classList.remove("open"));
function openSettings() {
  $("nameInput").value = getName();
  $("keyInput").value = localStorage.getItem(STORAGE.key) || "";
  $("modelSelect").value = localStorage.getItem(STORAGE.model) || "GigaChat";
  $("speakCheckbox").checked = localStorage.getItem(STORAGE.speak) !== "false";
  $("settings").classList.add("open"); loadVoices();
}
function loadVoices() {
  const select = $("voiceSelect"), previous = localStorage.getItem(STORAGE.voice) || "";
  select.replaceChildren();
  const auto = document.createElement("option"); auto.value = ""; auto.textContent = "Автоматический русский голос"; select.appendChild(auto);
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.getVoices().filter(v => v.lang.toLowerCase().startsWith("ru")).forEach(voice => {
    const option = document.createElement("option"); option.value = voice.name; option.textContent = voice.name; select.appendChild(option);
  });
  select.value = previous;
}
if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = loadVoices;
$("saveSettings").addEventListener("click", () => {
  localStorage.setItem(STORAGE.name, $("nameInput").value.trim());
  const newKey = $("keyInput").value.trim(), oldKey = localStorage.getItem(STORAGE.key);
  localStorage.setItem(STORAGE.key, newKey);
  if (newKey !== oldKey) { accessToken = null; tokenExpires = 0; }
  localStorage.setItem(STORAGE.voice, $("voiceSelect").value);
  localStorage.setItem(STORAGE.model, $("modelSelect").value);
  localStorage.setItem(STORAGE.speak, String($("speakCheckbox").checked));
  updateMode(); $("settings").classList.remove("open"); setStatus("Настройки сохранены");
});

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", async () => {
    try { await navigator.serviceWorker.register("./service-worker.js"); console.log("Alice PWA: Service Worker активен"); }
    catch (error) { console.error("Ошибка регистрации SW:", error); }
  });
}
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault(); deferredInstallPrompt = event; $("installBtn").hidden = false;
});
$("installBtn").addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt(); await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null; $("installBtn").hidden = true;
});
window.addEventListener("appinstalled", () => { $("installBtn").hidden = true; setStatus("Алиса PRO установлена"); });

updateMode(); renderHistory(); initRecognition(); loadVoices();
console.log("Алиса PRO запущена");
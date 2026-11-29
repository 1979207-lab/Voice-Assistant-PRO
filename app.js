"use strict";

// Джек — голосовой помощник. Ключ хранится только в localStorage этого браузера.
// Прямой вызов GigaChat из браузера может быть заблокирован CORS-политикой.

const CONFIG = {
  oauthUrl: "https://ngw.devices.sberbank.ru:9443/api/v2/oauth",
  apiUrl: "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
  scope: "GIGACHAT_API_PERS",
  systemPrompt: "Ты — голосовой помощник Джек. Отвечай кратко (1–2 предложения), дружелюбно, на русском.",
  maxHistory: 50,
  contextMessages: 10
};

const STORAGE = {
  key: "alice_auth_key", naraKey: "jack_nararouter_key", naraModel: "jack_nararouter_model", geminiKey: "jack_gemini_key", openrouterKey: "jack_openrouter_key", openrouterModel: "jack_openrouter_model", openrouterManualModel: "jack_openrouter_manual_model", provider: "jack_provider",
  ollamaUrl: "jack_ollama_url", geminiModel: "jack_gemini_model",
  name: "alice_user_name", history: "alice_history", voice: "alice_voice",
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
  label.textContent = role === "user" ? "ВЫ" : "ДЖЕК";
  const body = document.createElement("div");
  body.textContent = content;
  item.append(label, body);
  chat.appendChild(item);
  chat.scrollTop = chat.scrollHeight;
}
function renderHistory() {
  chat.replaceChildren();
  if (!history.length) {
    renderMessage("assistant", "Привет! Я Джек. Чем могу помочь?");
    return;
  }
  history.forEach(item => renderMessage(item.role, item.content));
}
function getProvider() {
  const saved = localStorage.getItem(STORAGE.provider);
  // Если ранее был выбран Gemini, но ключ не добавлен, переключаемся на OpenRouter.
  if (!saved || (saved === "gemini" && !localStorage.getItem(STORAGE.geminiKey)?.trim())) return "openrouter";
  return saved;
}
function hasProviderCredentials() {
  const provider = getProvider();
  if (provider === "nararouter") return !!localStorage.getItem(STORAGE.naraKey)?.trim();
  if (provider === "openrouter") return !!localStorage.getItem(STORAGE.openrouterKey)?.trim();
  if (provider === "gemini") return !!localStorage.getItem(STORAGE.geminiKey)?.trim();
  if (provider === "gigachat") return !!localStorage.getItem(STORAGE.key)?.trim();
  return true;
}
function updateMode() {
  const provider = getProvider();
  const ready = hasProviderCredentials();
  modeBadge.textContent = ready ? (provider === "nararouter" ? "NaraRouter · AI gateway" : provider === "ollama" ? "Локальный ИИ · Ollama" : provider === "gemini" ? "Google Gemini" : provider === "openrouter" ? "OpenRouter · бесплатные модели" : "GigaChat") : "Добавь API-ключ в настройках";
  modeBadge.classList.toggle("hidden", false);
}
function updateProviderFields() {
  const provider = $("providerSelect").value;
  $("nararouterSettings").classList.toggle("hidden", provider !== "nararouter");
  $("openrouterSettings").classList.toggle("hidden", provider !== "openrouter");
  $("geminiSettings").classList.toggle("hidden", provider !== "gemini");
  $("openrouterManualWrap").classList.toggle("hidden", $("openrouterModelSelect").value !== "manual");
  $("ollamaSettings").classList.toggle("hidden", provider !== "ollama");
  $("gigachatSettings").classList.toggle("hidden", provider !== "gigachat");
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

async function requestOpenRouter(userText) {
  const key = localStorage.getItem(STORAGE.openrouterKey)?.trim();
  if (!key) throw new Error("Добавь OpenRouter API key в настройках Джека. Создать ключ можно на openrouter.ai/keys.");
  const selectedModel = localStorage.getItem(STORAGE.openrouterModel) || "openrouter/free";
  const model = selectedModel === "manual"
    ? (localStorage.getItem(STORAGE.openrouterManualModel) || "").trim()
    : selectedModel;
  if (!model) throw new Error("Укажи ID модели OpenRouter или выбери автоматический подбор бесплатной модели.");
  const context = history.slice(0, -1).slice(-CONFIG.contextMessages).map(item => ({role:item.role, content:item.content}));
  const name = getName();
  const messages = [{role:"system",content:CONFIG.systemPrompt},...context,{role:"user",content:name ? `Обращайся ко мне по имени ${name}, если это уместно.\\n${userText}` : userText}];
  let response;
  try {
    response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method:"POST",
      headers:{"Content-Type":"application/json","Authorization":"Bearer "+key,"HTTP-Referer":"https://1979207-lab.github.io/Voice-Assistant-PRO/","X-Title":"Джек — голосовой помощник"},
      body:JSON.stringify({model,messages,temperature:0.7,max_tokens:700})
    });
  } catch { throw new Error("Не удалось подключиться к OpenRouter. Проверь интернет или доступность сервиса."); }
  const data = await response.json().catch(()=>({}));
  if (!response.ok) {
    const message = data?.error?.message || data?.message || "";
    if (response.status === 401) throw new Error("OpenRouter: API-ключ недействителен. Проверь ключ.");
    if (response.status === 402) throw new Error("OpenRouter: для выбранной модели нужны средства на балансе. Выбери бесплатную модель.");
    if (response.status === 403) throw new Error("OpenRouter: доступ к модели запрещён. Попробуй другую бесплатную модель. " + message);
    if (response.status === 429) throw new Error("Лимит бесплатных запросов OpenRouter исчерпан или модель перегружена. Попробуй позже.");
    throw new Error(message || `Ошибка OpenRouter: HTTP ${response.status}`);
  }
  const answer = data?.choices?.[0]?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) throw new Error("OpenRouter не вернул текстовый ответ.");
  return answer.trim();
}

async function requestNaraRouter(userText) {
  const key = localStorage.getItem(STORAGE.naraKey)?.trim();
  if (!key) throw new Error("Добавь NaraRouter API key в настройках. Ключ начинается с sk-nry-.");
  const model = (localStorage.getItem(STORAGE.naraModel) || "auto/bynara").trim() || "auto/bynara";
  const context = history.slice(0, -1).slice(-CONFIG.contextMessages).map(item => ({role:item.role, content:item.content}));
  const name = getName();
  const messages = [{role:"system",content:CONFIG.systemPrompt},...context,{role:"user",content:name ? `Обращайся ко мне по имени ${name}, если это уместно.\\n${userText}` : userText}];
  let response;
  try {
    response = await fetch("https://router.bynara.id/v1/chat/completions", {
      method:"POST",
      headers:{"Content-Type":"application/json","Authorization":"Bearer "+key,"Accept":"application/json"},
      body:JSON.stringify({model,messages,temperature:0.7,max_tokens:700})
    });
  } catch { throw new Error("Не удалось подключиться к NaraRouter. Проверь интернет и доступность сервиса."); }
  const data = await response.json().catch(()=>({}));
  if (!response.ok) {
    const message = data?.error?.message || data?.message || "";
    if (response.status === 401) throw new Error("NaraRouter: API-ключ недействителен. Проверь ключ.");
    if (response.status === 402) throw new Error("NaraRouter: недостаточно средств или не подключён подходящий тариф. Проверь баланс и тариф в кабинете.");
    if (response.status === 403) throw new Error("NaraRouter: доступ к модели запрещён для твоего тарифа. Проверь доступные модели.");
    if (response.status === 429) throw new Error("NaraRouter: превышен лимит запросов или дневная квота. Попробуй позже.");
    throw new Error(message || `Ошибка NaraRouter: HTTP ${response.status}`);
  }
  const answer = data?.choices?.[0]?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) throw new Error("NaraRouter не вернул текстовый ответ.");
  return answer.trim();
}

async function requestGemini(userText) {
  const key = localStorage.getItem(STORAGE.geminiKey)?.trim();
  if (!key) throw new Error("Добавь Gemini API key в настройках Джека. Получить его можно на aistudio.google.com/apikey.");
  const model = localStorage.getItem(STORAGE.geminiModel) || "gemini-2.5-flash";
  const context = history.slice(0, -1).slice(-CONFIG.contextMessages).map(item => ({
    role: item.role === "assistant" ? "model" : "user",
    parts: [{text: item.content}]
  }));
  const name = getName();
  const contents = [...context, {role:"user", parts:[{text:name ? `Обращайся ко мне по имени ${name}, если это уместно.\\n${userText}` : userText}]}];
  let response;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method:"POST",
      headers:{"Content-Type":"application/json", "x-goog-api-key":key},
      body:JSON.stringify({
        systemInstruction:{parts:[{text:CONFIG.systemPrompt}]},
        contents,
        generationConfig:{temperature:0.7, maxOutputTokens:700}
      })
    });
  } catch { throw new Error("Не удалось подключиться к Gemini. Проверь интернет и доступность Google AI."); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data?.error?.message || "";
    if (response.status === 400 || response.status === 403) throw new Error("Gemini отклонил запрос. Проверь API-ключ, доступ к модели и настройки проекта. " + message);
    if (response.status === 401) throw new Error("Gemini: API-ключ недействителен.");
    if (response.status === 429) throw new Error("Достигнут лимит Gemini. Подожди и повтори запрос.");
    throw new Error(message || `Ошибка Gemini: HTTP ${response.status}`);
  }
  const answer = data?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
  if (!answer) throw new Error("Gemini не вернул текстовый ответ.");
  return answer;
}
async function requestOllama(userText) {
  const base = (localStorage.getItem(STORAGE.ollamaUrl) || "http://localhost:8080").trim().replace(/\/$/, "");
  if (location.protocol === "https:" && /^http:\/\//i.test(base)) {
    throw new Error("Браузер блокирует HTTP-подключение к Ollama со страницы HTTPS. На компьютере открой локальную версию Джека: http://localhost:8080. На GitHub Pages используй Gemini.");
  }
  const endpoint = base ? base + "/api/chat" : "/api/chat";
  const context = history.slice(0, -1).slice(-CONFIG.contextMessages).map(item => ({role:item.role, content:item.content}));
  const name = getName();
  const messages = [{role:"system",content:CONFIG.systemPrompt},...context,{role:"user",content:name ? `Обращайся ко мне по имени ${name}, если это уместно.\\n${userText}` : userText}];
  let response;
  try {
    response = await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages})});
  } catch { throw new Error("Не удалось подключиться к локальному серверу Джека. На ПК открой http://localhost:8080 и проверь, что Ollama запущена."); }
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error || `Ошибка локального сервера: HTTP ${response.status}`);
  const answer = data.content || data.message?.content;
  if (!answer?.trim()) throw new Error("Ollama вернула пустой ответ.");
  return answer.trim();
}
async function sendMessage(text) {
  text = String(text || "").trim();
  if (!text || busy) return;
  busy = true;
  $("userInput").value = "";
  renderMessage("user", text);
  saveMessage("user", text);
  try {
    setStatus("Думаю…");
    const provider = getProvider();
    let answer;
    if (provider === "nararouter") answer = await requestNaraRouter(text);
    else if (provider === "openrouter") answer = await requestOpenRouter(text);
    else if (provider === "gemini") answer = await requestGemini(text);
    else if (provider === "ollama") answer = await requestOllama(text);
    else answer = await requestGigaChat(text);
    saveMessage("assistant", answer);
    renderMessage("assistant", answer);
    speak(answer);
    if (localStorage.getItem(STORAGE.speak) === "false") setStatus("Готова к общению");
  } catch (error) {
    console.error("Jack error:", error);
    renderMessage("assistant", "⚠ " + (error.message || "Неизвестная ошибка."));
    setStatus("Ошибка подключения");
  } finally {
    busy = false;
    micBtn.classList.remove("listening");
    micLabel.textContent = "Нажми и говори";
    updateMode();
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
async function loadOpenRouterModels() {
  const select = $("openrouterModelSelect");
  const status = $("openrouterModelsStatus");
  const previous = localStorage.getItem(STORAGE.openrouterModel) || select.value || "openrouter/free";
  status.textContent = "Загружаю актуальный список бесплатных моделей…";
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models", {headers:{"Accept":"application/json"}});
    if (!response.ok) throw new Error("HTTP " + response.status);
    const payload = await response.json();
    const freeModels = (payload.data || []).filter(model =>
      typeof model.id === "string" &&
      model.id.endsWith(":free") &&
      Number(model.pricing?.prompt) === 0 &&
      Number(model.pricing?.completion) === 0 &&
      (model.architecture?.output_modalities || []).includes("text")
    ).sort((a,b) => (a.name || a.id).localeCompare(b.name || b.id));
    const options = [
      {value:"openrouter/free", label:"Автовыбор бесплатной модели (рекомендуется)"},
      ...freeModels.map(model => ({value:model.id,label:(model.name || model.id) + " · бесплатно"})),
      {value:"manual",label:"Ввести ID модели вручную"}
    ];
    select.replaceChildren();
    for (const item of options) {
      const option=document.createElement("option");
      option.value=item.value; option.textContent=item.label; select.appendChild(option);
    }
    select.value = options.some(item=>item.value===previous) ? previous : "openrouter/free";
    status.textContent = freeModels.length
      ? "Найдено бесплатных текстовых моделей: " + freeModels.length + ". Список обновляется с OpenRouter."
      : "Не удалось найти бесплатные текстовые модели. Можно оставить автоматический выбор.";
    updateProviderFields();
  } catch (error) {
    status.textContent = "Не удалось загрузить список моделей. Проверь интернет; автоматический выбор openrouter/free всё равно доступен.";
  }
}

function openSettings() {
  $("nameInput").value = getName();
  $("providerSelect").value = getProvider();
  $("nararouterKeyInput").value = localStorage.getItem(STORAGE.naraKey) || "";
  $("nararouterModelInput").value = localStorage.getItem(STORAGE.naraModel) || "auto/bynara";
  $("openrouterKeyInput").value = localStorage.getItem(STORAGE.openrouterKey) || "";
  $("openrouterModelSelect").value = localStorage.getItem(STORAGE.openrouterModel) || "openrouter/free";
  $("openrouterManualModel").value = localStorage.getItem(STORAGE.openrouterManualModel) || "";
  $("geminiKeyInput").value = localStorage.getItem(STORAGE.geminiKey) || "";
  $("geminiModelSelect").value = localStorage.getItem(STORAGE.geminiModel) || "gemini-2.5-flash";
  $("ollamaUrlInput").value = localStorage.getItem(STORAGE.ollamaUrl) || "http://localhost:8080";
  $("keyInput").value = localStorage.getItem(STORAGE.key) || "";
  $("modelSelect").value = localStorage.getItem(STORAGE.model) || "GigaChat";
  $("speakCheckbox").checked = localStorage.getItem(STORAGE.speak) !== "false";
  updateProviderFields();
  $("settings").classList.add("open"); loadVoices();
  if ($("providerSelect").value === "openrouter") loadOpenRouterModels();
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
$("providerSelect").addEventListener("change", updateProviderFields);
$("openrouterModelSelect").addEventListener("change", updateProviderFields);
$("refreshOpenRouterModels").addEventListener("click", loadOpenRouterModels);
$("saveSettings").addEventListener("click", () => {
  localStorage.setItem(STORAGE.name, $("nameInput").value.trim());
  const newKey = $("keyInput").value.trim(), oldKey = localStorage.getItem(STORAGE.key);
  localStorage.setItem(STORAGE.key, newKey);
  localStorage.setItem(STORAGE.geminiKey, $("geminiKeyInput").value.trim());
  localStorage.setItem(STORAGE.naraKey, $("nararouterKeyInput").value.trim());
  localStorage.setItem(STORAGE.naraModel, $("nararouterModelInput").value.trim() || "auto/bynara");
  localStorage.setItem(STORAGE.openrouterKey, $("openrouterKeyInput").value.trim());
  localStorage.setItem(STORAGE.openrouterModel, $("openrouterModelSelect").value);
  localStorage.setItem(STORAGE.openrouterManualModel, $("openrouterManualModel").value.trim());
  localStorage.setItem(STORAGE.provider, $("providerSelect").value);
  localStorage.setItem(STORAGE.geminiModel, $("geminiModelSelect").value);
  localStorage.setItem(STORAGE.ollamaUrl, $("ollamaUrlInput").value.trim().replace(/\/$/, ""));
  if (newKey !== oldKey) { accessToken = null; tokenExpires = 0; }
  localStorage.setItem(STORAGE.voice, $("voiceSelect").value);
  localStorage.setItem(STORAGE.model, $("modelSelect").value);
  localStorage.setItem(STORAGE.speak, String($("speakCheckbox").checked));
  updateMode(); $("settings").classList.remove("open"); setStatus("Настройки сохранены");
});

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", async () => {
    try { await navigator.serviceWorker.register("./service-worker.js"); console.log("Джек PWA: Service Worker активен"); }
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
window.addEventListener("appinstalled", () => { $("installBtn").hidden = true; setStatus("Джек установлен"); });

updateMode(); renderHistory(); initRecognition(); loadVoices();
console.log("Джек запущен");
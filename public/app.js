import {icon, screens, crystalStage, bindShowcase} from "./showcase.js";
import { communityPage, bindCommunity } from "./community.js";
const state = {
  summary: null,
  me: null,
  adminData: null,
  adminTab: "releases", // Opens right on clear release publishing or whatever user picks
  route: window.location.pathname || "/",
};

let renderId = 0;

const root = document.getElementById("appRoot");
const headerAuth = document.getElementById("headerAuthArea");
const navAdmin = document.getElementById("navAdmin");
const modalBackdrop = document.getElementById("modalBackdrop");

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtDate(iso) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      timeZone: "UTC",
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function fmtDateTime(iso) {
  if (!iso) return "—";
  try {
    return (
      new Intl.DateTimeFormat("ru-RU", {
        timeZone: "UTC",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(iso)) + " UTC"
    );
  } catch {
    return iso;
  }
}

function fmtMb(bytes) {
  if (!bytes || bytes <= 0) return "—";
  return (bytes / 1048576).toFixed(1) + " МБ";
}

function fmtRemaining(access) {
  if (!access || !access.active) return "Не активна";
  if (access.lifetime) return "Навсегда";
  const ms = Math.max(0, Date.parse(access.expiresAt) - Date.now());
  if (ms <= 0) return "Истекла";
  const totalMin = Math.floor(ms / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  return days > 0 ? `${days} дн. ${hours} ч. ${mins} мин.` : `${hours} ч. ${mins} мин.`;
}

function toast(msg, type = "ok") {
  const stack = document.getElementById("toastStack");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Ошибка ${res.status}`);
  return data;
}

const menuToggle=document.querySelector(".menu-toggle");
const menu=document.querySelector("#mainNav");
function setMenu(open){
  menuToggle.setAttribute("aria-expanded",String(open));
  menu.classList.toggle("expanded",open);
}
menuToggle.addEventListener("click",()=>setMenu(!menu.classList.contains("expanded")));
document.addEventListener("pointerdown",e=>{if(!e.target.closest(".topbar"))setMenu(false)});
document.addEventListener("keydown",e=>{
  if(e.key==="Escape" && menu.classList.contains("expanded")){setMenu(false);menuToggle.focus()}
});

function scrollToRoute(animate=false) {
  const section=location.hash && document.getElementById(location.hash.slice(1));
  const behavior=animate && !reducedMotion.matches ? "smooth" : "instant";
  if(section) section.scrollIntoView({behavior});
  else window.scrollTo({top:0,behavior});
}

async function navigate(path, opts = {}) {
  setMenu(false);
  const deviceCode = new URLSearchParams(location.search).get("device");
  if (deviceCode && ["/login", "/register"].includes(path)) path += "?device=" + encodeURIComponent(deviceCode);
  if (opts.adminTab) state.adminTab = opts.adminTab;
  const sameHome=state.route==="/" && root.querySelector(".landing") && path.split("#")[0]==="/";
  const changed=location.pathname+location.search+location.hash!==path;
  if (changed) history.pushState({}, "", path);
  state.route=location.pathname;
  if (sameHome) {renderHeader();scrollToRoute(true);return}
  await render({animateRoute:changed});
  scrollToRoute();
}

function markRoute(matched) {
  document.querySelectorAll("#mainNav a").forEach((a) => {
    const r = a.dataset.route;
    a.classList.toggle("active",r===matched);
    if(r===matched) a.setAttribute("aria-current","page");
    else a.removeAttribute("aria-current");
  });
}

function renderHeader() {
  markRoute(state.route==="/" && ["#pricing","#inside"].includes(location.hash) ? location.hash : state.route);
  document.getElementById("mainNav").classList.toggle("member-menu",Boolean(state.me?.authenticated));
  const me = state.me;
  document.getElementById("navCommunity").classList.toggle("hidden", !me?.authenticated);
  document.getElementById("footerCommunity").classList.toggle("hidden", !me?.authenticated);
  navAdmin.classList.toggle("hidden", !(me && (me.isAdmin || me.canAccessAdmin || me.user?.role === "owner" || me.user?.role === "admin")));

  if (me && me.authenticated && me.user) {
    const u = me.user;
    const initial = (u.username || "N")[0].toUpperCase();
    const avatarHtml = u.avatarUrl ? `<img src="${esc(u.avatarUrl)}" alt="" />` : esc(initial);
    headerAuth.innerHTML = `
      <a href="/profile" data-link class="btn btn-sm" style="padding:5px 12px 5px 6px">
        <span class="avatar-sm">${avatarHtml}</span>
        <span>${esc(u.username)}</span>
      </a>
    `;
  } else {
    headerAuth.innerHTML = `
      <a href="/login" data-link class="plain-login">Войти</a>
      <a href="/register" data-link class="btn btn-primary btn-sm">Регистрация</a>
    `;
  }
}

async function refreshCore() {
  const [summary, me] = await Promise.all([
    api("/api/public/summary").catch(() => null),
    api("/api/web/me").catch(() => ({ authenticated: false, isAdmin: false, user: null })),
  ]);
  state.summary = summary;
  state.me = me;
  renderHeader();
}

// ───────────────────────── HOME PAGE ─────────────────────────
function renderHome() {
  const s = state.summary || {
    clientVersion: null,
    launcherVersion: null,
    minecraftVersion: "1.21.11 Fabric",
    settings: { betaPriceRub: 0, plans: [] },
    changelog: [],
  };
  const user = state.me?.user;
  const canDownload = Boolean(user && user.access?.active && s.hasLauncherFile);
  const betaPrice = s.settings?.betaPriceRub || 0;

  return `
    <div class="page-view landing">
      <section class="intro" aria-labelledby="product-name">
        <canvas aria-hidden="true" class="night"></canvas>
        <div class="intro-inner">
          <div class="pitch">
            <div class="edition">${icon("cube")} Minecraft 1.21.11 <i></i> Fabric</div>
            <h1 id="product-name">Nexson</h1>
            <p>Настрой HUD под себя, сохрани конфиги в облаке и играй с друзьями на одном сервере.</p>
            <div class="actions">
              ${canDownload ? `<a href="/download/launcher.exe" class="btn btn-primary">${icon("download")} Скачать лаунчер</a>` :
                `<a href="${user?"/profile":"/register"}" data-link class="btn btn-primary">${user?"Личный кабинет":"Начать играть"} ${icon("arrow")}</a>`}
              <a class="btn steps-link" href="/#start" data-link>${icon("book")} Как начать</a>
              ${user?.role === "owner" ? `<a href="/admin" data-link class="btn">Выложить обновление</a>` : ""}
            </div>
            <small class="trial">${!user ? icon("clock")+"Первые 2 часа бесплатно" : canDownload ? "Windows · NexonLauncher.exe" : "Управляй подпиской в личном кабинете"}</small>
          </div>
          ${crystalStage()}
        </div>
        <a class="explore" data-link href="/#inside" aria-label="Перейти к возможностям">${icon("down")}</a>
      </section>

      <section class="section reveal showcase" id="inside">
        <div class="section-head">
          <h2>Внутри Nexson</h2>
          <a class="text-link" href="/scripts" data-link>Скрипты и команды ${icon("out")}</a>
        </div>
        <div class="demo">
          <div class="panels">
            ${screens.map(([slug,label,body,symbol],i)=>`
              <button type="button" class="screen-btn" aria-controls="preview-${slug}" aria-pressed="${!i}">
                ${icon(symbol)}<span>${label}</span>${icon("arrow")}
              </button>
              <p ${i?"hidden":""}>${body}</p>`).join("")}
          </div>
          <button type="button" class="screen-preview" aria-label="Увеличить изображение лаунчера">
            ${screens.map(([slug,label],i)=>`<img id="preview-${slug}" loading="lazy" decoding="async" width="1120" height="700"
              src="/launcher-${slug}.png" alt="Лаунчер Nexson — ${label}" ${i?"hidden":""} />`).join("")}
          </button>
        </div>
        <dialog class="full-screen" aria-label="Лаунчер Nexson"><button type="button" aria-label="Закрыть">×</button><img alt="" /></dialog>
      </section>

      <section class="section reveal" id="start">
        <div class="section-head"><h2>Как начать играть</h2></div>
        <div class="grid-3 onboarding">
          <article><span>01</span><h3>Создай аккаунт</h3>
            <p>Пробный доступ действует два часа с момента <a href="/register" data-link>регистрации</a>.</p></article>
          <article><span>02</span><h3>Скачай лаунчер</h3>
            <p>Открой <a href="${user?"/profile":"/login"}" data-link>личный кабинет</a> и скачай NexonLauncher.exe для Windows.</p></article>
          <article><span>03</span><h3>Нажми «Играть»</h3>
            <p>Войди через сайт, по логину или ключу. Лаунчер установит клиент и Fabric 1.21.11.</p></article>
        </div>
      </section>

      <section class="section reveal" id="pricing">
        <div class="section-head">
          <h2>Тарифы</h2>
          <span class="muted">В каждом тарифе есть облако и автообновления</span>
        </div>
        <div class="grid-3">
          ${(s.settings?.plans || []).map(p=>`
            <article class="card price-card ${p.lifetime?"permanent":""}">
              <h3>${icon(p.lifetime?"infinity":"clock")}${esc(p.title)}</h3>
              <div class="price-val">${esc(p.priceRub)} <span>₽</span></div>
              <button class="btn ${p.lifetime?"btn-primary":""}" data-buy-plan="${esc(p.id)}">Оформить заявку ${icon("arrow")}</button>
            </article>`).join("") || `<p class="muted">Сейчас нет доступных тарифов. <a data-link href="/support">Поддержка →</a></p>`}
        </div>
        ${betaPrice>0 ? `<div class="between beta-option"><div><strong>Ранний доступ к Beta</strong>
          <p>Тестируй обновления до релиза. В тестовых сборках возможны ошибки.</p></div>
          <button class="btn" id="buyBetaOnlyBtn">Добавить Beta · ${esc(betaPrice)} ₽</button></div>`:""}
      </section>
      ${s.changelog?.length ? `<section class="section reveal">
        <div class="section-head"><h2>Последние обновления</h2><a href="/changelog" data-link class="text-link">Вся история ${icon("arrow")}</a></div>
        <div class="grid-2">${s.changelog.slice(0,4).map(renderChangelogCard).join("")}</div>
      </section>` : ""}
    </div>
  `;
}

function renderChangelogCard(entry) {
  return `
    <article class="card card-hover">
      <div class="between" style="margin-bottom:10px">
        <div class="row" style="gap:8px">
          <span class="pill">${entry.kind === "client" ? "Клиент" : "Лаунчер"}</span>
          <strong class="mono">v${esc(entry.version)}</strong>
          ${
            entry.bothChannels || entry.channel === "stable+beta"
              ? `<span class="pill pill-ok">Stable + Beta</span>`
              : entry.beta
              ? `<span class="pill pill-warn">Beta</span>`
              : ""
          }
        </div>
        <span class="small muted">${fmtDate(entry.date)}</span>
      </div>
      ${entry.beta && !entry.bothChannels ? `<div class="small" style="color:var(--warn);margin-bottom:8px">Это бета-тестирование. Возможны ошибки.</div>` : ""}
      <ul style="margin:0;padding-left:18px;color:var(--muted);font-size:13px;line-height:1.65">
        ${(entry.changes || []).map((c) => `<li>${esc(c)}</li>`).join("")}
      </ul>
    </article>
  `;
}

function renderChangelogPage() {
  const list = state.summary?.changelog || [];
  const clientList = list.filter((e) => e.kind === "client");
  const launcherList = list.filter((e) => e.kind === "launcher");
  return `
    <div class="page-view">
      <div class="section-head">
        <div>
          <h2 class="title-chrome">История обновлений</h2>
          <p>Все опубликованные релизы клиента и лаунчера</p>
        </div>
      </div>
      <div class="grid-2">
        <div style="display:flex;flex-direction:column;gap:14px">
          <h3 class="small muted" style="margin:0">Minecraft-клиент</h3>
          ${clientList.length ? clientList.map(renderChangelogCard).join("") : `<div class="card muted small">Пока нет записей</div>`}
        </div>
        <div style="display:flex;flex-direction:column;gap:14px">
          <h3 class="small muted" style="margin:0">Лаунчер</h3>
          ${launcherList.length ? launcherList.map(renderChangelogCard).join("") : `<div class="card muted small">Пока нет записей</div>`}
        </div>
      </div>
    </div>
  `;
}

function renderLoginPage() {
  return `
    <div class="page-view access"><div class="access-art"><canvas class="night" aria-hidden="true"></canvas>${crystalStage()}<strong>Nexson</strong></div>
      <div class="card">
        <h2 class="title-chrome" style="margin:0 0 6px;font-size:26px">Вход в аккаунт</h2>
        <p class="small muted" style="margin:0 0 18px">Один логин для сайта и лаунчера.</p>
        <form id="loginForm">
          <div class="field"><label for="loginForm-login">Логин или Email</label><input class="input" id="loginForm-login" name="login" required autocomplete="username" placeholder="Логин или почта" /></div>
          <div class="field"><label for="loginForm-password">Пароль</label><input class="input" type="password" id="loginForm-password" name="password" required autocomplete="current-password" /></div>
          <button class="btn btn-primary" style="width:100%" type="submit">Войти</button>
        </form>
        <div class="small muted" style="margin-top:14px;text-align:center">
          Нет аккаунта? <a href="/register" data-link style="color:#ffffff">Регистрация (2 ч бесплатно)</a>
        </div>
      </div>
    </div>
  `;
}

function renderRegisterPage() {
  return `
    <div class="page-view access"><div class="access-art"><canvas class="night" aria-hidden="true"></canvas>${crystalStage()}<strong>Nexson</strong></div>
      <div class="card">
        <span class="pill pill-ok" style="margin-bottom:10px">2 часа бесплатно</span>
        <h2 class="title-chrome" style="margin:0 0 6px;font-size:26px">Регистрация</h2>
        <p class="small muted" style="margin:0 0 18px">Этот аккаунт подойдёт и для лаунчера.</p>
        <form id="registerForm">
          <div class="field"><label for="registerForm-username">Логин для сайта и лаунчера</label><input class="input" id="registerForm-username" name="username" required pattern="[A-Za-z0-9_]{3,20}" autocomplete="username" placeholder="Придумайте логин" /></div>
          <div class="field"><label for="registerForm-email">Email</label><input class="input" type="email" id="registerForm-email" name="email" required placeholder="you@example.com" /></div>
          <div class="field"><label for="registerForm-password">Пароль (от 6 символов)</label><input class="input" type="password" id="registerForm-password" name="password" required minlength="6" /></div>
          <button class="btn btn-primary" style="width:100%" type="submit">Создать аккаунт</button>
        </form>
        <div class="small muted" style="margin-top:14px;text-align:center">
          Уже есть аккаунт? <a href="/login" data-link style="color:#ffffff">Войти</a>
        </div>
      </div>
    </div>
  `;
}

function renderLauncherAuthPage() {
  const params = new URLSearchParams(window.location.search);
  const code = (params.get("code") || "").toUpperCase();
  const user = state.me?.user;
  return `
    <div class="page-view" style="max-width:440px;margin:40px auto">
      <div class="card" style="text-align:center">
        <span class="pill">Авто-вход лаунчера</span>
        <h2 class="title-chrome" style="margin:12px 0 8px;font-size:26px">Подтверждение входа</h2>
        <p class="small muted" style="margin:0 0 16px">Нажмите кнопку ниже — лаунчер войдёт в ваш аккаунт автоматически.</p>
        <div class="card-inner mono" style="font-size:22px;letter-spacing:0.15em;margin-bottom:18px">${esc(code || "НЕТ КОДА")}</div>
        ${
          !user
            ? `<a href="/login?device=${encodeURIComponent(code)}" data-link class="btn btn-primary" style="width:100%">Сначала войдите на сайт</a>`
            : `<p class="small" style="margin:0 0 16px">Аккаунт: <strong>${esc(user.username)}</strong> (UID ${user.uid})</p>
               <button class="btn btn-primary" style="width:100%" id="approveLauncherBtn" data-code="${esc(code)}" ${code ? "" : "disabled"}>Разрешить вход в лаунчер</button>`
        }
      </div>
    </div>
  `;
}

function renderProfilePage() {
  const me = state.me;
  if (!me?.authenticated || !me.user) return renderLoginPage();
  const u = me.user;
  const acc = u.access;
  const initial = (u.username || "N")[0].toUpperCase();
  const purchases = me.purchases || [];

  return `
    <div class="page-view" style="display:flex;flex-direction:column;gap:16px">
      <div class="card between identity">
        <div class="row" style="gap:16px">
          <div class="avatar-wrap">
            <div class="avatar-circle">${u.avatarUrl ? `<img src="${esc(u.avatarUrl)}" alt="" />` : esc(initial)}</div>
            <span class="avatar-status" style="background:${acc.active ? "var(--ok)" : "var(--dim)"}"></span>
          </div>
          <div>
            <div class="row" style="gap:8px">
              <h2 style="margin:0;font-size:22px">${esc(u.username)}</h2>
              <span class="pill mono">UID ${u.uid}</span>
              ${u.role === "owner" ? `<span class="pill pill-ok">Владелец</span>` : u.role === "support" ? `<span class="pill">Поддержка</span>` : ""}
            </div>
            <div class="small muted" style="margin-top:4px">${esc(u.email)}</div>
          </div>
        </div>
        <div class="row">
          <button class="btn btn-sm" id="openAvatarModalBtn">Сменить фото</button>
          <button class="btn btn-sm btn-danger" id="logoutBtn">Выйти</button>
        </div>
      </div>

      ${
        u.role === "owner"
          ? `<div class="card card-featured between">
               <div>
                 <strong>Быстрые действия владельца</strong>
                 <div class="small muted">Публикация патчей (~9 МБ), лаунчера (.exe) и тяжёлого архива (300 МБ)</div>
               </div>
               <div class="row">
                 <button class="btn btn-primary btn-sm" data-go-admin="releases">Выложить патч / лаунчер</button>
                 <button class="btn btn-ok btn-sm" data-go-admin="heavy">Залить 300 МБ архив</button>
                 <button class="btn btn-sm" data-go-admin="users">Пользователи</button>
               </div>
             </div>`
          : ""
      }

      <div class="grid-2">
        <div class="card">
          <div class="between" style="margin-bottom:14px">
            <h3 style="margin:0;font-size:16px">Подписка аккаунта</h3>
            <span class="pill ${acc.active ? "pill-ok" : "pill-err"}">${acc.active ? "Активна" : "Не активна"}</span>
          </div>
          <div class="grid-2" style="gap:10px;margin-bottom:12px">
            <div class="card-inner"><div class="small muted">Тариф</div><strong>${esc(acc.planLabel)}</strong></div>
            <div class="card-inner"><div class="small muted">Осталось</div><strong id="liveSubTimer">${esc(fmtRemaining(acc))}</strong></div>
            <div class="card-inner"><div class="small muted">Beta-доступ</div><strong style="color:${acc.beta ? "var(--ok)" : "var(--muted)"}">${acc.beta ? "Включён" : "Нет"}</strong></div>
            <div class="card-inner"><div class="small muted">ПК (HWID)</div><strong class="mono small">${u.hwidBound ? esc(u.hwidMasked) : "Привяжется при входе"}</strong></div>
          </div>
          ${
            u.launcherKey
              ? `<div class="card-inner between" style="margin-bottom:16px;gap:10px;flex-wrap:wrap">
                  <div>
                    <div class="small muted">Персональный ключ лаунчера (выдаётся 1 раз навсегда)</div>
                    <strong class="mono" style="font-size:14px;letter-spacing:.04em">${esc(u.launcherKey)}</strong>
                  </div>
                  <button class="btn btn-sm" type="button" data-copy-launcher-key="${esc(u.launcherKey)}">Копировать</button>
                </div>`
              : ""
          }
          <div class="row">
            ${
              acc.active && !state.summary?.hasLauncherFile ? `<span class="pill">Лаунчер готовится к публикации</span>` : acc.active
                ? `<a href="/download/launcher.exe" class="btn btn-primary">Скачать лаунчер (.exe)</a>`
                : `<a href="/#pricing" data-link class="btn btn-primary">Оформить подписку</a>`
            }
            <a href="/support" data-link class="btn">Поддержка</a>
          </div>
          <p class="small muted" style="margin:10px 0 0">После входа лаунчер отдельно проверяет версии клиента и ресурсов.</p>
        </div>

        <div class="card">
          <h3 style="margin:0 0 6px;font-size:16px">Активировать ключ</h3>
          <p class="small muted" style="margin:0 0 14px">Ключ <span class="mono">NXN-XXXX-XXXX-XXXX</span> продлевает подписку прямо на вашем аккаунте.</p>
          <form id="redeemKeyForm" class="row" style="align-items:stretch">
            <input class="input mono" name="key" placeholder="NXN-XXXX-XXXX-XXXX" required style="flex:1;text-transform:uppercase" />
            <button class="btn btn-primary btn-sm" type="submit">Активировать</button>
          </form>

          <h4 style="margin:18px 0 8px;font-size:13.5px;color:var(--muted)">Мои заявки</h4>
          ${
            purchases.length
              ? purchases
                  .slice(0, 4)
                  .map(
                    (p) => `
                  <div class="card-inner between" style="margin-bottom:8px">
                    <div><strong class="small">${esc(p.label)} · ${p.amountRub} ₽</strong><div class="small muted">#${esc(p.id)}</div></div>
                    <span class="pill ${p.status === "approved" ? "pill-ok" : p.status === "rejected" ? "pill-err" : "pill-warn"}">
                      ${p.status === "approved" ? "Подтверждена" : p.status === "rejected" ? "Отклонена" : "На проверке"}
                    </span>
                  </div>`
                  )
                  .join("")
              : `<div class="small muted">Заявок пока нет.</div>`
          }
        </div>
      </div>
      <div class="grid-2">
        <section class="card"><h3>Облако</h3>
        <p>Друзья · ${(me.friends||[]).map(esc).join(", ") || "Пока нет"}</p>
        <p class="muted">Конфиги · ${me.configs?.length || 0}</p>
        ${(me.configs||[]).map(c=>`<p class="between">${esc(c.name)} <span class="pill">${c.shared?"Для друзей":"Личный"}</span></p>`).join("")}
        <a data-link href="/scripts" class="guide">Команды в игре ↗</a></section>
        <form class="card" id="privacy"><h3>Видимость для друзей</h3>
        ${[["showOnline","Статус в сети"],["showServer","Сервер"],["showMode","Режим игры"]].map(([key,title])=>`<label class="between">${title}<input type="checkbox" name="${key}" ${me.privacy?.[key]!==false?"checked":""}/></label>`).join("")}
        <button class="btn btn-primary btn-sm">Сохранить</button></form>
      </div>
    </div>
    ${u.banned ? `
      <div class="card" style="margin-top:16px;border-color:rgba(248,113,113,0.45);background:rgba(248,113,113,0.08)">
        <div class="between">
          <div>
            <strong>Аккаунт заблокирован${u.banReason ? `: ${esc(u.banReason)}` : ""}</strong>
            <div class="small muted" style="margin-top:4px">Вы можете подать апелляцию в поддержку, чтобы оспорить блокировку или сбросить HWID.</div>
          </div>
          <a href="/support" data-link class="btn btn-sm btn-primary">Подать апелляцию</a>
        </div>
      </div>` : ""}
    ${me.canModerateTickets ? (() => {
      const allStaff = me.staffTickets || [];
      const pTab = state.profileTicketTab === "idea" ? "idea" : "help";
      const helpCount = allStaff.filter((t) => t.category !== "idea" && t.status === "open").length;
      const ideaCount = allStaff.filter((t) => t.category === "idea" && t.status === "open").length;
      const visible = allStaff
        .filter((t) => (pTab === "idea" ? t.category === "idea" : t.category !== "idea"))
        .sort((a, b) => (a.status === b.status ? (a.category === "appeal" ? -1 : 1) : a.status === "open" ? -1 : 1));
      return `
      <section class="card" style="margin-top:16px">
        <div class="between" style="margin-bottom:12px;flex-wrap:wrap;gap:10px">
          <div>
            <h3 style="margin:0;font-size:16px">${pTab === "idea" ? "Идеи игроков" : "Чат с апелляциями и поддержкой"}</h3>
            <p class="small muted" style="margin:4px 0 0">${pTab === "idea" ? "Предложения по добавлению функций в клиент и на сайт." : "Обращения и апелляции пользователей прямо в вашем профиле."}</p>
          </div>
          <div class="tabs">
            <button class="tab-btn ${pTab === "help" ? "active" : ""}" data-profile-ticket-tab="help">Помощь (${helpCount})</button>
            <button class="tab-btn ${pTab === "idea" ? "active" : ""}" data-profile-ticket-tab="idea">Идеи (${ideaCount})</button>
          </div>
        </div>
        ${visible.length ? visible
          .map((t) => `
            <div class="card" style="margin-top:10px;background:rgba(255,255,255,0.02)">
              <div class="between" style="margin-bottom:8px;flex-wrap:wrap;gap:8px">
                <div class="row" style="gap:8px;flex-wrap:wrap">
                  <strong>#${esc(t.id)} · ${esc(t.subject)}</strong>
                  <span class="pill ${t.category === "appeal" ? "pill-warn" : t.category === "idea" ? "pill-ok" : ""}">${t.category === "appeal" ? "Апелляция" : t.category === "idea" ? "Идея" : "Поддержка"}</span>
                  <span class="small muted">UID ${t.uid} (${esc(t.username)})</span>
                </div>
                <div class="row" style="gap:8px">
                  <span class="pill ${t.status === "open" ? "pill-ok" : ""}">${t.status === "open" ? "Открыт" : "Закрыт"}</span>
                  <button class="btn btn-sm" data-toggle-ticket="${esc(t.id)}" data-reopen="${t.status === "open" ? "0" : "1"}">${t.status === "open" ? "Закрыть" : "Открыть"}</button>
                  <button class="btn btn-sm btn-danger" data-delete-ticket="${esc(t.id)}">Удалить</button>
                </div>
              </div>
              <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px">
                ${(t.messages || []).map((m) => `
                  <div style="padding:8px 10px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.06)">
                    <div class="between small muted">
                      <span>${esc(m.authorName || m.author || "Игрок")} ${m.authorRole === "owner" ? "· Владелец" : m.authorRole === "admin" ? "· Админ" : m.authorRole === "support" ? "· Саппорт" : ""}</span>
                      <span>${fmtDateTime(m.at || m.createdAt)}</span>
                    </div>
                    <div style="margin-top:4px;font-size:13px">${esc(m.text)}</div>
                  </div>
                `).join("")}
              </div>
              <form class="row ticket-reply-form" data-ticket-id="${esc(t.id)}">
                <input class="input" name="text" required placeholder="${t.category === "idea" ? "Ответить (например: Добавлено / В работе)..." : "Ответить на обращение..."}" />
                <button class="btn btn-sm btn-primary" type="submit">Ответить</button>
              </form>
            </div>
          `).join("") : `<p class="small muted">${pTab === "idea" ? "Идей от игроков пока нет." : "Обращений и апелляций пока нет."}</p>`}
      </section>`;
    })() : ""}
  `;
}

async function renderSupportPage() {
  if (!state.me?.authenticated && !state.me?.isAdmin) {
    return `<div class="page-view card" style="max-width:440px;margin:40px auto;text-align:center">
      <h2 class="title-chrome" style="margin:0 0 8px">Поддержка</h2>
      <p class="muted small" style="margin:0 0 16px">Войдите в аккаунт, чтобы написать в поддержку.</p>
      <a href="/login" data-link class="btn btn-primary">Войти</a>
    </div>`;
  }
  const data = await api("/api/tickets").catch(() => ({ tickets: [], canModerate: false }));
  const sTab = state.supportTab === "idea" ? "idea" : "help";
  const allTickets = data.tickets || [];
  const tickets = allTickets.filter((t) => (sTab === "idea" ? t.category === "idea" : t.category !== "idea"));

  return `
    <div class="page-view" style="display:flex;flex-direction:column;gap:16px">
      <div class="between" style="flex-wrap:wrap;gap:10px">
        <div>
          <h2 class="title-chrome" style="margin:0">${sTab === "idea" ? "Добавить идею" : "Помощь и поддержка"}</h2>
          <p class="small muted" style="margin:4px 0 0">${data.canModerate ? "Вы видите все обращения и идеи пользователей" : sTab === "idea" ? "Предложите функцию или улучшение — владелец увидит и ответит" : "Задайте вопрос поддержке или подайте апелляцию"}</p>
        </div>
        <div class="tabs">
          <button class="tab-btn ${sTab === "help" ? "active" : ""}" data-support-tab="help">Помощь</button>
          <button class="tab-btn ${sTab === "idea" ? "active" : ""}" data-support-tab="idea">Добавить идею</button>
        </div>
      </div>
      <div class="card">
        <h3 style="margin:0 0 12px;font-size:15px">${sTab === "idea" ? "Новая идея для Nexson" : "Новое обращение"}</h3>
        <form id="newTicketForm">
          ${sTab === "idea"
            ? `<input type="hidden" name="category" value="idea" />`
            : `<div class="field"><label>Тип обращения</label><select class="select" name="category"><option value="support">Вопрос в поддержку</option><option value="appeal">Апелляция (бан / HWID)</option></select></div>`}
          <div class="field"><label>${sTab === "idea" ? "Название идеи" : "Тема"}</label><input class="input" name="subject" required placeholder="${sTab === "idea" ? "Например: Добавить новый визуал или функцию в Aura" : "Например: Сброс HWID или помощь с запуском"}" /></div>
          <div class="field"><label>${sTab === "idea" ? "Подробности идеи" : "Описание"}</label><textarea class="textarea" name="text" required></textarea></div>
          <button class="btn btn-primary btn-sm" type="submit">${sTab === "idea" ? "Отправить идею" : "Отправить"}</button>
        </form>
      </div>
      ${tickets
        .map(
          (t) => `
        <div class="card">
          <div class="between" style="margin-bottom:10px;flex-wrap:wrap;gap:8px">
            <div class="row" style="gap:8px;flex-wrap:wrap"><strong>#${esc(t.id)} · ${esc(t.subject)}</strong> <span class="pill ${t.category === "appeal" ? "pill-warn" : t.category === "idea" ? "pill-ok" : ""}">${t.category === "appeal" ? "Апелляция" : t.category === "idea" ? "Идея" : "Поддержка"}</span> <span class="small muted">UID ${t.uid} (${esc(t.username)})</span></div>
            <div class="row" style="gap:8px">
              <span class="pill ${t.status === "open" ? "pill-ok" : ""}">${t.status === "open" ? "Открыт" : "Закрыт"}</span>
              <button class="btn btn-sm" data-toggle-ticket="${esc(t.id)}" data-reopen="${t.status === "open" ? "0" : "1"}">${t.status === "open" ? "Закрыть" : "Открыть"}</button>
              <button class="btn btn-sm btn-danger" data-delete-ticket="${esc(t.id)}">Удалить</button>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">
            ${(t.messages || [])
              .map(
                (m) => `
              <div class="card-inner">
                <div class="between small" style="margin-bottom:4px">
                  <strong>${esc(m.authorName)} ${m.authorRole === "owner" ? "· Владелец" : m.authorRole === "support" ? "· Поддержка" : ""}</strong>
                  <span class="muted">${fmtDateTime(m.at)}</span>
                </div>
                <div class="small" style="white-space:pre-wrap">${esc(m.text)}</div>
              </div>`
              )
              .join("")}
          </div>
          <form class="row ticket-reply-form" data-ticket-id="${esc(t.id)}">
            <input class="input" name="text" required placeholder="Написать ответ..." style="flex:1" />
            <button class="btn btn-sm" type="submit">Ответить</button>
          </form>
        </div>`
        )
        .join("")}
    </div>
  `;
}

// ───────────────────────── ADMIN PANEL (CLEAR & SEPARATED 300MB TAB) ─────────────────────────
async function renderAdminPage() {
  let overview = null;
  try {
    overview = await api("/api/admin/overview");
    if (!overview?.stats) throw new Error("Нет данных панели");
    state.adminData = overview;
  } catch {
    return `
      <div class="page-view" style="max-width:420px;margin:40px auto">
        <div class="card">
          <span class="pill" style="margin-bottom:10px">ДОСТУП ПО КЛЮЧУ</span>
          <h2 class="title-chrome" style="margin:0 0 6px">Вход в админ-панель</h2>
          <p class="small muted" style="margin:0 0 16px">Вход в панель управления защищён и доступен только по секретному админ-ключу.</p>
          <form id="adminLoginForm">
            <div class="field"><label>Админ-ключ</label><input class="input mono" type="password" name="key" required placeholder="NXN-ADMIN-..." autocomplete="off" /></div>
            <button class="btn btn-primary" style="width:100%" type="submit">Войти по ключу</button>
          </form>
        </div>
      </div>
    `;
  }

  const isOwner = Boolean(overview.isOwner);
  const st = overview.stats;
  const rels = overview.releases || {};
  let tab = state.adminTab;
  if (!isOwner && !["users", "purchases", "overview"].includes(tab)) {
    tab = "users";
    state.adminTab = "users";
  }
  const baseUrl = overview.publicUrl || window.location.origin;

  let bodyHtml = "";

  if (tab === "releases") {
    bodyHtml = `
      <div class="card" style="border-color:rgba(255,255,255,0.16)">
        <div class="between">
          <div>
            <strong>Куда что загружать?</strong>
            <div class="small muted" style="margin-top:4px">
              • Сюда загружай обычные патчи кода (<span class="mono">nexon-patch-update.zip</span> ~9 МБ) и сам лаунчер (<span class="mono">NexonLauncher.exe</span> ~14 МБ).<br/>
              • Для тяжёлых файлов на ~300 МБ (<span class="mono">nexon-client-release.zip</span> / <span class="mono">nexon-resources-1.21.11.jar</span>) открой отдельную вкладку <strong>«Тяжёлый архив (300 МБ)»</strong>!
            </div>
          </div>
          <button class="btn btn-ok btn-sm" data-admin-tab="heavy">Открыть вкладку 300 МБ →</button>
        </div>
      </div>

      <div class="grid-4">
        ${[
          ["client_stable", "Патч (Обычный)"],
          ["client_beta", "Патч (Бета)"],
          ["launcher_stable", "Лаунчер (Обычный)"],
          ["launcher_beta", "Лаунчер (Бета)"],
        ]
          .map(([key, title]) => {
            const rel = rels[key];
            return `
            <div class="card">
              <div class="between">
                <div class="small muted">${title}</div>
                ${rel ? `<button class="btn btn-sm btn-danger" style="padding:3px 9px;font-size:11px" data-del-release="${key}">Снять</button>` : ""}
              </div>
              <div style="margin:6px 0;font-size:18px;font-weight:700" class="mono">${rel ? "v" + esc(rel.version) : "Не залит"}</div>
              <div class="small muted">${rel ? `${fmtMb(rel.size)} · ${fmtDate(rel.publishedAt)}` : "Загрузите ниже"}</div>
            </div>`;
          })
          .join("")}
      </div>

      <div class="grid-2 stagger">
        <div class="card">
          <h3 style="margin:0 0 6px;font-size:16px">1. Выложить патч клиента (.zip до 120 МБ)</h3>
          <p class="small muted" style="margin:0 0 14px">Файл <span class="mono">nexon-patch-update.zip</span> (~6–9 МБ). Можно выбрать сразу оба канала — файл сохранится в Neon один раз и обновит оба.</p>
          <form id="patchUploadForm">
            <div class="field">
              <label>Каналы публикации (можно выбрать оба сразу)</label>
              <div class="channel-picks">
                <label class="channel-chip"><input type="checkbox" name="slots" value="client_stable" checked /><span>Обычный (Stable)</span></label>
                <label class="channel-chip is-beta"><input type="checkbox" name="slots" value="client_beta" checked /><span>Бета (Beta)</span></label>
              </div>
            </div>
            <div class="field"><label>Версия (напр. 3.8.1)</label><input class="input" name="version" required placeholder="3.8.1" /></div>
            <div class="field"><label>Что нового (каждое изменение с новой строки)</label><textarea class="textarea" name="changelog" placeholder="Обновили Neura и ClickGUI"></textarea></div>
            <div class="dropzone" style="margin-bottom:12px">
              <div class="small" style="margin-bottom:6px">Выберите <span class="mono">.zip</span> патч клиента:</div>
              <input type="file" name="file" accept=".zip" required />
            </div>
            <div class="progress-track hidden" id="patchBarWrap"><div class="progress-fill" id="patchBar"></div></div>
            <div class="small muted" id="patchStatus" style="margin-bottom:10px"></div>
            <button class="btn btn-primary" style="width:100%" type="submit">Опубликовать патч клиента</button>
          </form>
        </div>

        <div class="card">
          <h3 style="margin:0 0 6px;font-size:16px">2. Выложить лаунчер (.exe)</h3>
          <p class="small muted" style="margin:0 0 14px">Файл <span class="mono">NexonLauncher.exe</span> (~14 МБ). Можно отметить сразу Stable и Beta, чтобы не загружать дважды.</p>
          <form id="launcherUploadForm">
            <div class="field">
              <label>Каналы публикации (можно выбрать оба сразу)</label>
              <div class="channel-picks">
                <label class="channel-chip"><input type="checkbox" name="slots" value="launcher_stable" checked /><span>Обычный (Stable)</span></label>
                <label class="channel-chip is-beta"><input type="checkbox" name="slots" value="launcher_beta" checked /><span>Бета (Beta)</span></label>
              </div>
            </div>
            <div class="field"><label>Версия (напр. 2.0.4)</label><input class="input" name="version" required placeholder="2.0.4" /></div>
            <div class="field"><label>Что нового в лаунчере</label><textarea class="textarea" name="changelog" placeholder="Вход по логину/паролю, ключу и через сайт"></textarea></div>
            <div class="dropzone" style="margin-bottom:12px">
              <div class="small" style="margin-bottom:6px">Выберите <span class="mono">.exe</span> файл лаунчера:</div>
              <input type="file" name="file" accept=".exe" required />
            </div>
            <div class="progress-track hidden" id="launcherBarWrap"><div class="progress-fill" id="launcherBar"></div></div>
            <div class="small muted" id="launcherStatus" style="margin-bottom:10px"></div>
            <button class="btn btn-primary" style="width:100%" type="submit">Опубликовать лаунчер (.exe)</button>
          </form>
        </div>
      </div>
    `;
  } else if (tab === "heavy") {
    const heavy = rels.heavy_resources;
    bodyHtml = `
      <div class="card card-featured">
        <div class="between">
          <div>
            <span class="pill pill-ok" style="margin-bottom:8px">ОТДЕЛЬНЫЙ РАЗДЕЛ ДЛЯ 300 МБ+</span>
            <h3 style="margin:0 0 6px;font-size:20px">Тяжёлый архив ресурсов (300 МБ+)</h3>
            <p class="small muted" style="margin:0">
              Публичный файл <span class="mono">nexon-resources-1.21.11.jar</span> (~292 МБ) — модели, ассеты, библиотеки.<br/>
              Лаунчер скачивает этот файл <strong>один раз</strong>, а мелкие обновления берёт из вкладки «Патчи».
            </p>
          </div>
          <div class="card-inner" style="min-width:220px">
            <div class="small muted">Сейчас загружено:</div>
            <strong class="mono" style="font-size:15px">${heavy ? "v" + esc(heavy.version) + " · " + fmtMb(heavy.size) : "Пока не загружено"}</strong>
            <div class="small muted" style="margin-top:4px">${heavy ? esc(heavy.originalName || "ссылка") : "Загрузите ниже"}</div>
            ${heavy?.sha256 ? `<div class="small mono muted" style="margin-top:4px">SHA: ${esc(heavy.sha256.slice(0, 14))}…</div>` : ""}
            ${heavy ? `<button class="btn btn-sm btn-danger" style="margin-top:8px" data-del-release="heavy_resources">Снять архив</button>` : ""}
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <h3>Как опубликовать ресурсы</h3>
          <p class="muted">Загрузите только nexon-resources-1.21.11.jar в GitHub LFS или Releases. Полный ZIP содержит закрытый код клиента.</p>
          <p class="muted">При изменении JAR задайте новую версию. Лаунчер хранит ресурсы отдельно от патчей Stable и Beta.</p>
        </div>
        <div class="card">
          <h3>Прямая ссылка на JAR</h3>
          <form id="heavyUrlForm">
            <input type="hidden" name="slot" value="heavy_resources" />
            <div class="field"><label>Версия ресурсов</label><input class="input" name="version" required placeholder="1.21.11-r1" /></div>
            <div class="field"><label>Прямая ссылка на файл (https://...)</label><input class="input" name="externalUrl" required placeholder="https://github.com/.../releases/download/.../nexon-resources-1.21.11.jar" /></div>
            <div class="field"><label>SHA-256</label><input class="input mono" name="sha256" required pattern="[a-fA-F0-9]{64}" placeholder="Хэш файла" /></div>
            <div class="field"><label>Заметка</label><input class="input" name="changelog" placeholder="GitHub Releases CDN" /></div>
            <button class="btn" style="width:100%" type="submit">Привязать прямую ссылку</button>
          </form>
        </div>
      </div>
    `;
  } else if (tab === "users") {
    const allUsers = Array.isArray(overview.users) ? overview.users : [];
    bodyHtml = `
      <div class="card">
        <div class="between" style="margin-bottom:14px;gap:10px;flex-wrap:wrap">
          <div class="row" style="gap:10px">
            <h3 style="margin:0;font-size:16px">Пользователи и подписки</h3>
            <span class="pill" id="adminUsersCount">Всего: ${allUsers.length}</span>
          </div>
          <div class="row" style="gap:8px">
            <input class="input" id="adminUserSearch" placeholder="Поиск по нику, email, UID, ключу..." style="max-width:260px" autocomplete="off" />
            <button class="btn btn-sm" id="adminRefreshUsersBtn" type="button">Обновить</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>UID / Аккаунт</th><th>Подписка</th><th>Beta</th><th>HWID / Ключ</th><th>Роль</th><th>Действия</th></tr></thead>
            <tbody id="adminUsersBody">
              ${allUsers
                .map(
                  (u) => `
                <tr data-user-search="${esc((u.uid + " " + u.username + " " + u.email + " " + (u.launcherKey || "")).toLowerCase())}">
                  <td><strong>#${u.uid} ${esc(u.username)}</strong><div class="small muted">${esc(u.email)}</div></td>
                  <td><span class="pill ${u.access.active ? "pill-ok" : ""}">${esc(u.access.planLabel)}</span><div class="small muted">${esc(fmtRemaining(u.access))}</div></td>
                  <td>${u.access.beta ? '<span class="pill pill-ok">Да</span>' : '<span class="small muted">Нет</span>'}</td>
                  <td class="mono small">
                    <div>${u.hwidBound ? esc(u.hwidMasked) : "—"}</div>
                    ${u.launcherKey ? `<div class="muted" style="font-size:11px;margin-top:2px;cursor:pointer" data-copy-launcher-key="${esc(u.launcherKey)}" title="Нажмите, чтобы скопировать ключ">${esc(u.launcherKey)}</div>` : ""}
                  </td>
                  <td class="small">${esc(u.role)}</td>
                  <td>
                    <div class="row" style="gap:6px;flex-wrap:wrap">
                      ${
                        u.uid !== 1 && u.role !== "owner" && (isOwner || u.role !== "admin")
                          ? `<button class="btn btn-sm" data-grant-sub="${esc(u.id)}" data-uname="${esc(u.username)}">Подписка</button>
                             ${u.hwidBound ? `<button class="btn btn-sm" data-reset-hwid="${esc(u.id)}">Сброс HWID</button>` : ""}
                             <button class="btn btn-sm btn-danger" data-toggle-ban="${esc(u.id)}" data-cur-ban="${u.banned ? "1" : "0"}">${u.banned ? "Разбан" : "Бан"}</button>`
                          : ""
                      }
                      ${
                        isOwner && u.uid !== 1 && u.role !== "owner"
                          ? `<button class="btn btn-sm" data-reset-pw="${esc(u.id)}" data-uname="${esc(u.username)}">Пароль</button>
                             <button class="btn btn-sm" data-set-role="${esc(u.id)}" data-target-role="${u.role === "admin" ? "user" : "admin"}">${u.role === "admin" ? "Снять админ" : "Админ"}</button>
                             <button class="btn btn-sm" data-set-role="${esc(u.id)}" data-target-role="${u.role === "support" ? "user" : "support"}">${u.role === "support" ? "Снять саппорт" : "Саппорт"}</button>
                             <button class="btn btn-sm btn-danger" data-del-user="${esc(u.id)}" data-uname="${esc(u.username)}">Удалить</button>`
                          : ""
                      }
                    </div>
                  </td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } else if (tab === "keys") {
    bodyHtml = `
      <div class="card">
        <h3 style="margin:0 0 12px;font-size:15px">Создать ключи пополнения аккаунта</h3>
        <form id="genKeysForm" class="row">
          <select class="select" name="plan" style="width:135px"><option value="user">User</option><option value="private" selected>Private</option><option value="admin">Admin Beta</option></select>
          <select class="select" name="term" style="width:135px"><option value="7">7 дней</option><option value="30" selected>30 дней</option><option value="90">90 дней</option><option value="lifetime">Навсегда</option></select>
          <input class="input" type="number" name="count" value="1" min="1" max="50" style="width:78px" />
          <label class="row small"><input type="checkbox" name="beta" /> + Beta</label>
          <input class="input" name="note" placeholder="Заметка" style="flex:1;min-width:130px" />
          <button class="btn btn-primary btn-sm" type="submit">Создать</button>
        </form>
      </div>
      <div class="card table-wrap">
        <table>
          <thead><tr><th>Ключ</th><th>Тариф</th><th>Статус</th><th>Заметка</th><th></th></tr></thead>
          <tbody>
            ${overview.keys
              .map(
                (k) => `
              <tr>
                <td class="mono">${esc(k.code)}</td>
                <td>${esc(k.plan)} · ${k.lifetime ? "Навсегда" : k.days + " дн."}${k.beta ? " + Beta" : ""}</td>
                <td>${k.usedByUid ? `<span class="pill">UID ${k.usedByUid}</span>` : `<span class="pill pill-ok">Свободен</span>`}</td>
                <td class="small muted">${esc(k.note || "—")}</td>
                <td><button class="btn btn-sm btn-danger" data-del-key="${esc(k.code)}">Удалить</button></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  } else if (tab === "purchases") {
    bodyHtml = `
      <div class="card">
        <form id="betaPriceForm" class="row" style="margin-bottom:14px">
          <strong class="small">Цена Beta (₽, 0 = выкл):</strong>
          <input class="input" type="number" name="betaPriceRub" value="${overview.settings.betaPriceRub || 0}" style="width:120px" />
          <button class="btn btn-primary btn-sm" type="submit">Сохранить</button>
        </form>
        <form id="plansPriceForm" class="row">
          <strong class="small">Тарифы (₽):</strong>
          ${(overview.settings.plans || []).map((p) => `<label class="row small">${esc(p.title)} <input class="input" type="number" name="plan_${esc(p.id)}" value="${p.priceRub}" style="width:90px" /></label>`).join("")}
          <button class="btn btn-sm" type="submit">Обновить цены</button>
        </form>
      </div>
      <div class="card table-wrap">
        <table>
          <thead><tr><th>#</th><th>Игрок</th><th>Заявка</th><th>Контакт</th><th>Статус</th><th></th></tr></thead>
          <tbody>
            ${overview.purchases
              .map(
                (p) => `
              <tr>
                <td class="mono">${esc(p.id)}</td>
                <td>UID ${p.uid} (${esc(p.username)})</td>
                <td><strong>${esc(p.label)}</strong> · ${p.amountRub} ₽</td>
                <td class="small muted">${esc(p.contact || "—")}</td>
                <td><span class="pill ${p.status === "approved" ? "pill-ok" : p.status === "rejected" ? "pill-err" : "pill-warn"}">${esc(p.status)}</span></td>
                <td>${
                  p.status === "pending"
                    ? `<div class="row" style="gap:6px">
                         <button class="btn btn-primary btn-sm" data-resolve-purchase="${esc(p.id)}" data-approve="1">Подтвердить</button>
                         <button class="btn btn-sm btn-danger" data-resolve-purchase="${esc(p.id)}" data-approve="0">Отклонить</button>
                       </div>`
                    : "—"
                }</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  } else if (tab === "overview") {
    bodyHtml = `
      <div class="grid-4">
        <div class="card"><div class="small muted">Пользователей</div><strong style="font-size:26px">${st.totalUsers}</strong></div>
        <div class="card"><div class="small muted">Активных подписок</div><strong style="font-size:26px;color:var(--ok)">${st.activeSubscriptions}</strong></div>
        <div class="card"><div class="small muted">Привязано HWID</div><strong style="font-size:26px">${st.boundHwids}</strong></div>
        <div class="card"><div class="small muted">Заявок</div><strong style="font-size:26px;color:var(--warn)">${st.pendingPurchases}</strong></div>
      </div>
      <div class="card between">
        <div><strong>Бэкап базы данных</strong><div class="small muted">Скачать полную копию базы в JSON или восстановить из файла</div></div>
        <div class="row">
          <a href="/api/admin/backup" class="btn btn-primary btn-sm">Скачать JSON</a>
          <label class="btn btn-sm" style="cursor:pointer">Восстановить JSON <input type="file" id="restoreBackupInput" accept=".json" class="hidden" /></label>
        </div>
      </div>
      <div class="card">
        <h3 style="margin:0 0 10px;font-size:15px">Адреса API для Python-лаунчера</h3>
        <div class="card-inner mono small" style="line-height:1.8">
          API_BASE_URL = "${esc(baseUrl)}"<br/>
          POST /api/launcher/login · POST /api/launcher/device/start · POST /api/launcher/device/poll<br/>
          POST /api/auth/verify · GET /api/manifest · GET /download/latest.zip · GET /download/resources.zip · GET /download/launcher.exe
        </div>
      </div>
      <div class="card table-wrap">
        <h3 style="margin:0 0 10px;font-size:15px">Последние события</h3>
        <table>
          <thead><tr><th>Время</th><th>Тип</th><th>Событие</th></tr></thead>
          <tbody>
            ${overview.events.slice(0, 25).map((e) => `<tr><td class="small muted mono">${fmtDateTime(e.at)}</td><td><span class="pill">${esc(e.type)}</span></td><td class="small">${esc(e.message)}</td></tr>`).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  return `
    <div class="page-view" style="display:flex;flex-direction:column;gap:16px">
      <div class="between">
        <div>
          <h2 class="title-chrome" style="margin:0">Админ-панель</h2>
          <p class="small muted" style="margin:4px 0 0">Выкладка обновлений, 300 МБ архив, пользователи и ключи</p>
        </div>
        <div class="tabs">
          ${[
            ...(isOwner ? [["releases", "Патчи и лаунчер"], ["heavy", "Тяжёлый архив (300 МБ)"]] : []),
            ["users", "Пользователи"],
            ...(isOwner ? [["keys", "Ключи"]] : []),
            ["purchases", `Заявки${st.pendingPurchases ? ` (${st.pendingPurchases})` : ""}`],
            ["overview", "Статистика и API"],
          ]
            .map(([k, l]) => `<button class="tab-btn ${tab === k ? "active" : ""}" data-admin-tab="${k}">${l}</button>`)
            .join("")}
        </div>
      </div>
      ${bodyHtml}
    </div>
  `;
}

// ───────────────────────── MODALS ─────────────────────────
function openModal(html) {
  modalBackdrop.innerHTML = `<div class="modal-card">${html}</div>`;
  modalBackdrop.classList.remove("hidden");
}
function closeModal() {
  modalBackdrop.classList.add("hidden");
  modalBackdrop.innerHTML = "";
}

function openPurchaseModal(planId, betaOnly = false) {
  if (!state.me?.authenticated) {
    toast("Сначала войдите в аккаунт", "err");
    navigate("/login");
    return;
  }
  const s = state.summary?.settings || { betaPriceRub: 0, plans: [] };
  const plan = s.plans.find((p) => p.id === planId);
  const betaPrice = s.betaPriceRub || 0;
  openModal(`
    <h3 style="margin:0 0 8px">${betaOnly ? "Заявка на Beta" : "Заявка: " + esc(plan?.title || "")}</h3>
    <p class="small muted" style="margin:0 0 14px">После подтверждения владельцем подписка начислится прямо на ваш аккаунт.</p>
    <form id="purchaseSubmitForm">
      <input type="hidden" name="planId" value="${esc(planId || "")}" />
      <input type="hidden" name="betaOnly" value="${betaOnly ? "1" : ""}" />
      ${!betaOnly && betaPrice > 0 ? `<label class="row small" style="margin-bottom:14px"><input type="checkbox" name="includeBeta" /> Добавить Beta (+${betaPrice} ₽)</label>` : ""}
      <div class="field"><label>Ваш Telegram / Discord</label><input class="input" name="contact" required placeholder="@username" /></div>
      <div class="row" style="justify-content:flex-end">
        <button type="button" class="btn btn-sm" id="closeModalBtn">Отмена</button>
        <button type="submit" class="btn btn-primary btn-sm">Отправить</button>
      </div>
    </form>
  `);
}

function openGrantSubModal(userId, username) {
  openModal(`
    <h3 style="margin:0 0 12px">Подписка для ${esc(username)}</h3>
    <form id="grantSubForm" data-user-id="${esc(userId)}">
      <div class="field"><label>Тариф</label><select class="select" name="plan"><option value="user">User</option><option value="private" selected>Private</option><option value="admin">Admin Beta</option></select></div>
      <div class="field"><label>Дней (или 0)</label><input class="input" type="number" name="days" value="30" min="0" /></div>
      <div class="field"><label>Часов (опционально)</label><input class="input" type="number" name="hours" value="0" min="0" /></div>
      <label class="row small" style="margin-bottom:10px"><input type="checkbox" name="lifetime" /> Навсегда (Lifetime)</label>
      <label class="row small" style="margin-bottom:14px"><input type="checkbox" name="beta" /> Включить Beta</label>
      <div class="between">
        <button type="button" class="btn btn-sm btn-danger" id="revokeSubBtn" data-user-id="${esc(userId)}">Отозвать</button>
        <div class="row">
          <button type="button" class="btn btn-sm" id="closeModalBtn">Отмена</button>
          <button type="submit" class="btn btn-primary btn-sm">Сохранить</button>
        </div>
      </div>
    </form>
  `);
}

function openAvatarModal() {
  openModal(`
    <h3 style="margin:0 0 10px">Аватар профиля</h3>
    <input class="input" type="file" id="avatarFileInput" accept="image/png,image/jpeg,image/webp" style="margin-bottom:12px" />
    <div style="display:flex;justify-content:center;margin-bottom:14px">
      <canvas id="avatarCanvas" width="160" height="160" style="border-radius:50%;border:2px solid rgba(255,255,255,0.22);background:#050507"></canvas>
    </div>
    <div class="row" style="justify-content:flex-end">
      <button type="button" class="btn btn-sm" id="closeModalBtn">Отмена</button>
      <button type="button" class="btn btn-primary btn-sm" id="saveAvatarBtn" disabled>Сохранить</button>
    </div>
  `);
  const input = document.getElementById("avatarFileInput");
  const canvas = document.getElementById("avatarCanvas");
  const saveBtn = document.getElementById("saveAvatarBtn");
  const ctx = canvas.getContext("2d");
  let readyDataUrl = "";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.width, img.height);
      ctx.clearRect(0, 0, 160, 160);
      ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 160, 160);
      readyDataUrl = canvas.toDataURL("image/webp", 0.85);
      saveBtn.disabled = false;
    };
    img.src = URL.createObjectURL(file);
  });
  saveBtn.addEventListener("click", async () => {
    try {
      await api("/api/profile/avatar", { method: "POST", body: JSON.stringify({ dataUrl: readyDataUrl }) });
      toast("Фото обновлено");
      closeModal();
      await refreshCore();
      render();
    } catch (e) {
      toast(e.message, "err");
    }
  });
}

// Helper for XHR file upload with real progress & speed MB/s
function bindXhrUpload(formId, endpointBuilder, barWrapId, barId, statusId) {
  const form = document.getElementById(formId);
  if (!form) return;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const file = form.file.files?.[0];
    if (!file) return;
    const endpoint = endpointBuilder(form, file);
    if (!endpoint) return;
    const barWrap = document.getElementById(barWrapId);
    const bar = document.getElementById(barId);
    const st = document.getElementById(statusId);
    const submitBtn = form.querySelector('button[type="submit"]');
    barWrap.classList.remove("hidden");
    submitBtn.disabled = true;
    const startedAt = Date.now();

    const xhr = new XMLHttpRequest();
    xhr.open("POST", endpoint);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        const pct = Math.round((ev.loaded / ev.total) * 100);
        const sec = Math.max(0.2, (Date.now() - startedAt) / 1000);
        const mbps = (ev.loaded / 1048576 / sec).toFixed(1);
        bar.style.width = `${pct}%`;
        st.textContent = pct < 100
          ? `Загрузка: ${pct}% (${fmtMb(ev.loaded)} / ${fmtMb(ev.total)}) · ${mbps} МБ/с`
          : "Проверка SHA-256 и сохранение на сервере...";
      }
    };
    xhr.onload = async () => {
      submitBtn.disabled = false;
      const data = JSON.parse(xhr.responseText || "{}");
      if (xhr.status >= 200 && xhr.status < 300) {
        st.textContent = "Готово! Файл опубликован и доступен лаунчерам.";
        toast("Успешно опубликовано!");
        await refreshCore();
        render();
      } else {
        st.textContent = data.message || "Ошибка загрузки";
        toast(data.message || "Ошибка загрузки", "err");
      }
    };
    xhr.onerror = () => {
      submitBtn.disabled = false;
      st.textContent = "Сетевая ошибка при загрузке";
      toast("Сетевая ошибка", "err");
    };
    xhr.send(file);
  });
}

// ───────────────────────── RENDER & EVENTS ─────────────────────────
function scriptsPage() {
  return `<div class="page-view manual"><a class="guide" data-link href="/">← На главную</a>
    <h1>Скрипты и команды</h1>
    <article class="card"><h2>JavaScript</h2><p>В папке данных Nexson открой <code>scripts</code>. Для проекта создай отдельную папку с точкой входа <code>main.js</code>. Подключай только проверенные скрипты.</p></article>
    <article class="card"><h2>Облако</h2><p>Войди через лаунчер и введи команду в чате Minecraft.</p>
    ${[["friends","Список друзей"],["requests","Входящие заявки"],["party","Участники группы"],["config","Мои и доступные конфиги"]].map(([cmd,label])=>`<p class="between"><code>/nexsoncloud ${cmd}</code>${label}</p>`).join("")}</article></div>`;
}

let revealObserver = null;
let sectionObserver;
function initScrollReveals() {
  sectionObserver?.disconnect();
  if (root.querySelector(".landing") && "IntersectionObserver" in window) {
    sectionObserver=new IntersectionObserver(entries=>{
      const section=entries.find(entry=>entry.isIntersecting)?.target;
      if(section && section.isConnected) markRoute(section.id==="pricing"?"#pricing":section.classList.contains("intro")?"/":"#inside");
    },{rootMargin:"-25% 0px -65% 0px"});
    root.querySelectorAll(".intro,#inside,#start,#pricing").forEach(section=>sectionObserver.observe(section));
  }
  if (revealObserver) revealObserver.disconnect();
  const els = document.querySelectorAll(".reveal");
  if (!els.length) return;
  if (reducedMotion.matches || !("IntersectionObserver" in window)) {
    els.forEach((el) => el.classList.add("is-visible"));
    return;
  }
  revealObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          revealObserver.unobserve(entry.target);
        }
      }
    },
    { threshold: 0, rootMargin: "0px 0px 32px 0px" }
  );
  els.forEach((el) => revealObserver.observe(el));
}

async function render(opts = {}) {
  const id = ++renderId;
  renderHeader();
  const r = state.route;
  let html = "";
  if (r === "/" || r === "") html = renderHome();
  else if (r === "/community") html = state.me?.authenticated ? communityPage() : renderLoginPage();
  else if (r === "/scripts") html = scriptsPage();
  else if (r.startsWith("/changelog")) html = renderChangelogPage();
  else if (r.startsWith("/login")) html = renderLoginPage();
  else if (r.startsWith("/register")) html = renderRegisterPage();
  else if (r.startsWith("/auth/launcher")) html = renderLauncherAuthPage();
  else if (r.startsWith("/profile")) html = renderProfilePage();
  else if (r.startsWith("/support")) html = await renderSupportPage();
  else if (r.startsWith("/admin")) html = await renderAdminPage();
  else html = renderHome();

  if (id !== renderId) return;
  root.innerHTML=html;
  root.dataset.route=r;
  if(opts.animateRoute && !reducedMotion.matches) root.firstElementChild?.classList.add("arriving");
  bindDynamicEvents();
  if (root.querySelector("#hub")) bindCommunity(root.querySelector("#hub"), api, esc, toast, state.me.user.uid);
  initScrollReveals();
  bindShowcase(root);
}

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function bindDynamicEvents() {
  document.getElementById("privacy")?.addEventListener("submit", async e=>{
    e.preventDefault();
    const form = new FormData(e.target);
    try {
      const result = await api("/api/cloud/privacy",{method:"POST",body:JSON.stringify(Object.fromEntries(["showOnline","showServer","showMode"].map(k=>[k,form.has(k)])))});
      state.me.privacy=result.cloudPrivacy;
      toast("Настройки сохранены");
    } catch(err){toast(err.message,"err");}
  });
  document.getElementById("buyBetaOnlyBtn")?.addEventListener("click", () => openPurchaseModal(null, true));
  document.getElementById("openAvatarModalBtn")?.addEventListener("click", openAvatarModal);

  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    await api("/api/web/logout", { method: "POST" });
    await refreshCore();
    toast("Вы вышли из аккаунта");
    navigate("/");
  });

  document.getElementById("loginForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/web/login", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
      await refreshCore();
      toast("Вход выполнен!");
      const device = new URLSearchParams(location.search).get("device");
      navigate(device ? "/auth/launcher?code="+encodeURIComponent(device) : "/profile");
    } catch (err) { toast(err.message, "err"); }
  });

  document.getElementById("registerForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/web/register", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
      await refreshCore();
      toast("Аккаунт создан! Выдано 2 часа бесплатно.");
      const device = new URLSearchParams(location.search).get("device");
      navigate(device ? "/auth/launcher?code="+encodeURIComponent(device) : "/profile");
    } catch (err) { toast(err.message, "err"); }
  });

  document.getElementById("approveLauncherBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    try {
      btn.disabled = true;
      const res = await api("/api/launcher/device/approve", { method: "POST", body: JSON.stringify({ code: btn.dataset.code }) });
      toast(res.message || "Подтверждено!");
      btn.textContent = "✓ Готово — вернитесь в лаунчер";
    } catch (err) {
      btn.disabled = false;
      toast(err.message, "err");
    }
  });

  document.getElementById("redeemKeyForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api("/api/profile/redeem", { method: "POST", body: JSON.stringify({ key: new FormData(e.target).get("key") }) });
      toast(res.message);
      await refreshCore();
      render();
    } catch (err) { toast(err.message, "err"); }
  });

  document.getElementById("newTicketForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/tickets", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
      toast("Обращение отправлено");
      render();
    } catch (err) { toast(err.message, "err"); }
  });

  document.querySelectorAll(".ticket-reply-form").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api(`/api/tickets/${form.dataset.ticketId}/reply`, { method: "POST", body: JSON.stringify({ text: new FormData(form).get("text") }) });
        await refreshCore();
        toast("Ответ отправлен");
        render();
      } catch (err) { toast(err.message, "err"); }
    });
  });

  document.getElementById("adminLoginForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/admin/login", { method: "POST", body: JSON.stringify({ key: new FormData(e.target).get("key") }) });
      await refreshCore();
      toast("Доступ к админке открыт");
      render();
    } catch (err) { toast(err.message, "err"); }
  });

  document.getElementById("adminUserSearch")?.addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    const rows = document.querySelectorAll("#adminUsersBody tr");
    let visible = 0;
    rows.forEach((tr) => {
      const hide = Boolean(q && !tr.dataset.userSearch.includes(q));
      tr.classList.toggle("hidden", hide);
      if (!hide) visible++;
    });
    const badge = document.getElementById("adminUsersCount");
    if (badge) badge.textContent = q ? `Найдено: ${visible} из ${rows.length}` : `Всего: ${rows.length}`;
  });

  document.getElementById("genKeysForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    const term = f.term.value;
    try {
      await api("/api/admin/keys/generate", {
        method: "POST",
        body: JSON.stringify({ plan: f.plan.value, lifetime: term === "lifetime", days: term === "lifetime" ? null : Number(term), count: Number(f.count.value || 1), beta: f.beta.checked, note: f.note.value }),
      });
      toast("Ключи созданы");
      render();
    } catch (err) { toast(err.message, "err"); }
  });

  document.getElementById("plansPriceForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const plans = (state.adminData?.settings?.plans || []).map((p) => ({
      id: p.id,
      priceRub: Number(fd.get("plan_" + p.id)),
    }));
    try {
      await api("/api/admin/plans", { method: "POST", body: JSON.stringify({ plans }) });
      await refreshCore();
      toast("Цены тарифов обновлены");
      render();
    } catch (err) { toast(err.message, "err"); }
  });

  document.getElementById("restoreBackupInput")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const snapshot = JSON.parse(await file.text());
      await api("/api/admin/restore", { method: "POST", body: JSON.stringify({ confirm: true, snapshot }) });
      toast("База восстановлена из бэкапа!");
      await refreshCore();
      render();
    } catch (err) { toast(err.message, "err"); }
  });

  document.getElementById("betaPriceForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/admin/settings", { method: "POST", body: JSON.stringify({ betaPriceRub: Number(new FormData(e.target).get("betaPriceRub")) }) });
      await refreshCore();
      toast("Цена Beta сохранена");
      render();
    } catch (err) { toast(err.message, "err"); }
  });

  // Upload handlers for Patch & Launcher (supports selecting Stable, Beta, or BOTH simultaneously!)
  const buildMultiSlotUrl = (f) => {
    const checked = Array.from(f.querySelectorAll('input[name="slots"]:checked')).map((el) => el.value);
    if (!checked.length) {
      toast("Выберите хотя бы один канал (Stable или Beta)", "err");
      return null;
    }
    return `/api/admin/releases/upload?${new URLSearchParams({
      slots: checked.join(","),
      version: f.version.value,
      changelog: f.changelog.value,
    })}`;
  };
  bindXhrUpload("patchUploadForm", buildMultiSlotUrl, "patchBarWrap", "patchBar", "patchStatus");
  bindXhrUpload("launcherUploadForm", buildMultiSlotUrl, "launcherBarWrap", "launcherBar", "launcherStatus");
  document.getElementById("heavyUrlForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/admin/releases/url", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
      await refreshCore();
      toast("Ссылка на ресурсы сохранена!");
      render();
    } catch (err) { toast(err.message, "err"); }
  });
}

document.addEventListener("click", async (e) => {
  const link = e.target.closest("a[data-link]");
  if (link) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault(); navigate(link.getAttribute("href")); return;
  }

  const goAdmin = e.target.closest("[data-go-admin]");
  if (goAdmin) { navigate("/admin", { adminTab: goAdmin.dataset.goAdmin }); return; }

  const adminTab = e.target.closest("[data-admin-tab]");
  if (adminTab) {
    state.adminTab = adminTab.dataset.adminTab;
    render();
    return;
  }

  if (e.target.closest("#adminRefreshUsersBtn")) {
    render().then(() => toast("Список обновлён", "ok"));
    return;
  }

  const buyBtn = e.target.closest("[data-buy-plan]");
  if (buyBtn) { openPurchaseModal(buyBtn.dataset.buyPlan, false); return; }

  if (e.target.id === "closeModalBtn" || e.target === modalBackdrop) { closeModal(); return; }

  const grantBtn = e.target.closest("[data-grant-sub]");
  if (grantBtn) { openGrantSubModal(grantBtn.dataset.grantSub, grantBtn.dataset.uname); return; }

  const resetHwidBtn = e.target.closest("[data-reset-hwid]");
  if (resetHwidBtn) {
    await api(`/api/admin/users/${resetHwidBtn.dataset.resetHwid}/reset-hwid`, { method: "POST" });
    toast("HWID сброшен"); render(); return;
  }

  const roleBtn = e.target.closest("[data-set-role]");
  if (roleBtn) {
    await api(`/api/admin/users/${roleBtn.dataset.setRole}/role`, { method: "POST", body: JSON.stringify({ role: roleBtn.dataset.targetRole }) });
    await refreshCore();
    toast("Роль обновлена"); render(); return;
  }
  const supBtn = e.target.closest("[data-toggle-support]");
  if (supBtn) {
    await api(`/api/admin/users/${supBtn.dataset.toggleSupport}/role`, { method: "POST", body: JSON.stringify({ role: supBtn.dataset.curRole === "support" ? "user" : "support" }) });
    await refreshCore();
    toast("Роль обновлена"); render(); return;
  }

  const banBtn = e.target.closest("[data-toggle-ban]");
  if (banBtn) {
    const next = banBtn.dataset.curBan !== "1";
    await api(`/api/admin/users/${banBtn.dataset.toggleBan}/ban`, { method: "POST", body: JSON.stringify({ banned: next }) });
    toast(next ? "Заблокирован" : "Разблокирован"); render(); return;
  }

  const copyLKeyBtn = e.target.closest("[data-copy-launcher-key]");
  if (copyLKeyBtn) {
    navigator.clipboard?.writeText(copyLKeyBtn.dataset.copyLauncherKey || "").then(() => toast("Ключ скопирован", "ok"));
    return;
  }

  const delKeyBtn = e.target.closest("[data-del-key]");
  if (delKeyBtn) {
    await api(`/api/admin/keys/${encodeURIComponent(delKeyBtn.dataset.delKey)}`, { method: "DELETE" });
    toast("Ключ удалён"); render(); return;
  }

  const resPurchBtn = e.target.closest("[data-resolve-purchase]");
  if (resPurchBtn) {
    const approve = resPurchBtn.dataset.approve === "1";
    await api(`/api/admin/purchases/${resPurchBtn.dataset.resolvePurchase}/resolve`, { method: "POST", body: JSON.stringify({ approve }) });
    toast(approve ? "Подтверждено" : "Отклонено"); render(); return;
  }

  const supTabBtn = e.target.closest("[data-support-tab]");
  if (supTabBtn) {
    state.supportTab = supTabBtn.dataset.supportTab;
    render(); return;
  }

  const profTicketTabBtn = e.target.closest("[data-profile-ticket-tab]");
  if (profTicketTabBtn) {
    state.profileTicketTab = profTicketTabBtn.dataset.profileTicketTab;
    render(); return;
  }

  const delTicketBtn = e.target.closest("[data-delete-ticket]");
  if (delTicketBtn) {
    await api(`/api/tickets/${delTicketBtn.dataset.deleteTicket}`, { method: "DELETE" });
    await refreshCore();
    toast("Обращение удалено");
    render(); return;
  }

  const toggleTicketBtn = e.target.closest("[data-toggle-ticket]");
  if (toggleTicketBtn) {
    await api(`/api/tickets/${toggleTicketBtn.dataset.toggleTicket}/close`, {
      method: "POST",
      body: JSON.stringify({ reopen: toggleTicketBtn.dataset.reopen === "1" }),
    });
    await refreshCore();
    toast(toggleTicketBtn.dataset.reopen === "1" ? "Тикет открыт" : "Тикет закрыт");
    render(); return;
  }

  const delRelBtn = e.target.closest("[data-del-release]");
  if (delRelBtn) {
    await api(`/api/admin/releases/${delRelBtn.dataset.delRelease}`, { method: "DELETE" });
    await refreshCore();
    toast("Релиз снят с публикации"); render(); return;
  }

  const resetPwBtn = e.target.closest("[data-reset-pw]");
  if (resetPwBtn) {
    openModal(`
      <h3 style="margin:0 0 10px">Новый пароль для ${esc(resetPwBtn.dataset.uname)}</h3>
      <form id="resetPwForm" data-user-id="${esc(resetPwBtn.dataset.resetPw)}">
        <div class="field"><label>Новый пароль (от 6 символов)</label><input class="input" type="password" name="password" required minlength="6" /></div>
        <div class="row" style="justify-content:flex-end">
          <button type="button" class="btn btn-sm" id="closeModalBtn">Отмена</button>
          <button type="submit" class="btn btn-primary btn-sm">Сменить</button>
        </div>
      </form>
    `);
    return;
  }

  const delUserBtn = e.target.closest("[data-del-user]");
  if (delUserBtn) {
    await api(`/api/admin/users/${delUserBtn.dataset.delUser}`, { method: "DELETE" });
    toast(`Аккаунт ${delUserBtn.dataset.uname} удалён`); render(); return;
  }

  if (e.target.id === "revokeSubBtn") {
    await api(`/api/admin/users/${e.target.dataset.userId}/subscription`, { method: "POST", body: JSON.stringify({ revoke: true }) });
    closeModal(); toast("Подписка отозвана"); render();
  }
});

document.addEventListener("submit", async (e) => {
  if (e.target.id === "purchaseSubmitForm") {
    e.preventDefault();
    const f = e.target;
    try {
      await api("/api/purchases", {
        method: "POST",
        body: JSON.stringify({ planId: f.planId.value, betaOnly: f.betaOnly.value === "1", includeBeta: Boolean(f.includeBeta?.checked), contact: f.contact.value }),
      });
      closeModal();
      await refreshCore();
      toast("Заявка отправлена!");
      navigate("/profile");
    } catch (err) { toast(err.message, "err"); }
  } else if (e.target.id === "grantSubForm") {
    e.preventDefault();
    const f = e.target;
    try {
      await api(`/api/admin/users/${f.dataset.userId}/subscription`, {
        method: "POST",
        body: JSON.stringify({ plan: f.plan.value, days: Number(f.days.value || 0), hours: Number(f.hours?.value || 0), lifetime: f.lifetime.checked, beta: f.beta.checked }),
      });
      closeModal(); toast("Подписка обновлена"); render();
    } catch (err) { toast(err.message, "err"); }
  } else if (e.target.id === "resetPwForm") {
    e.preventDefault();
    const f = e.target;
    try {
      await api(`/api/admin/users/${f.dataset.userId}/password`, {
        method: "POST",
        body: JSON.stringify({ password: f.password.value }),
      });
      closeModal(); toast("Пароль обновлён");
    } catch (err) { toast(err.message, "err"); }
  }
});

window.addEventListener("popstate", () => {
  setMenu(false);
  if(state.route===location.pathname && state.route==="/") { renderHeader(); return; }
  state.route=location.pathname;
  render({animateRoute:true});
});

setInterval(() => {
  const el = document.getElementById("liveSubTimer");
  if (el && state.me?.user?.access) el.textContent = fmtRemaining(state.me.user.access);
}, 30_000);

if (location.hash === "#profile" || location.hash === "#overview") {
  state.route = location.hash === "#profile" ? "/profile" : "/scripts";
  history.replaceState({}, "", state.route);
}
refreshCore().then(render).then(()=>{if(location.hash)scrollToRoute();});

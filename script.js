const $ = (id) => document.getElementById(id),
  feed = $("feed"),
  input = $("text");
let db,
  me,
  channel,
  room,
  other,
  rows = new Map(),
  limit = 100,
  active = false,
  busy = false,
  rerun = false;
let ready = false,
  heartbeat,
  hideTyping,
  lastTyping = 0,
  audio,
  unread = 0,
  enabled = false,
  selected = 0;
const home = () => !$("welcome").hidden;
function theme(dark) {
  document.body.classList.toggle("dark", dark);
  $("theme").textContent = dark ? "☀ Day" : "☾ Night";
  localStorage.setItem("bubble-theme", dark ? "dark" : "light");
}
theme(localStorage.getItem("bubble-theme") === "dark");
$("theme").onclick = () => theme(!document.body.classList.contains("dark"));
const say = (t) => ($(home() ? "status" : "notice").textContent = t);
const sw =
  "serviceWorker" in navigator
    ? navigator.serviceWorker
        .register("./sw.js")
        .then(() => navigator.serviceWorker.ready)
        .catch(() => null)
    : Promise.resolve(null);

// Sign in with an existing account or accept a single-use invitation.
async function start() {
  const token = new URLSearchParams(location.hash.slice(1)).get("invite");
  if (token) history.replaceState(null, "", location.pathname);
  if (
    !SUPABASE_URL.startsWith("https://") ||
    !SUPABASE_KEY ||
    SUPABASE_KEY.startsWith("sb_secret_")
  )
    throw Error();
  db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { storageKey: "bubble-auth", detectSessionInUrl: false },
  });
  db.auth.onAuthStateChange((event, session) => {
    if (
      me &&
      (event === "SIGNED_OUT" || (session && session.user.id !== me.id))
    )
      location.reload();
  });
  let {
    data: { session },
  } = await db.auth.getSession();
  if (token) {
    const { data, error } = await db.auth.verifyOtp({
      type: "email",
      token_hash: token,
    });
    if (error)
      say(
        "Invitation expired or used. Sign in below or use your existing session.",
      );
    else session = data.session;
  }
  if (session) await welcome(session.user);
  else {
    $("login").hidden = false;
    if (!token) say("");
  }
}
$("login").onsubmit = async (e) => {

    e.preventDefault();

    const button = e.submitter ||
        $("login").querySelector("button");

    button.disabled = true;

    try {

        const email = $("who").value + "@bubble.com";

        const { data, error } =
            await db.auth.signInWithPassword({

                email: email,
                password: $("pass").value

            });

        $("pass").value = "";

        if (error) {

            return say(
                "Login v2 · " +
                (error.code || error.status ||
                "Connection error") +
                " · " + email
            );
        }

        await welcome(data.user);

    } catch (error) {

        say("Could not connect. Please try again.");

    } finally {

        button.disabled = false;
    }
};
async function welcome(user) {
  const { data } = await db
    .from("members")
    .select("display_name")
    .eq("id", user.id)
    .maybeSingle();
  if (!data) {
    $("login").hidden = false;
    return say("Membership check failed. Check your account and connection.");
  }
  me = user;
  other = data.display_name === "Coca" ? "Mohsin" : "Coca";
  $("name").textContent = "Hi, " + data.display_name + " ♡";
  $("other").textContent = other;
  $("login").hidden = true;
  $("member").hidden = $("out").hidden = false;
  say("");
  if ("PushManager" in window)
    sw.then(async (reg) => {
      if (reg) pushLabel(!!(await reg.pushManager.getSubscription()));
    });
}
$("change").onsubmit = async (e) => {
  e.preventDefault();
  const { error } = await db.auth.updateUser({ password: $("fresh").value });
  $("fresh").value = "";
  say(
    error
      ? "Password change failed. Try a fresh sign-in and a stronger password."
      : "Password saved. You can reuse it after logout.",
  );
};
$("out").onclick = async () => {
  if (!confirm("Log out? Make sure you know your password first.")) return;
  try {
    await disablePush();
    const { error } = await db.auth.signOut({ scope: "local" });
    if (error) throw error;
    location.reload();
  } catch {
    say("Could not finish signing out. Reconnect and try again.");
  }
};
$("home").onclick = () => {
  $("chat").hidden = $("home").hidden = true;
  $("welcome").hidden = false;
  $("prefs").hidden = true;
  if (active) broadcast("activity", "away");
};
window.addEventListener("pageshow", (e) => {
  if (e.persisted && me) $("home").click();
});
$("enter").onclick = () => {
  $("welcome").hidden = true;
  $("chat").hidden = $("home").hidden = false;
  if (!active) {
    active = true;
    connect();
  } else broadcast("activity", "online");
  sync();
  bottom();
  check();
};

// Realtime data and private, short-lived presence signals.
function broadcast(event, value) {
  if (ready)
    room
      .send({ type: "broadcast", event, payload: { sender: me.id, value } })
      .catch(() => {});
}
function activity() {
  return document.hidden || home() || !document.hasFocus() ? "away" : "online";
}
let partner = "",
  at = 0,
  connected = false;
function state() {
  $("state").textContent = !connected
    ? "Connecting…"
    : Date.now() - at > 35000
      ? "Connected · status unknown"
      : partner === "online"
        ? "Online"
        : "Away";
}
function connect() {
  channel = db
    .channel("bubble-receipts")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "messages" },
      (e) => {
        const m = e.new;
        if (m?.id) {
          const fresh = !rows.has(m.id);
          merge(m);
          render();
          if (fresh && m.sender_id !== me.id) {
            $("typing").textContent = "";
            chime();
          }
        }
      },
    )
    .subscribe((s) => {
      connected = s === "SUBSCRIBED";
      state();
      if (connected) sync();
    });
  room = db
    .channel("bubble-private", {
      config: { private: true, broadcast: { self: false } },
    })
    .on("broadcast", { event: "activity" }, ({ payload: p }) => {
      if (p.sender === me.id) return;
      const respond = Date.now() - at > 35000;
      at = Date.now();
      partner = p.value;
      state();
      if (respond) broadcast("activity", activity());
    })
    .on("broadcast", { event: "typing" }, ({ payload: p }) => {
      if (p.sender === me.id) return;
      $("typing").textContent = p.value ? other + " is typing…" : "";
      clearTimeout(hideTyping);
      hideTyping = setTimeout(() => ($("typing").textContent = ""), 2800);
    })
    .subscribe((s) => {
      ready = s === "SUBSCRIBED";
      broadcast("activity", activity());
    });
  heartbeat = setInterval(() => {
    state();
    broadcast("activity", activity());
    if (!document.hidden) sync();
  }, 12000);
}
function merge(m) {
  const old = rows.get(m.id);
  rows.set(m.id, {
    ...m,
    seen_at: m.seen_at || old?.seen_at,
    delivered_at: m.delivered_at || old?.delivered_at,
  });
}
let more = false;
async function sync() {
  if (!active) return;
  if (busy) {
    rerun = true;
    return;
  }
  busy = true;
  try {
    let end = null;
    for (let n = 0; n < limit; n += 100) {
      let request = db
        .from("messages")
        .select("id,content,sender_id,created_at,delivered_at,seen_at")
        .order("id", { ascending: false })
        .limit(100);
      if (end) request = request.lt("id", end);
      const { data, error } = await request;
      if (error)
        return say("Could not load chat. Check setup.sql and your connection.");
      data.forEach(merge);
      more = data.length === 100;
      if (!more) break;
      end = data.at(-1).id;
    }
    render();
  } finally {
    busy = false;
    if (rerun) {
      rerun = false;
      sync();
    }
  }
}

// Chat display and search
function add(parent, tag, value, cls = "") {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = value;
  parent.append(el);
  return el;
}
function bottom() {
  feed.scrollTop = feed.scrollHeight;
}
function near() {
  return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 85;
}
let previousFirst;
function render() {
  const stick = near(),
    anchor = [...feed.querySelectorAll("article")].find(
      (el) =>
        el.getBoundingClientRect().bottom > feed.getBoundingClientRect().top,
    );
  const y = anchor?.getBoundingClientRect().top,
    top = feed.scrollTop;
  feed.replaceChildren();
  if (more)
    add(feed, "button", "Earlier messages").onclick = () => {
      previousFirst = true;
      limit += 100;
      sync();
    };
  if (!rows.size) add(feed, "p", "Every little story starts somewhere ♡");
  let day = "";
  const term = $("query").value.trim();
  const re = term
    ? new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu")
    : null;
  for (const m of [...rows.values()].sort((a, b) => a.id - b.id)) {
    const date = new Date(m.created_at),
      stamp = date.toLocaleDateString(undefined, { dateStyle: "medium" });
    if (day !== stamp) add(feed, "time", (day = stamp));
    const mine = m.sender_id === me.id;
    const a = add(feed, "article", "", mine ? "mine" : "incoming");
    a.id = "m" + m.id;
    const bubble = add(a, "div", "");
    bubble.dir = "auto";
    let offset = 0;
    if (re)
      for (const match of m.content.matchAll(re)) {
        bubble.append(m.content.slice(offset, match.index));
        add(bubble, "mark", match[0]);
        offset = match.index + match[0].length;
      }
    bubble.append(m.content.slice(offset));
    const receipt = m.seen_at
      ? "✓✓ Seen"
      : m.delivered_at
        ? "✓✓ Delivered"
        : "✓ Sent";
    add(
      a,
      "small",
      date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) +
        (mine ? " · " + receipt : ""),
      mine && m.seen_at ? "seen" : "",
    );
  }
  if (anchor && $(anchor.id) && (!stick || previousFirst))
    feed.scrollTop = top + $(anchor.id).getBoundingClientRect().top - y;
  else if (stick) bottom();
  previousFirst = false;
  highlight(0, false);
  check();
}
function highlight(n, jump = true) {
  const hits = feed.querySelectorAll("mark");
  if (!hits.length) {
    $("count").textContent = $("query").value ? "0" : "";
    return;
  }
  selected = (selected + n + hits.length) % hits.length;
  feed.querySelector("mark.active")?.classList.remove("active");
  hits[selected].className = "active";
  $("count").textContent = selected + 1 + "/" + hits.length;
  if (jump) hits[selected].scrollIntoView({ block: "center" });
}
$("find").onclick = () => {
  $("tools").hidden = !$("tools").hidden;
  if ($("tools").hidden) {
    $("query").value = "";
    render();
  } else $("query").focus();
};
$("query").oninput = () => {
  selected = 0;
  render();
  highlight(-1);
};
$("next").onclick = () => highlight(1);
$("prev").onclick = () => highlight(-1);
$("query").onkeydown = (e) => {
  if (e.key === "Enter") highlight(e.shiftKey ? -1 : 1);
  if (e.key === "Escape") $("find").click();
};
$("down").onclick = bottom;

// Acknowledge only received rows. Seen requires a visible bubble and a focused chat.
let wait,
  ackBusy = false;
function check() {
  $("down").hidden = near();
  clearTimeout(wait);
  wait = setTimeout(ack, 380);
  unread = [...rows.values()].filter(
    (m) => m.sender_id !== me.id && !m.seen_at,
  ).length;
  document.title = (unread ? "(" + unread + ") " : "") + "Bubble ♡";
  $("enter").textContent = unread
    ? "Enter Bubble · " + unread + " unread"
    : "Enter Bubble ♡";
}
async function ack() {
  if (!active || ackBusy) return;
  const received = [],
    viewed = [],
    bounds = feed.getBoundingClientRect();
  for (const m of rows.values()) {
    if (m.sender_id === me.id || m.seen_at) continue;
    if (!m.delivered_at) received.push(m.id);
    if (activity() !== "online") continue;
    const box = $("m" + m.id)?.firstElementChild.getBoundingClientRect();
    if (
      box &&
      box.height > 0 &&
      Math.min(
        box.bottom,
        bounds.bottom,
        window.visualViewport?.height ?? innerHeight,
      ) -
        Math.max(box.top, bounds.top, 0) >=
        Math.min(box.height * 0.6, 65)
    )
      viewed.push(m.id);
  }
  if (!received.length && !viewed.length) return;
  ackBusy = true;
  try {
    const { error } = await db.rpc("bubble_ack", { received, viewed });
    if (error) {
      say("Receipts unavailable. Check setup.sql.");
      return;
    }
    for (const id of received) rows.get(id).delivered_at = true;
    for (const id of viewed) rows.get(id).seen_at = true;
  } finally {
    ackBusy = false;
  }
  check();
}
feed.onscroll = check;
for (const event of ["focus", "blur", "resize"])
  window.addEventListener(event, () => {
    broadcast("activity", activity());
    check();
  });
document.onvisibilitychange = () => {
  broadcast("activity", activity());
  if (!document.hidden) sync();
  check();
};

// Composer
input.oninput = () => {
  input.style.height = "auto";
  input.style.height = input.scrollHeight + "px";
  if (!input.value || Date.now() - lastTyping > 950) {
    broadcast("typing", !!input.value);
    lastTyping = Date.now();
  }
};
input.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("compose").requestSubmit();
  }
};
$("love").onclick = () => {
  if (input.value.length < 3000)
    input.setRangeText("♡", input.selectionStart, input.selectionEnd, "end");
  input.focus();
  input.oninput();
};
$("compose").onsubmit = async (e) => {
  e.preventDefault();
  const raw = input.value,
    content = raw.trim();
  if (!content || $("send").disabled) return;
  $("send").disabled = true;
  $("send").textContent = "…";
  say("");
  broadcast("typing", false);
  try {
    const { data, error } = await db
      .from("messages")
      .insert({ content })
      .select()
      .single();
    if (error)
      return say("Send failed. Check your connection before retrying.");
    if (input.value === raw) {
      input.value = "";
      input.style.height = "auto";
    }
    merge(data);
    render();
    bottom();
    db.functions
      .invoke("bubble-push", { body: { id: data.id } })
      .then(({ error }) => {
        if (error) say("Message saved. Phone alerts unavailable.");
      })
      .catch(() => say("Could not notify the other device."));
  } finally {
    $("send").disabled = false;
    $("send").textContent = "Send";
  }
};

// Device notifications. Only a generic message leaves the server.
$("alerts").onclick = () => {
  $("prefs").hidden = !$("prefs").hidden;
};
$("sound").onclick = async () => {
  if (!audio) audio = new AudioContext();
  await audio.resume();
  enabled = !enabled;
  $("sound").textContent = enabled ? "Sound on" : "Sound off";
  chime();
};
function chime() {
  if (!enabled || document.hidden) return;
  const o = audio.createOscillator(),
    g = audio.createGain();
  o.frequency.value = 760;
  g.gain.setValueAtTime(0.08, audio.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.28);
  o.connect(g).connect(audio.destination);
  o.start();
  o.stop(audio.currentTime + 0.3);
}
function pushLabel(on) {
  $("push").textContent = on ? "Disable phone alerts" : "Enable phone alerts";
}
async function disablePush() {
  if (!("PushManager" in window)) return;
  const reg = await sw,
    sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  const { error } = await db
    .from("bubble_devices")
    .delete()
    .eq("endpoint", sub.endpoint);
  if (error) throw error;
  await sub.unsubscribe();
  pushLabel(false);
}
$("push").onclick = async () => {
  if (!(
    "Notification" in window &&
    "PushManager" in window &&
    "serviceWorker" in navigator
  ))
    return say(
      "On iPhone, add Bubble to your Home Screen and open its icon. On Android, use Chrome.",
    );
  $("push").disabled = true;
  try {
    if ($("push").textContent.startsWith("Disable")) {
      await disablePush();
      say("Phone alerts disabled.");
      return;
    }
    if ((await Notification.requestPermission()) !== "granted")
      return say("Allow notifications in your device settings first.");
    const reg = await sw;
    if (!reg) throw Error();
    const { data, error } = await db.functions.invoke("bubble-push", {
      body: { action: "key" },
    });
    if (error || !data?.key) throw Error();
    const bytes = Uint8Array.from(
      atob(data.key.replace(/-/g, "+").replace(/_/g, "/").padEnd(88, "=")),
      (c) => c.charCodeAt(0),
    );
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: bytes,
    });
    const { endpoint, keys } = sub.toJSON();
    const saved = await db
      .from("bubble_devices")
      .upsert({ endpoint, p256dh: keys.p256dh, auth_key: keys.auth });
    if (saved.error) {
      await sub.unsubscribe();
      throw saved.error;
    }
    pushLabel(true);
    say("Phone alerts enabled. Message text stays hidden.");
  } catch {
    say(
      "Could not enable alerts. Check phone permissions and bubble-push setup.",
    );
  } finally {
    $("push").disabled = false;
  }
};
start().catch(() => say("Check config.js and your internet connection."));

// ========================================
// PASSWORD VISIBILITY TOGGLE
// ========================================

function addPasswordToggle(inputId) {

    const input = document.getElementById(inputId);

    if (!input || input.closest(".password-wrapper")) {
        return;
    }

    const wrapper = document.createElement("div");

    wrapper.className = "password-wrapper";

    input.parentNode.insertBefore(wrapper, input);

    wrapper.appendChild(input);

    const button = document.createElement("button");

    button.type = "button";
    button.className = "eye-button";

    // Eye icon

    const eyeOpen = `
        <svg width="21" height="21"
             viewBox="0 0 24 24"
             fill="none"
             stroke="currentColor"
             stroke-width="1.7"
             stroke-linecap="round"
             stroke-linejoin="round">

            <path d="M2 12s3.5-7 10-7
                     10 7 10 7-3.5 7-10 7
                     S2 12 2 12Z"/>

            <circle cx="12" cy="12" r="3"/>

        </svg>
    `;

    // Crossed-out eye icon

    const eyeClosed = `
        <svg width="21" height="21"
             viewBox="0 0 24 24"
             fill="none"
             stroke="currentColor"
             stroke-width="1.7"
             stroke-linecap="round"
             stroke-linejoin="round">

            <path d="M3 3L21 21"/>

            <path d="M10.5 5.2
                     A10 10 0 0 1 12 5
                     C19 5 22 12 22 12
                     A18 18 0 0 1 19 16"/>

            <path d="M6 6
                     C3.5 8 2 12 2 12
                     S5 19 12 19
                     A10 10 0 0 0 17 17"/>

            <path d="M9.9 9.9
                     A3 3 0 0 0 14.1 14.1"/>

        </svg>
    `;

    function updateVisibility(visible) {

        input.type = visible ? "text" : "password";

        button.innerHTML = visible
            ? eyeClosed
            : eyeOpen;

        button.setAttribute(
            "aria-label",
            visible ? "Hide password" : "Show password"
        );

        button.setAttribute("aria-pressed", visible);
    }

    updateVisibility(false);

    button.addEventListener("click", () => {

        updateVisibility(input.type === "password");
    });

    // Hide password again after submitting

    input.form?.addEventListener("submit", () => {

        updateVisibility(false);
    });

    // Hide password when leaving the app

    document.addEventListener("visibilitychange", () => {

        if (document.hidden) {
            updateVisibility(false);
        }
    });

    wrapper.appendChild(button);
}


// Login password

addPasswordToggle("pass");


// Change password

addPasswordToggle("fresh");

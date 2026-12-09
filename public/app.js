// Chat page. Identity lives in an httpOnly session cookie; requests never send guestId or room.
const $ = (id) => document.getElementById(id);
let busy = false;
let selectedGuest = null;

function add(cls, text) {
  const d = document.createElement("div");
  d.className = `msg ${cls}`;
  d.textContent = text;
  $("log").appendChild(d);
  $("log").scrollTop = $("log").scrollHeight;
}

function setBusy(b) {
  busy = b;
  for (const id of ["send", "approveBtn", "rejectBtn", "msg"]) $(id).disabled = b;
}

async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const data = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (r.status === 401) showLogin(); // session gone (e.g. server restarted)
  if (!r.ok && data.error) throw new Error(data.error);
  return data;
}

function showApproval(summary) {
  $("summary").textContent = summary ?? "";
  $("approval").hidden = !summary;
}

function show(reply) {
  if (reply.text) add("agent", reply.text);
  showApproval(reply.type === "approval_required" ? reply.summary : null);
}

async function send(url, body) {
  if (busy) return;
  setBusy(true);
  try {
    show(await post(url, body));
  } catch (e) {
    add("system", `Error: ${e.message}`);
  } finally {
    setBusy(false);
    $("msg").focus();
  }
}

/** Logged-in view; `me` comes from /login or /me and includes the saved transcript. */
function showChat(me) {
  $("who").textContent = `${me.name} · Room ${me.room} · today ${me.today}`;
  $("who").hidden = false;
  $("logoutBtn").hidden = false;
  $("login").hidden = true;
  $("chat").hidden = false;
  $("log").innerHTML = "";
  add("system", "Hi! I can look up your booking and help you check in or check out.");
  for (const m of me.transcript ?? []) add(m.from, m.text);
  showApproval(me.pending);
  $("msg").focus();
}

async function showLogin() {
  $("who").hidden = true;
  $("logoutBtn").hidden = true;
  $("chat").hidden = true;
  $("login").hidden = false;
  $("log").innerHTML = "";
  showApproval(null);
  if ($("guests").children.length) return;
  const guests = await (await fetch("/api/guests")).json();
  for (const g of guests) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "guest";
    b.setAttribute("role", "radio");
    b.dataset.id = g.id;
    b.innerHTML = `<span class="avatar"></span><span><div class="name"></div><div class="id"></div></span>`;
    b.querySelector(".avatar").textContent = g.name.split(" ").map((w) => w[0]).join("").slice(0, 2);
    b.querySelector(".name").textContent = g.name;
    b.querySelector(".id").textContent = `Guest ${g.id}`;
    b.onclick = () => selectGuest(g.id);
    b.ondblclick = () => login();
    $("guests").appendChild(b);
  }
  selectGuest("G305");
}

function selectGuest(id) {
  selectedGuest = id;
  for (const b of $("guests").children) b.setAttribute("aria-checked", String(b.dataset.id === id));
  $("loginBtn").disabled = !id;
}

async function login() {
  if (!selectedGuest) return;
  try {
    showChat(await post("/login", { guestId: selectedGuest }));
  } catch (e) {
    alert(e.message);
  }
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("msg").value.trim();
  if (!text || busy) return;
  $("msg").value = "";
  if (!$("approval").hidden) add("system", "(New message sent instead of approving: the pending action is cancelled.)");
  showApproval(null);
  add("user", text);
  send("/chat", { message: text });
});

$("approveBtn").onclick = () => { add("system", "You approved the action."); showApproval(null); send("/approve", { approved: true }); };
$("rejectBtn").onclick = () => { add("system", "You rejected the action."); showApproval(null); send("/approve", { approved: false }); };
$("loginBtn").onclick = login;
$("logoutBtn").onclick = async () => {
  await post("/logout").catch(() => {});
  showLogin();
};

// On load: restore the session if the cookie is still valid, otherwise show login.
(async () => {
  const r = await fetch("/me");
  if (r.ok) showChat(await r.json());
  else showLogin();
})();

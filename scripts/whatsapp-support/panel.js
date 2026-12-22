const $ = (selector) => document.querySelector(selector);
const statusNames = {
  new: "New",
  draft: "Draft ready",
  review: "Human review",
  answered: "Answered",
};
const media = { audio: "Voice note", image: "Photo", other: "Attachment" };
const edits = new Map();
const dialog = $("dialog");
let inbox = { chats: [] };
let selected;
let busy = false;
let toast;

function node(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function describe(message) {
  return message.text || media[message.kind] || "Attachment";
}

function time(at) {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(
    "en",
    today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" },
  );
}

function matchingChats() {
  const query = $("#search").value.trim().toLowerCase();
  const filter = $("#filter").value;
  return inbox.chats.filter(
    (chat) =>
      (!filter || filter === chat.status) &&
      [chat.name, ...chat.messages.map(describe)].some((text) =>
        text.toLowerCase().includes(query),
      ),
  );
}

function updateDraft() {
  const value = $("#draft").value;
  const draft = selected.draft;
  const dirty = value !== draft.text;
  if (dirty) edits.set(draft.id, value);
  else edits.delete(draft.id);
  $("#save").hidden = !dirty;
  $("#save").disabled = !value.trim();
  $("#reply").disabled = dirty || inbox.sentCount >= inbox.limit;
}

function render() {
  const chats = matchingChats();
  if (!chats.includes(selected)) selected = chats[0];
  $("#count").textContent = chats.length;
  $("#quota").textContent = `${inbox.sentCount} / ${inbox.limit} simulated replies`;
  $("#chats").replaceChildren();
  for (const chat of chats) {
    const last = chat.messages.at(-1);
    const item = node("button", "chat", "");
    item.dataset.status = chat.status;
    item.setAttribute("aria-current", String(chat === selected));
    const preview = node("span", "preview", describe(last));
    preview.dir = "auto";
    const initials = chat.name
      .split(" ")
      .slice(0, 2)
      .map((part) => part[0])
      .join("");
    item.append(
      node("span", "avatar", initials),
      node("b", "", chat.name),
      node("span", "time", time(last.at)),
      preview,
      node("span", "tag", statusNames[chat.status]),
    );
    item.onclick = () => {
      selected = chat;
      $("main").classList.add("open");
      render();
      $("#chats [aria-current=true]").focus({ preventScroll: true });
    };
    $("#chats").append(item);
  }
  $("#thread").hidden = !selected;
  $("#empty").hidden = Boolean(selected);
  if (!selected) {
    $("main").classList.remove("open");
    $("#chats").append(node("p", "", "No conversations found."));
    $("#empty").textContent = "Try a different search or status.";
    return;
  }
  $("#name").textContent = selected.name;
  $("#plan").textContent = `Kaata ${selected.plan} · ${statusNames[selected.status]}`;
  $("#flag").hidden = selected.status === "review" || selected.status === "answered";
  const messages = $("#messages");
  messages.replaceChildren();
  for (const message of selected.messages) {
    const row = node("article", "message " + message.direction, "");
    const bubble = node("div", "bubble", describe(message));
    bubble.dir = "auto";
    if (message.kind === "audio" && message.id === "v1" && selected.id === "atlas") {
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.src = "/sample.wav";
      audio.setAttribute("aria-label", "Fictional customer voice note");
      const script = document.createElement("details");
      script.append(
        node("summary", "", "Sample script"),
        "Can I export a weekly statement for each customer?",
      );
      bubble.append(audio, script);
    }
    const author = message.direction === "out" ? "Kaata" : selected.name;
    row.append(bubble, node("div", "time", author + " · " + time(message.at)));
    messages.append(row);
  }
  const draft = selected.draft;
  $("#composer").hidden = $("#reply").hidden = $("#save").hidden = !draft;
  const notes = {
    new: "Choose Check inbox to process the new message.",
    review: selected.reason || "Matee needs to review this conversation.",
    answered: "The last message is from Kaata.",
    draft: inbox.sentCount >= inbox.limit ? "The demo reply limit has been reached." : "",
  };
  $("#notice").textContent = notes[selected.status];
  if (draft) {
    $("#draft").value = edits.get(draft.id) ?? draft.text;
    updateDraft();
  }
  messages.scrollTop = messages.scrollHeight;
}

function feedback(text) {
  clearTimeout(toast);
  $("#feedback").textContent = text;
  toast = setTimeout(() => ($("#feedback").textContent = ""), 5500);
}

async function request(action) {
  if (busy) return;
  busy = true;
  $("#check").disabled = true;
  $("main").inert = $("form").inert = true;
  const current = selected;
  try {
    const res = action
      ? await fetch("/api/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(action),
        })
      : await fetch("/api/inbox", { cache: "no-store" });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || "The demo could not complete this action.");
    const changed = result.chats.filter(
      (c) => c.status !== inbox.chats.find((old) => old.id === c.id)?.status,
    ).length;
    inbox = result;
    selected = inbox.chats.find((c) => c.id === current?.id) || inbox.chats.find((c) => c.draft);
    if (current && !matchingChats().includes(selected)) {
      $("#filter").value = $("#search").value = "";
    }
    for (const id of edits.keys()) {
      if (!inbox.chats.some((c) => c.draft?.id === id)) edits.delete(id);
    }
    if (dialog.open) dialog.close();
    render();
    if (action)
      feedback(
        {
          edit: "Draft saved for review.",
          receive:
            selected?.status === "review"
              ? "Message added. This conversation stays with Matee."
              : "Message added. Choose Check inbox to process it.",
          flag: "Flagged for Matee.",
          reply: "Reply simulated in this demo.",
          check: changed
            ? `Updated ${changed} conversation${changed === 1 ? "" : "s"}.`
            : "No new messages to process.",
        }[action.action],
      );
  } catch (err) {
    if (dialog.open) $("#formError").textContent = err.message;
    else feedback(err.message);
    if (!inbox.chats.length) {
      $("#chats").textContent = $("#empty").textContent =
        "Unable to load the demo. Choose Check inbox to retry.";
    }
  } finally {
    busy = $("#check").disabled = $("main").inert = $("form").inert = false;
  }
}

$("#search").oninput = $("#filter").onchange = render;
$("#back").onclick = () => $("main").classList.remove("open");
$("#check").onclick = () => request(inbox.chats.length ? { action: "check" } : null);
$("#flag").onclick = () => request({ action: "flag", id: selected.id });
$("#draft").oninput = updateDraft;
$("#save").onclick = () =>
  request({
    action: "edit",
    id: selected.id,
    draftId: selected.draft.id,
    text: $("#draft").value.trim(),
  });
$("#reply").onclick = () =>
  request({ action: "reply", id: selected.id, draftId: selected.draft.id });
$("#add").onclick = () => {
  $("#sender").textContent = selected.name;
  $("dialog p").textContent =
    selected.status === "review"
      ? "The new message will stay with Matee for review."
      : "A new message replaces any current draft. Choose Check inbox to process it.";
  $("#formError").textContent = $("#incoming").value = "";
  dialog.showModal();
};
$("#cancel").onclick = () => dialog.close();
$("form").onsubmit = (event) => {
  event.preventDefault();
  const text = $("#incoming").value.trim();
  if (text) request({ action: "receive", id: selected.id, text });
  else $("#formError").textContent = "Enter a customer message.";
};
request();

import { random } from "./auth.ts";
import { parseEnrollment, type Enrollment, type Inbox } from "./inboxes.ts";

type Settings = {
  ORIGIN: string;
  ADMIN_EMAIL: string;
  WEB?: string;
  MIGRATE_INBOX?: string;
  MIGRATE_REPOSITORY?: string;
  GITHUB: { save: (data: Enrollment, legacy: boolean) => Promise<Inbox> };
};
const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

function selector(inboxes: Inbox[], current: Inbox | undefined, admin: boolean) {
  if (!inboxes.length) return "";
  if (inboxes.length === 1) {
    const only = inboxes[0];
    if (only)
      return current
        ? "<strong>" + only.name + "</strong>"
        : '<a href="/admin">' + only.name + "</a>";
  }
  const options = inboxes
    .map(
      (i) =>
        '<option value="' +
        i.name +
        '"' +
        (i === current ? " selected" : "") +
        ">" +
        i.name +
        (i.active ? "" : i.installation === null ? " · czeka na GitHub" : " · pauza") +
        "</option>",
    )
    .join("");
  return (
    '<form method="get" id="switch"><select aria-label="Agent" name="edit">' +
    (admin && !current ? "<option disabled selected>wybierz agenta</option>" : "") +
    options +
    "</select><noscript><button>Otwórz</button></noscript></form>"
  );
}

function instructions(text: string) {
  return (
    '<label>Instrukcje dla agenta<textarea name="instructions" maxlength="2000" rows="4">' +
    escape(text) +
    "</textarea></label>"
  );
}

function device(inbox: Inbox, admin: string) {
  const others = inbox.senders.filter((email) => email !== admin);
  if (!inbox.active || !others.length) return "";
  return (
    '<form method="post" action="/admin?edit=' +
    inbox.name +
    '" class="invite"><label>Klucz dostępu<select name="invite">' +
    others.map((email) => "<option>" + escape(email) + "</option>").join("") +
    "</select></label><button>Utwórz zaproszenie</button></form>"
  );
}

export async function settings(
  req: Request,
  env: Settings,
  accounts: Inbox[],
  invite: (email: string) => Promise<string>,
  manage: boolean,
) {
  const url = new URL(req.url);
  const domain = new URL(env.ORIGIN).hostname;
  const slug = url.searchParams.get("edit");
  const selected =
    slug === null && !(manage && url.searchParams.has("new"))
      ? accounts[0]
      : accounts.find((a) => a.name === slug);
  if ((!manage || slug !== null) && !selected) return new Response(null, { status: 403 });
  let error = "";
  let invitation = "";
  let form: URLSearchParams | undefined;
  if (req.method === "POST") {
    if (
      req.headers.get("Origin") !== env.ORIGIN ||
      req.headers.get("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded"
    )
      return new Response(null, { status: 403 });
    form = new URLSearchParams(await req.text());
    const email = form.get("invite");
    if (
      manage &&
      email &&
      selected?.active &&
      selected.senders.includes(email) &&
      email !== env.ADMIN_EMAIL
    ) {
      invitation = await invite(email);
      form = undefined;
    } else {
      if (
        !manage &&
        (!selected || [...form.keys()].some((key) => key !== "instructions" && key !== "revision"))
      )
        return new Response(null, { status: 403 });
      const result = parseEnrollment(form, manage ? undefined : selected);
      if (!result.success) error = "Sprawdź nazwę, repozytorium i adresy e-mail.";
      else {
        const data = result.data;
        const legacy = data.name + "@" + domain === env.MIGRATE_INBOX;
        if (legacy && data.repository !== env.MIGRATE_REPOSITORY)
          error = "Ta skrzynka należy do innego repozytorium.";
        else
          try {
            await env.GITHUB.save(data, legacy);
            return Response.redirect(
              env.ORIGIN + url.pathname + "?edit=" + data.name + "&saved=1",
              303,
            );
          } catch {
            error =
              "Nie zapisano zmian. Sprawdź dostęp aplikacji GitHub i odśwież ustawienia skrzynki.";
          }
      }
    }
  }
  const field = (key: string) => escape(form?.get(key) ?? "");
  const policy = form?.get("policy") ?? selected?.policy ?? "pull-request";
  const active = form ? form.has("active") : (selected?.active ?? true);
  const pending = selected?.installation === null;
  const nonce = random();
  return new Response(
    `<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Skrzynki · adiunkt</title>
<style>
:root{color-scheme:light dark;--line:color-mix(in srgb,CanvasText 18%,transparent);--muted:color-mix(in srgb,CanvasText 68%,Canvas)}
body{max-width:36rem;margin:0 auto;padding:24px 20px 60px;font:16px/1.5 system-ui;background:light-dark(#fafaf9,#171619);color:light-dark(#242327,#f1eff4)}
header,nav,footer,.row{display:flex;align-items:center;justify-content:space-between;gap:12px}nav{flex-wrap:wrap;justify-content:start;padding:24px 0;border-bottom:1px solid var(--line)}
a{color:inherit;text-underline-offset:4px}nav a{padding:10px 0;color:var(--muted);text-decoration:none}nav a[aria-current]{color:inherit;text-decoration:underline}
h1,input,button,textarea,select{font:inherit}h1{font-weight:600;margin:28px 0 16px}
input:not([type=checkbox]),textarea,select{min-width:0;width:100%;display:block;box-sizing:border-box;border-radius:10px;border:1px solid var(--line);background:Canvas;color:inherit;padding:10px 12px;margin:6px 0}
label{display:block;margin:18px 0}textarea{resize:vertical}small,.row span,input[readonly]{color:var(--muted)}
button{cursor:pointer;background:CanvasText;color:Canvas;border:0;border-radius:24px;padding:10px 22px;min-height:44px}button:active{transform:scale(.97)}
header button{background:none;color:inherit;padding:0}footer{margin-top:24px}input[type=checkbox]{width:18px;height:18px;vertical-align:middle}

nav{justify-content:space-between;padding:12px 0}#switch select{border:0;background:transparent;padding-left:0;margin:0;color:inherit;width:auto}option{color:CanvasText;background:Canvas}.invite{border-top:1px solid var(--line);margin-top:24px}h1{overflow-wrap:anywhere;margin-bottom:8px}small{overflow-wrap:anywhere}
</style><header><strong>adiunkt</strong><form method="post" action="/logout"><button>wyloguj</button></form></header>
<nav>${selector(accounts, selected, manage)}${manage && selected?.active ? '<a href="/traces/' + selected.name + '">przebiegi</a>' : ""}${manage && selected ? '<a href="/admin?new=1">+ nowa skrzynka</a>' : ""}</nav>
<main><h1>${selected ? selected.name + "@" + domain : "Nowa skrzynka"}</h1>
${error ? '<p role="alert">' + error + "</p>" : url.searchParams.has("saved") ? '<p role="status">Zapisano zmiany.</p>' : ""}
<form method="post" action="${url.pathname}${selected ? "?edit=" + selected.name : "?new=1"}">
<input type="hidden" name="revision" value="${selected?.revision ?? 0}">
${
  selected
    ? `<small><a href="https://github.com/${selected.repository}">${selected.repository}</a> · ${policy === "review" ? "publikacja po zatwierdzeniu" : "tylko pull request"}</small>`
    : `<label>Nazwa<span class="row"><input name="name" required maxlength="15" pattern="[a-z][a-z0-9\\-]{0,14}" value="${field("name")}"><span>@${domain}</span></span></label>
<label>Repozytorium<input name="repository" required placeholder="owner/repo" value="${field("repository")}"></label>
<a href="https://github.com/settings/installations" target="_blank" rel="noreferrer">Zarządzaj dostępem na GitHubie ↗</a>`
}
${
  manage
    ? selected
      ? `<br><small>${
          pending
            ? 'Brak potwierdzenia dostępu. <a href="https://github.com/apps/adiunkt/installations/new" target="_blank" rel="noreferrer">Nadaj dostęp w GitHubie</a>, a potem aktywuj skrzynkę.'
            : "Instalacja GitHub #" + selected.installation
        }</small>
<input type="hidden" name="name" value="${selected.name}">
<input type="hidden" name="repository" value="${selected.repository}">
<input type="hidden" name="policy" value="${selected.policy}">
${selected.sandbox ? '<input type="hidden" name="sandbox" value="on">' : ""}`
      : `<label>Publikacja<select name="policy"><option value="pull-request">Tylko pull request</option><option value="review"${policy === "review" ? " selected" : ""}>Po zatwierdzeniu</option></select></label>
${env.WEB ? '<label><input name="sandbox" type="checkbox"' + (form?.has("sandbox") ? " checked" : "") + "> Lokalny podgląd w kontenerze</label>" : ""}`
    : ""
}
${manage ? `<label>Dozwolone adresy e-mail<textarea name="senders" required rows="3" placeholder="jeden adres w wierszu">${escape(form?.get("senders") ?? selected?.senders.join("\n") ?? "")}</textarea><small>Administrator ma dostęp do każdej skrzynki.</small></label>` : ""}
${instructions(form?.get("instructions") ?? selected?.instructions ?? "")}
${manage ? '<label><input name="active" type="checkbox"' + (active ? " checked" : "") + "> " + (pending ? "Sprawdź dostęp i aktywuj skrzynkę" : "Aktywna skrzynka") + "</label>" : ""}
<footer>${selected?.active ? '<a href="/tasks/' + selected.name + '">tablica zadań</a>' : "<span></span>"}<button>${selected ? "Zapisz" : "Dodaj skrzynkę"}</button></footer></form>
${manage && selected ? device(selected, env.ADMIN_EMAIL) : ""}
${invitation ? '<label>Link do przekazania prywatnie · ważny 15 minut<input readonly value="' + escape(invitation) + '"></label>' : ""}</main>
<script nonce="${nonce}">document.querySelector('#switch select')?.addEventListener('change',event=>event.target.form.requestSubmit())</script></html>`,
    {
      status: error ? 400 : 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'nonce-" +
          nonce +
          "'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
      },
    },
  );
}

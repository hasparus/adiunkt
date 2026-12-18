import Sortable from "sortablejs";

export function mountBoard() {
  const status = document.querySelector("output")!;
  const refresh = document.querySelector<HTMLButtonElement>(".action")!;
  const lists = () => [...document.querySelectorAll<HTMLElement>(".lane")];
  let busy = false;
  let generation = 0;
  let instances: Sortable[] = [];
  function count() {
    for (const lane of lists()) {
      lane.parentElement!.querySelector("h2 span")!.textContent = String(lane.children.length);
    }
  }
  async function move(to: HTMLElement, card: HTMLElement, from: HTMLElement, index: number) {
    generation++;
    busy = true;
    document.body.dataset.saving = "";
    count();
    const lane = to.dataset.lane!;
    try {
      const response = await fetch(location.pathname, {
        method: "POST",
        headers: { "X-Board": "move" },
        body: [lane, ...Array.from(to.children, (c) => c.id)].join(","),
      });
      if (!response.ok) throw new Error("Board unavailable");
      status.textContent = "Zapisano układ. Status zadania bez zmian.";
    } catch {
      card.remove();
      const next = from.children.item(index);
      if (next) next.before(card);
      else from.append(card);
      count();
      status.textContent = "Nie udało się zapisać układu.";
    } finally {
      busy = false;
      delete document.body.dataset.saving;
    }
  }
  function bind() {
    instances = lists().map((lane) =>
      Sortable.create(lane, {
        group: "tasks",
        draggable: "article",
        filter: "a,select,option",
        preventOnFilter: false,
        animation: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 165,
        easing: "cubic-bezier(.2,.8,.2,1)",
        delayOnTouchOnly: true,
        delay: 180,
        touchStartThreshold: 6,
        onMove: () => !Object.hasOwn(document.body.dataset, "saving"),
        onStart() {
          generation++;
          busy = true;
        },
        onEnd({ to, item, from, oldIndex, newIndex }) {
          if (to === from && oldIndex === newIndex) {
            busy = false;
            return;
          }
          void move(to, item, from, oldIndex ?? 0);
        },
      }),
    );
  }
  document.addEventListener("change", (event) => {
    const el = event.target;
    if (!(el instanceof HTMLSelectElement)) return;
    if (!el.value) return;
    const lane = lists().at(Number(el.value));
    el.selectedIndex = 0;
    const card = el.closest("article")!;
    const from = card.parentElement!;
    if (busy || !lane) return;
    const index = [...from.children].indexOf(card);
    lane.prepend(card);
    el.focus();
    void move(lane, card, from, index);
  });
  async function sync(manual: boolean) {
    if (busy || (!manual && (document.hidden || document.activeElement !== document.body))) return;
    const tick = ++generation;
    refresh.disabled = true;
    try {
      const res = await fetch(location.pathname);
      if (!res.ok) throw new Error("Board unavailable");
      const page = new DOMParser().parseFromString(await res.text(), "text/html");
      if (tick !== generation || (!manual && document.activeElement !== document.body)) return;
      const grid = page.querySelector(".grid");
      if (!grid) {
        location.reload();
        return;
      }
      const old = document.querySelector(".grid")!;
      if (!old.isEqualNode(grid)) {
        for (const instance of instances) instance.destroy();
        old.replaceWith(grid);
        bind();
      }
      status.textContent = manual ? "Odświeżono" : "";
    } catch {
      status.textContent = "Brak połączenia. Spróbuję za chwilę.";
    } finally {
      refresh.disabled = false;
    }
  }
  bind();
  refresh.addEventListener("click", () => void sync(true));
  setInterval(() => void sync(false), 30_000);
}

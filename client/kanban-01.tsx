"use client";
import { arrayMove } from "@dnd-kit/sortable";
import { useState, useRef, useEffect, useEffectEvent } from "react";
import { createRoot } from "react-dom/client";

import {
  Kanban,
  KanbanBoard,
  KanbanColumn,
  KanbanColumnContent,
  KanbanItem,
  KanbanItemHandle,
  KanbanOverlay,
  type KanbanMoveEvent,
} from "./ui/kanban.tsx";

function snapshot(grid: Element) {
  return Object.fromEntries(
    [...grid.querySelectorAll("section")].map((section, index) => [
      String(index),
      [...section.querySelectorAll("article")].map((node) => ({
        id: node.id,
        title: node.querySelector("h3")!.textContent,
        label: node.querySelector("span")!.textContent,
        stage: node.dataset.state,
        date: node.querySelector("p")!.textContent,
        metrics: node.querySelector("small")?.textContent,
        links: [...node.querySelectorAll("a")].map((a) => ({
          href: a.getAttribute("href")!,
          label: a.textContent,
        })),
      })),
    ]),
  );
}
type Columns = ReturnType<typeof snapshot>;
type Task = NonNullable<Columns[string]>[number];
type Controls = { titles: string[]; saving: boolean; move: (event: KanbanMoveEvent) => void };

function TaskCard({
  task,
  value,
  index,
  titles,
  saving,
  move,
}: { task: Task; value: string; index: number } & Controls) {
  return (
    <KanbanItem value={task.id} disabled={saving}>
      <article data-state={task.stage} id={task.id}>
        <KanbanItemHandle label={"Przenieś " + task.title}>
          <span>{task.label}</span>
          <h3>{task.title}</h3>
        </KanbanItemHandle>
        <select
          aria-label={"Przenieś: " + task.title}
          value=""
          disabled={saving}
          onChange={(e) => {
            if (e.target.value)
              move({
                activeContainer: value,
                activeIndex: index,
                overContainer: e.target.value,
                overIndex: 0,
              });
          }}
        >
          <option value="">Przenieś na początek</option>
          {titles.map((title, i) => (
            <option key={title} value={i}>
              {title}
            </option>
          ))}
        </select>
        <p>{task.date}</p>
        {task.metrics && <small>{task.metrics}</small>}
        <footer>
          {task.links.map((link) => (
            <a key={link.href} href={link.href}>
              {link.label}
            </a>
          ))}
        </footer>
      </article>
    </KanbanItem>
  );
}
function TaskColumn({ value, tasks, ...controls }: { value: string; tasks: Task[] } & Controls) {
  return (
    <KanbanColumn value={value}>
      <h2>
        {controls.titles[Number(value)]}
        <span>{tasks.length}</span>
      </h2>
      <KanbanColumnContent items={tasks.map((task) => task.id)}>
        {tasks.map((task, index) => (
          <TaskCard key={task.id} task={task} index={index} value={value} {...controls} />
        ))}
      </KanbanColumnContent>
    </KanbanColumn>
  );
}
function TaskBoard({ initial, titles }: { initial: Columns; titles: string[] }) {
  const [columns, setColumns] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const generation = useRef(0);
  const dragging = useRef(false);
  async function move({ activeContainer, activeIndex, overContainer, overIndex }: KanbanMoveEvent) {
    const source = columns[activeContainer];
    const target = columns[overContainer];
    const task = source?.[activeIndex];
    if (!source || !target || !task || saving) return;
    const next =
      source === target
        ? arrayMove(source, activeIndex, overIndex)
        : [...target.slice(0, overIndex), task, ...target.slice(overIndex)];
    generation.current++;
    setColumns({
      ...columns,
      [activeContainer]: source.filter((item) => item.id !== task.id),
      [overContainer]: next,
    });
    setSaving(true);
    try {
      const response = await fetch(location.pathname, {
        method: "POST",
        headers: { "X-Board": "move" },
        body: [overContainer, ...next.map((item) => item.id)].join(","),
      });
      if (!response.ok) throw new Error("Save refused");
      setStatus("Zapisano układ. Status zadania bez zmian.");
    } catch {
      setColumns(columns);
      setStatus("Nie udało się zapisać układu.");
    } finally {
      setSaving(false);
    }
  }
  const sync = useEffectEvent(async (manual: boolean) => {
    if (saving || dragging.current || (!manual && document.hidden)) return;
    const tick = ++generation.current;
    try {
      const response = await fetch(location.pathname);
      if (!response.ok) throw new Error("Board unavailable");
      const grid = new DOMParser()
        .parseFromString(await response.text(), "text/html")
        .querySelector(".grid");
      if (tick !== generation.current) return;
      if (!grid) {
        location.reload();
        return;
      }
      setColumns(snapshot(grid));
      setStatus(manual ? "Odświeżono" : "");
    } catch {
      setStatus("Brak połączenia. Spróbuję za chwilę.");
    }
  });
  useEffect(() => {
    const refresh = document.querySelector<HTMLButtonElement>(".action")!;
    const manual = () => void sync(true);
    const timer = setInterval(() => void sync(false), 30_000);
    refresh.addEventListener("click", manual);
    return () => {
      clearInterval(timer);
      refresh.removeEventListener("click", manual);
    };
  }, []);
  return (
    <>
      <Kanban
        value={columns}
        onDragging={(active) => {
          generation.current++;
          dragging.current = active;
        }}
        onMove={(event) => void move(event)}
      >
        <KanbanBoard>
          {Object.entries(columns).map(([value, tasks]) => (
            <TaskColumn
              key={value}
              value={value}
              titles={titles}
              tasks={tasks}
              saving={saving}
              move={(event) => void move(event)}
            />
          ))}
        </KanbanBoard>
        <KanbanOverlay>
          {(id) => {
            const task = Object.values(columns)
              .flat()
              .find((item) => item.id === id);
            return task ? (
              <article className="overlay">
                <span>{task.label}</span>
                <h3>{task.title}</h3>
                <p>{task.date}</p>
              </article>
            ) : null;
          }}
        </KanbanOverlay>
      </Kanban>
      <output aria-live="polite">{status}</output>
    </>
  );
}
export function mountBoard(grid: Element) {
  const initial = snapshot(grid);
  const titles = [...grid.querySelectorAll("h2")].map((el) => el.firstChild?.textContent ?? "");
  grid.className = "board";
  createRoot(grid).render(<TaskBoard initial={initial} titles={titles} />);
}

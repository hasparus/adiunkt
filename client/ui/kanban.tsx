"use client";
import type {
  CollisionDetection,
  DragEndEvent,
  DropAnimation,
  UniqueIdentifier,
  DraggableAttributes,
  DraggableSyntheticListeners,
} from "@dnd-kit/core";

import { useRender } from "@base-ui/react/use-render";
import {
  DndContext,
  useDroppable,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  defaultDropAnimationSideEffects,
} from "@dnd-kit/core";
import {
  defaultAnimateLayoutChanges,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
  type AnimateLayoutChanges,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const measuringConfig = {
  droppable: { strategy: MeasuringStrategy.Always },
};

const dropTarget: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args);

const pointerActivationConstraint = { distance: 10 };

const animateLayoutChanges: AnimateLayoutChanges = (args) =>
  defaultAnimateLayoutChanges({ ...args, wasDragging: true });

const dropAnimationConfig: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({
    styles: { active: { opacity: "0.4" } },
  }),
};

const KanbanContext = createContext<UniqueIdentifier | null>(null);
const ItemContext = createContext<{
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners;
} | null>(null);
export interface KanbanMoveEvent {
  activeContainer: string;
  activeIndex: number;
  overContainer: string;
  overIndex: number;
}
export function Kanban<T extends { id: string }>({
  value,
  children,
  onMove,
  onDragging,
}: {
  value: Record<string, T[]>;
  children: ReactNode;
  onMove: (event: KanbanMoveEvent) => void;
  onDragging: (busy: boolean) => void;
}) {
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: pointerActivationConstraint }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const findContainer = (id: UniqueIdentifier) =>
    Object.keys(value).find((key) => key === id || value[key]?.some((item) => item.id === id));
  function reset() {
    setActiveId(null);
    onDragging(false);
  }
  function handleDragEnd({ active, over }: DragEndEvent) {
    reset();
    if (!over || active.id === over.id) return;
    const activeContainer = findContainer(active.id);
    const overContainer = findContainer(over.id);
    if (!activeContainer || !overContainer) return;
    const source = value[activeContainer];
    const target = value[overContainer];
    if (!source || !target) return;
    const activeIndex = source.findIndex((item) => item.id === active.id);
    const overIndex =
      over.id === overContainer ? target.length : target.findIndex((item) => item.id === over.id);
    if (activeIndex >= 0 && overIndex >= 0)
      onMove({ activeContainer, activeIndex, overContainer, overIndex });
  }
  return (
    <KanbanContext value={activeId}>
      <DndContext
        sensors={sensors}
        collisionDetection={dropTarget}
        measuring={measuringConfig}
        onDragStart={({ active }) => {
          setActiveId(active.id);
          onDragging(true);
        }}
        onDragEnd={handleDragEnd}
        onDragCancel={reset}
      >
        {children}
      </DndContext>
    </KanbanContext>
  );
}
export function KanbanBoard({ children }: { children: ReactNode }) {
  return (
    <div data-slot="kanban-board" className="grid">
      {children}
    </div>
  );
}
export function KanbanColumn({ value, children }: { value: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: value });
  return (
    <section ref={setNodeRef} data-slot="kanban-column" data-value={value} data-over={isOver}>
      {children}
    </section>
  );
}
export function KanbanColumnContent({ items, children }: { items: string[]; children: ReactNode }) {
  return (
    <SortableContext items={items} strategy={verticalListSortingStrategy}>
      <div className="lane" data-slot="kanban-column-content">
        {children}
      </div>
    </SortableContext>
  );
}
export function KanbanItem({
  value,
  disabled,
  children,
}: {
  value: string;
  disabled: boolean;
  children: ReactNode;
}) {
  const { setNodeRef, transform, transition, attributes, listeners, isDragging } = useSortable({
    id: value,
    disabled,
    animateLayoutChanges,
  });
  const style = { transition, transform: CSS.Transform.toString(transform) };
  const handle = useMemo(() => ({ attributes, listeners }), [attributes, listeners]);
  return (
    <ItemContext value={handle}>
      <div
        data-slot="kanban-item"
        data-value={value}
        data-dragging={isDragging}
        ref={setNodeRef}
        style={style}
      >
        {children}
      </div>
    </ItemContext>
  );
}
export function KanbanItemHandle({ children, label }: { children: ReactNode; label: string }) {
  const handle = useContext(ItemContext);
  return useRender({
    defaultTagName: "div",
    props: {
      ...handle?.attributes,
      ...handle?.listeners,
      "aria-label": label,
      className: "handle",
      children,
    },
  });
}
export function KanbanOverlay({ children }: { children: (id: UniqueIdentifier) => ReactNode }) {
  const activeId = useContext(KanbanContext);
  return createPortal(
    <DragOverlay
      dropAnimation={
        matchMedia("(prefers-reduced-motion: reduce)").matches ? null : dropAnimationConfig
      }
    >
      {activeId === null ? null : children(activeId)}
    </DragOverlay>,
    document.body,
  );
}

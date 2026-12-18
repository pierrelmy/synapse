import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isStatus, statusLabels, statuses, type Status } from "../../api/planning";
import { AnimatedNumber } from "../../ui/AnimatedNumber";

export type KanbanCard = { id: string; title: string; status: Status; metadata: ReactNode };

type Gesture = {
  card: KanbanCard;
  pointerId: number;
  originX: number;
  originY: number;
  x: number;
  y: number;
  bounds: DOMRect;
  dragging: boolean;
};

const dragThreshold = 7;
const scrollMargin = 44;

function edgeScroll(position: number, start: number, end: number) {
  if (position < start || position > end) return 0;
  if (position < start + scrollMargin) return -Math.ceil((start + scrollMargin - position) / 4);
  if (position > end - scrollMargin) return Math.ceil((position - end + scrollMargin) / 4);
  return 0;
}

function targetColumn(board: HTMLElement, x: number, y: number) {
  const element = document.elementFromPoint(x, y);
  const column = element?.closest<HTMLElement>("[data-kanban-column]");
  const status = column?.dataset.kanbanColumn;
  return column && board.contains(column) && isStatus(status) ? status : undefined;
}

function CardContent({ card }: { card: KanbanCard }) {
  return <>
    <span className="planning-entry-title">{card.title}</span>
    <span className="planning-metadata">{card.metadata}</span>
  </>;
}

export function PlanningKanban({ cards, label, pending, statusIcon, onMove, details }: {
  cards: KanbanCard[];
  label: string;
  pending: boolean;
  statusIcon: (status: Status) => ReactNode;
  onMove: (card: KanbanCard, status: Status) => void;
  details: (id: string, close: () => void) => ReactNode;
}) {
  const board = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const frame = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const [selectedId, selectCard] = useState<string>();
  const [drag, setDrag] = useState<{ card: KanbanCard; left: number; top: number; width: number; over?: Status }>();

  function endGesture() {
    gesture.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    setDrag(undefined);
  }

  useEffect(() => {
    function cancelDrag(event: KeyboardEvent) {
      if (event.key !== "Escape" || !gesture.current?.dragging) return;
      event.preventDefault();
      endGesture();
    }
    window.addEventListener("keydown", cancelDrag);
    return () => {
      window.removeEventListener("keydown", cancelDrag);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, []);

  function updateDrag() {
    const active = gesture.current;
    const root = board.current;
    if (!active?.dragging || !root) return;

    const bounds = root.getBoundingClientRect();
    const scrollX = edgeScroll(active.x, Math.max(0, bounds.left), Math.min(window.innerWidth, bounds.right));
    const scrollY = edgeScroll(active.y, 0, window.innerHeight);
    if (scrollX && root.scrollWidth > root.clientWidth) root.scrollLeft += scrollX;
    if (scrollY) window.scrollBy(0, scrollY);

    const over = targetColumn(root, active.x, active.y);
    const left = active.bounds.left + active.x - active.originX;
    const top = active.bounds.top + active.y - active.originY;
    setDrag(previous => (
      previous?.over === over && previous?.left === left && previous.top === top
        ? previous
        : { card: active.card, left, top, width: active.bounds.width, over }
    ));
    frame.current = requestAnimationFrame(updateDrag);
  }

  function startGesture(event: PointerEvent<HTMLButtonElement>, card: KanbanCard) {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick.current = false;
    if (pending || gesture.current) return;
    const { clientX, clientY, pointerId, currentTarget } = event;
    gesture.current = {
      card, pointerId, originX: clientX, originY: clientY, x: clientX, y: clientY,
      bounds: currentTarget.getBoundingClientRect(), dragging: false,
    };
    currentTarget.setPointerCapture(pointerId);
  }

  function moveGesture(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointerId) return;
    active.x = event.clientX;
    active.y = event.clientY;
    if (active.dragging || Math.hypot(active.x - active.originX, active.y - active.originY) < dragThreshold) return;
    active.dragging = true;
    suppressClick.current = true;
    updateDrag();
  }

  function finishGesture(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointerId) return;
    const over = active.dragging && board.current ? targetColumn(board.current, event.clientX, event.clientY) : undefined;
    endGesture();
    if (over && over !== active.card.status) onMove(active.card, over);
  }

  function cancelGesture(event: PointerEvent<HTMLDivElement>) {
    if (gesture.current?.pointerId !== event.pointerId) return;
    endGesture();
  }

  return <>
    <div ref={board} className="planning-board" aria-label={label} data-dragging={Boolean(drag)}
      onPointerMove={moveGesture} onPointerUp={finishGesture}
      onPointerCancel={cancelGesture} onLostPointerCapture={cancelGesture}>
      {statuses.map(status => {
        const column = cards.filter(card => card.status === status);
        return (
          <section className="planning-column" key={status} data-kanban-column={status}
            data-over={drag?.over === status && drag.card.status !== status}
            aria-labelledby={`column-${status}`}>
            <header>
              <h3 id={`column-${status}`}>{statusIcon(status)}{statusLabels[status]}</h3>
              <span className="planning-count"><AnimatedNumber value={column.length} /></span>
            </header>
            {column.length ? <ul>{column.map(card => (
              <li key={card.id}>
                <button type="button" className="planning-kanban-card" aria-haspopup="dialog"
                  data-drag-source={drag?.card.id === card.id} id={`kanban-card-${card.id}`}
                  onPointerDown={event => startGesture(event, card)}
                  onClick={event => {
                    if (event.detail !== 0 && suppressClick.current) return;
                    event.currentTarget.focus({ preventScroll: true });
                    selectCard(card.id);
                  }}>
                  <CardContent card={card} />
                </button>
              </li>
            ))}</ul> : <p className="quiet-text">Aucun élément</p>}
          </section>
        );
      })}
    </div>
    {drag && createPortal(
      <div className="planning-kanban-card planning-kanban-preview" aria-hidden="true"
        style={{ left: drag.left, top: drag.top, width: drag.width }}>
        <CardContent card={drag.card} />
      </div>,
      document.body,
    )}
    {selectedId && details(selectedId, () => selectCard(undefined))}
  </>;
}

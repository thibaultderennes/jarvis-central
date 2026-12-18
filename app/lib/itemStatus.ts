// Pure item-status helpers. Client components import from here, never from lib/data.ts (which reaches the database).
/** Open = still to be worked on. Done and cancelled items are closed: out of every count, deadline and load. */
export const isOpen = (i: { status: string }) => i.status === "todo" || i.status === "doing";
export const isClosed = (i: { status: string }) => !isOpen(i);

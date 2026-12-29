export type SessionItem = {
  key: string;
  label?: string;
};

export function filterSessions(sessions: SessionItem[], filter: string, pinned: string[]) {
  const query = filter.trim().toLowerCase();
  const visible = sessions
    .filter((session) =>
      !query ||
      session.key.toLowerCase().includes(query) ||
      session.label?.toLowerCase().includes(query)
    )
    .sort((a, b) => Number(pinned.includes(b.key)) - Number(pinned.includes(a.key)));

  const emptyMessage = sessions.length === 0 ? "No sessions loaded" : "No matching sessions";
  return { visible, emptyMessage: visible.length === 0 ? emptyMessage : null };
}

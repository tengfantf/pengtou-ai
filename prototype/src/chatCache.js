// One instance per DesktopSession. Keep recent transcripts only, never grants,
// tools, read cursors, or the rest of an IM sync response.
function recentPages(limit) {
  const pages = new Map();
  return {
    get: (id) => pages.get(id),
    put(id, page) {
      pages.delete(id);
      pages.set(id, page);
      if (pages.size > limit) pages.delete(pages.keys().next().value);
    },
    remove: (id) => pages.delete(id),
    retain(ids) {
      for (const id of pages.keys()) if (!ids.has(id)) pages.delete(id);
    },
  };
}

export function initialChats(v, profile) {
  const seed = v.chatSeed;
  if (!seed || v.locked || v.signedOut || !profile || seed.active !== profile.id ||
      seed.active !== v.active || seed.space !== v.space || seed.loginId !== v.loginId ||
      (seed.tenant ?? null) !== (profile.tenant ?? null)) return null;
  return seed;
}

export function createChatCache(seed) {
  const cache = { rooms: recentPages(20), twins: recentPages(12), pairs: recentPages(1) };
  const visible = new Set(seed?.lists?.rooms.map(roomKey));
  for (const page of (seed?.rooms ?? []).slice().reverse()) {
    const key = JSON.stringify(page.channel);
    if (visible.has(key)) cache.rooms.put(key, {
      lines: page.lines, targetNames: new Map(page.targetNames),
    });
  }
  for (const page of (seed?.twins ?? []).slice().reverse())
    cache.twins.put(page.id, { lines: page.lines });
  if (seed?.pair) cache.pairs.put(seed.pair.room, seed.pair);
  return cache;
}

// A group's peer can change as members join and leave.
export function roomKey(room) {
  return JSON.stringify([room.id, !!room.grouped, room.grouped ? null : room.peer]);
}

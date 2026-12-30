// Turns the game's values into words.
export const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const plain = (id) => String(id ?? "").replace(/^minecraft:/, "").replace(/_/g, " ");
export const upper = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** The game's day has 24000 parts and starts at six in the morning. */
export function gameTime(t) {
  const m = Math.floor((((t ?? 0) + 6000) % 24000) * 0.06), h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
export const DIMENSIONS = { overworld: "the Overworld", the_nether: "the Nether", the_end: "the End" };
export const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/**
 * JSON codec for the WebSocket transport.
 *
 * Electron IPC uses structured clone, so service results carry `Date`, `Map`,
 * `Set`, and typed-array values that plain JSON would silently flatten. Those
 * values are wrapped as `{ $t: <tag>, v: <payload> }`; plain objects that
 * already own a `$t` key are escaped with the `obj` tag.
 */
const TAG = "$t";

type Tagged = { [TAG]: string; v?: unknown };

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

function pack(value: unknown): unknown {
  if (value === undefined) return { [TAG]: "undefined" };
  if (typeof value === "bigint") return { [TAG]: "bigint", v: value.toString() };
  if (typeof value === "number" && !Number.isFinite(value)) {
    return { [TAG]: "number", v: String(value) };
  }
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(pack);
  if (value instanceof Date) return { [TAG]: "date", v: pack(value.getTime()) };
  if (value instanceof Map) {
    return { [TAG]: "map", v: [...value].map(([k, v]) => [pack(k), pack(v)]) };
  }
  if (value instanceof Set) return { [TAG]: "set", v: [...value].map(pack) };
  if (value instanceof ArrayBuffer) {
    return { [TAG]: "buffer", v: toBase64(new Uint8Array(value)) };
  }
  if (ArrayBuffer.isView(value)) {
    return {
      [TAG]: "bytes",
      v: toBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)),
    };
  }
  if (value instanceof Error) return { [TAG]: "error", v: value.message };

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = pack(entry);
  }
  return TAG in out ? { [TAG]: "obj", v: out } : out;
}

function unpackEntries(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, unpack(entry)]));
}

function unpackTagged({ [TAG]: tag, v }: Tagged): unknown {
  switch (tag) {
    case "undefined":
      return undefined;
    case "bigint":
      return BigInt(v as string);
    case "number":
      return Number(v);
    case "date":
      return new Date(unpack(v) as number);
    case "map":
      return new Map((v as [unknown, unknown][]).map(([k, e]) => [unpack(k), unpack(e)]));
    case "set":
      return new Set((v as unknown[]).map(unpack));
    case "buffer":
      return fromBase64(v as string).buffer;
    case "bytes":
      return fromBase64(v as string);
    case "error":
      return new Error(v as string);
    case "obj":
      return unpackEntries(v as object);
    default:
      throw new Error(`Unknown wire tag: ${tag}`);
  }
}

function unpack(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(unpack);
  if (TAG in value) return unpackTagged(value as Tagged);
  return unpackEntries(value);
}

export function encodeWire(value: unknown): string {
  return JSON.stringify(pack(value));
}

export function decodeWire(text: string): unknown {
  return unpack(JSON.parse(text));
}

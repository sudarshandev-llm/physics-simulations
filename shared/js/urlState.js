/**
 * urlState.js — Encode/decode simulation parameters and view toggles in the URL query string.
 *
 * API:
 *   encodeStateToQuery(values, schema) -> string (without leading '?')
 *   decodeStateFromURL(schema, search = window.location.search) -> object
 *   syncURLState(values, schema) -> void
 *   copyShareURL(values, schema) -> Promise<{ url: string, copied: boolean }>
 */

export function encodeStateToQuery(values, schema) {
  const params = new URLSearchParams();
  for (const key of Object.keys(schema)) {
    const def = schema[key];
    const val = values[key];
    if (val === undefined || val === null) continue;
    if (def.type === 'boolean') {
      params.set(key, val ? '1' : '0');
    } else if (def.type === 'number') {
      const precision = def.precision ?? 3;
      params.set(key, String(Number(Number(val).toFixed(precision))));
    } else if (def.type === 'json') {
      const serialized = JSON.stringify(val);
      if (def.default === undefined || serialized !== JSON.stringify(def.default)) {
        params.set(key, serialized);
      }
    } else {
      params.set(key, String(val));
    }
  }
  return params.toString();
}

export function decodeStateFromURL(schema, search = window.location.search) {
  const params = new URLSearchParams(search);
  const result = {};

  for (const key of Object.keys(schema)) {
    const def = schema[key];
    let val = def.type === 'json' && def.default !== undefined
      ? JSON.parse(JSON.stringify(def.default))
      : def.default;

    if (params.has(key)) {
      const raw = params.get(key);
      if (def.type === 'number') {
        const parsed = parseFloat(raw);
        if (Number.isFinite(parsed)) {
          const min = def.min ?? -Infinity;
          const max = def.max ?? Infinity;
          val = Math.min(max, Math.max(min, parsed));
        }
      } else if (def.type === 'boolean') {
        val = raw === '1' || raw === 'true';
      } else if (def.type === 'json') {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            val = parsed;
          }
        } catch {
          // Keep default if URL JSON is malformed
        }
      } else if (def.type === 'string') {
        if (!def.allowed || def.allowed.includes(raw)) {
          val = raw;
        }
      }
    }

    result[key] = val;
  }

  return result;
}

export function syncURLState(values, schema) {
  let query = encodeStateToQuery(values, schema);
  try {
    const curDebug = new URLSearchParams(window.location.search).get('debug');
    if (curDebug) {
      query = query ? `${query}&debug=${encodeURIComponent(curDebug)}` : `debug=${encodeURIComponent(curDebug)}`;
    }
    const nextUrl = query ? `${window.location.pathname}?${query}` : window.location.pathname;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // Ignore in restricted sandboxed contexts
  }
}

export async function copyShareURL(values, schema) {
  const query = encodeStateToQuery(values, schema);
  const url = `${window.location.origin}${window.location.pathname}${query ? '?' + query : ''}`;
  syncURLState(values, schema);

  let copied = false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      copied = false;
    }
  }

  if (!copied) {
    try {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch {
      copied = false;
    }
  }

  return { url, copied };
}

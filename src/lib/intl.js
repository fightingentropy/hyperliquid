// Intl formatters that are built once and reused. Building one takes far longer
// than using it, and tables here format hundreds of cells per render.
const FORMATTERS = new Map();
// Far more than the option sets in this app; only a guard against unbounded growth.
const MAX_FORMATTERS = 100;

function cached(Type, locale, options, zoneOffset) {
  const key = JSON.stringify([Type.name, locale, options, zoneOffset]);
  let formatter = FORMATTERS.get(key);

  if (!formatter) {
    if (FORMATTERS.size >= MAX_FORMATTERS) {
      FORMATTERS.clear();
    }
    formatter = new Type(locale, options);
    FORMATTERS.set(key, formatter);
  }

  return formatter;
}

// `locale` is a language tag, or undefined for the reader's own.
export function formatNumber(value, locale, options) {
  return cached(Intl.NumberFormat, locale, options).format(value);
}

// Local date and time text. A formatter keeps the time zone it was built in, so
// the zone offset is part of the key and a zone change shows at once.
export function formatDate(timestamp, locale, options) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? "Invalid Date"
    : cached(Intl.DateTimeFormat, locale, options, date.getTimezoneOffset()).format(date);
}

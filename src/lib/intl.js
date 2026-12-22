// Intl formatters that are built once and reused. Building one takes far longer
// than using it, and tables here format hundreds of cells per render.
const FORMATTERS = new Map();
// Far more than the option sets in this app; only a guard against unbounded growth.
const MAX_FORMATTERS = 100;

function cached(Type, locale, options, zoneOffsets) {
  const key = JSON.stringify([Type.name, locale, options, zoneOffsets]);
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
// the zone's offsets are part of the key and a zone change shows at once. Zones
// can share the offset of one date but not of another, as London and Reykjavik
// do in winter, so January and July count too.
export function formatDate(timestamp, locale, options) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return "Invalid Date";
  }

  const year = date.getFullYear();
  const zoneOffsets = [date, new Date(year, 0), new Date(year, 6)].map((day) => day.getTimezoneOffset());
  return cached(Intl.DateTimeFormat, locale, options, zoneOffsets).format(date);
}

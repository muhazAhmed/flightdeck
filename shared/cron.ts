/**
 * Cron expressions: parsing one, deciding whether a minute matches it, and saying when it next
 * fires.
 *
 * Shared rather than server-only because both halves need the same answer from the same code: the
 * ticker asks "is it now?", and the editor asks "when next?" to show it under the field. A second
 * implementation in the client would eventually disagree with the one that actually runs.
 *
 * Hand-written rather than a dependency (CLAUDE.md rule 7). The grammar below is the whole of what
 * a person types into a five-field cron, it is about sixty lines, and it is pure — which is what
 * makes "at 09:00 on weekdays" something a test can assert rather than something you wait a day to
 * find out.
 */

/** The five fields, each as the set of values that match. */
export interface CronFields {
  minute: Set<number>;
  hour: Set<number>;
  dayOfMonth: Set<number>;
  month: Set<number>;
  dayOfWeek: Set<number>;
  /** Both day fields restricted means "either", not "both" — see `dayMatches`. */
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
}

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

interface FieldSpec {
  name: string;
  min: number;
  max: number;
  names?: string[];
  /** The offset a name maps to: months start at 1, days of the week at 0. */
  nameBase?: number;
}

const FIELDS: FieldSpec[] = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of the month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: MONTH_NAMES, nameBase: 1 },
  { name: 'day of the week', min: 0, max: 7, names: DAY_NAMES, nameBase: 0 }
];

/**
 * Parse a five-field expression.
 *
 * Supports what people actually write: a star, a number, a range `a-b`, either of those with a
 * step after a slash, comma-separated lists of any of them, and three-letter month and day names.
 * Not supported, on purpose, because they are rare enough that accepting them half-working would
 * be worse than refusing them: `@daily` and friends, `L`, `W`, `#`, and seconds as a sixth field.
 */
export function parseCron(expression: string | undefined | null): { fields: CronFields } | { problem: string } {
  const parts = (expression ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { problem: 'A schedule needs a cron expression.' };
  if (parts.length !== 5) {
    return {
      problem: `A cron expression has five fields — minute, hour, day of the month, month, day of the week — and this has ${parts.length}.`
    };
  }

  const sets: Set<number>[] = [];
  for (let i = 0; i < FIELDS.length; i += 1) {
    const spec = FIELDS[i] as FieldSpec;
    const values = parseField(parts[i] as string, spec);
    if (!values) return { problem: `"${parts[i]}" is not a ${spec.name} this understands.` };
    sets.push(values);
  }

  // Sunday is both 0 and 7 in every cron anyone has used; store one of them.
  const dayOfWeek = new Set([...(sets[4] as Set<number>)].map((value) => (value === 7 ? 0 : value)));

  return {
    fields: {
      minute: sets[0] as Set<number>,
      hour: sets[1] as Set<number>,
      dayOfMonth: sets[2] as Set<number>,
      month: sets[3] as Set<number>,
      dayOfWeek,
      dayOfMonthRestricted: (parts[2] as string) !== '*',
      dayOfWeekRestricted: (parts[4] as string) !== '*'
    }
  };
}

function parseField(text: string, spec: FieldSpec): Set<number> | null {
  const values = new Set<number>();
  for (const piece of text.split(',')) {
    if (!piece) return null;
    const [range, stepText] = piece.split('/');
    if (range === undefined || piece.split('/').length > 2) return null;

    let step = 1;
    if (stepText !== undefined) {
      step = Number(stepText);
      if (!Number.isInteger(step) || step < 1) return null;
    }

    let from: number;
    let to: number;
    if (range === '*') {
      from = spec.min;
      to = spec.max;
    } else {
      const ends = range.split('-');
      if (ends.length > 2) return null;
      const start = toNumber(ends[0] as string, spec);
      if (start === null) return null;
      from = start;
      if (ends.length === 2) {
        const end = toNumber(ends[1] as string, spec);
        if (end === null) return null;
        to = end;
      } else {
        // `5/15` is a start with a step, the same as `5-59/15`; a bare `5` is just itself.
        to = stepText === undefined ? start : spec.max;
      }
    }
    if (from > to) return null;
    for (let value = from; value <= to; value += step) values.add(value);
  }
  return values.size > 0 ? values : null;
}

function toNumber(text: string, spec: FieldSpec): number | null {
  const named = spec.names?.indexOf(text) ?? -1;
  if (named >= 0) return named + (spec.nameBase ?? 0);
  const value = Number(text);
  if (!Number.isInteger(value) || value < spec.min || value > spec.max) return null;
  return value;
}

/**
 * Whether a date's day matches.
 *
 * When both day fields are restricted, cron matches either of them rather than both — so
 * `0 9 1 * mon` is "the first of the month, and every Monday", not "Mondays that are the first".
 * It is a surprising rule, it is the one every other cron implements, and a tool that quietly
 * disagreed with the crontab people already know would be worse than a surprising rule.
 */
function dayMatches(fields: CronFields, date: Date): boolean {
  if (!fields.month.has(date.getMonth() + 1)) return false;
  const dom = fields.dayOfMonth.has(date.getDate());
  const dow = fields.dayOfWeek.has(date.getDay());
  if (fields.dayOfMonthRestricted && fields.dayOfWeekRestricted) return dom || dow;
  return dom && dow;
}

/** Whether this exact minute is one the expression fires on. Local time: so is the user. */
export function cronMatches(fields: CronFields, date: Date): boolean {
  return fields.minute.has(date.getMinutes()) && fields.hour.has(date.getHours()) && dayMatches(fields, date);
}

/**
 * The next few times it fires, from `after` exclusive.
 *
 * Walks forward a minute at a time, skipping a whole day whenever the day cannot match, so an
 * expression like `0 3 1 1 *` costs a few hundred checks rather than half a million. A year is the
 * limit: anything that does not fire within one is something the editor should say nothing about.
 */
export function nextCronTimes(fields: CronFields, after: Date, count = 3): Date[] {
  const times: Date[] = [];
  const cursor = new Date(after.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  const limit = new Date(after.getTime());
  limit.setFullYear(limit.getFullYear() + 1);

  while (times.length < count && cursor <= limit) {
    if (!dayMatches(fields, cursor)) {
      cursor.setHours(24, 0, 0, 0);
      continue;
    }
    if (fields.hour.has(cursor.getHours()) && fields.minute.has(cursor.getMinutes())) {
      times.push(new Date(cursor.getTime()));
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return times;
}

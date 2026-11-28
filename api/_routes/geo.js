/**
 * Where is this person, roughly?
 *
 * The browser's GPS is the good answer, but people decline the permission or
 * have location services off. Vercel already resolves the request IP to a city
 * at the edge and passes it in headers, so the fallback needs no third-party
 * lookup, no API key, and nothing leaves the request.
 *
 * City-level only, deliberately. This is here to show "Islamabad, PK" next to a
 * shift, not to track anyone's street.
 */
import { ok, methodNotAllowed, requireUser, readBody, badRequest } from '../_lib/http.js';
import { db, audit } from '../_lib/db.js';
import { cityPosition } from '../_lib/cities.js';

function header(req, name) {
  const value = req.headers[name];
  if (!value) return null;
  const decoded = Array.isArray(value) ? value[0] : value;
  try {
    // Vercel percent-encodes non-ASCII city names.
    return decodeURIComponent(decoded);
  } catch {
    return decoded;
  }
}

/** The edge's city-level position for this request, or null (e.g. locally). */
export function edgePosition(req) {
  const city = header(req, 'x-vercel-ip-city');
  const country = header(req, 'x-vercel-ip-country');
  const lat = Number(header(req, 'x-vercel-ip-latitude'));
  const lng = Number(header(req, 'x-vercel-ip-longitude'));
  if (!city || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { city, country, lat, lng, label: country ? `${city}, ${country}` : city };
}

export async function locate(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  // ---- Save a browser-provided (GPS) position ----------------------------
  if (req.method === 'POST') {
    const body = await readBody(req);
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return badRequest(res, 'A latitude and longitude are required.');
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return badRequest(res, 'That is not a real coordinate.');
    }

    const sql = db();
    await sql`
      UPDATE employees
         SET lat = ${lat}, lng = ${lng},
             city_location = COALESCE(${body.cityLocation || null}, city_location),
             country       = COALESCE(${body.country || null}, country),
             country_code  = COALESCE(${body.countryCode || null}, country_code),
             updated_at = now()
       WHERE id = ${user.sub}`;

    return ok(res, { saved: true, lat, lng });
  }

  // ---- Read the edge's view of this request ------------------------------
  const city = header(req, 'x-vercel-ip-city');
  const country = header(req, 'x-vercel-ip-country');
  const region = header(req, 'x-vercel-ip-country-region');
  const lat = Number(header(req, 'x-vercel-ip-latitude'));
  const lng = Number(header(req, 'x-vercel-ip-longitude'));

  const resolved = Boolean(city) && Number.isFinite(lat) && Number.isFinite(lng);

  if (resolved) {
    // Everyone is on the team map by default. Someone who declined GPS still
    // gets a city-level pin, but never overwrites a GPS position already saved.
    await db()`
      UPDATE employees
         SET lat = ${lat}, lng = ${lng},
             country_code = COALESCE(country_code, ${country || null}),
             updated_at = now()
       WHERE id = ${user.sub} AND lat IS NULL`.catch(() => {});

    return ok(res, {
      source: 'ip',
      city,
      region,
      country,
      countryCode: country,
      label: country ? `${city}, ${country}` : city,
      lat,
      lng,
    });
  }

  // Locally there are no edge headers. Fall back to whatever the employee has
  // on file rather than guessing.
  const sql = db();
  const [row] = await sql`
    SELECT city_location, country, country_code, lat, lng
      FROM employees WHERE id = ${user.sub}`;

  if (row?.lat != null && row?.lng != null) {
    return ok(res, {
      source: 'profile',
      city: row.city_location,
      country: row.country,
      countryCode: row.country_code,
      label: row.city_location,
      lat: row.lat,
      lng: row.lng,
    });
  }

  return ok(res, {
    source: 'unknown',
    label: row?.city_location || null,
    city: row?.city_location || null,
    lat: null,
    lng: null,
  });
}

/**
 * Everyone's last known position, for the executive map.
 * Grouped by country so "how many in Pakistan" is answered without counting pins.
 */
export async function teamMap(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res, 'finance');
  if (!user) return;

  const sql = db();
  const { loadSettings } = await import('../_lib/db.js');
  const { todayIn, zonedClock } = await import('../_lib/time.js');
  const { schedule } = await loadSettings();
  const today = todayIn(schedule.timezone);

  const people = await sql`
    SELECT id, emp_code, name, role_title, classification, avatar_color,
           city_location, country, country_code, lat, lng,
           (SELECT extract(epoch from a.updated_at)::bigint
              FROM employee_avatars a WHERE a.employee_id = employees.id) AS avatar_version
      FROM employees
     WHERE is_active = TRUE AND is_activated = TRUE
       AND (role = 'employee' OR pin_hash IS NOT NULL)
     ORDER BY name`;

  const entries = await sql`
    SELECT employee_id, clock_in, clock_out, break_open_at, paid_hours,
           city_location, lat, lng, connection
      FROM time_entries
     WHERE work_date = ${today} AND entry_type = 'shift'`;

  // Last position anyone's shift ever recorded, for people with nothing today
  // and nothing on their profile.
  const lastSeen = new Map((await sql`
    SELECT DISTINCT ON (employee_id) employee_id, lat, lng
      FROM time_entries
     WHERE lat IS NOT NULL AND lng IS NOT NULL
     ORDER BY employee_id, clock_in DESC NULLS LAST`).map((r) => [r.employee_id, r]));

  const byEmployee = new Map();
  for (const e of entries) {
    const list = byEmployee.get(e.employee_id) || [];
    list.push(e);
    byEmployee.set(e.employee_id, list);
  }

  const members = people.map((p) => {
    const list = byEmployee.get(p.id) || [];
    const open = list.find((e) => e.clock_in && !e.clock_out);
    const done = list.filter((e) => e.clock_out);

    // Everyone is listed. Most precise first: today's clock-in, the stored
    // profile position, the last shift that had one, then their city's centre.
    const live = open || done[done.length - 1];
    const city = live?.city_location || p.city_location || null;
    const pos = (live?.lat != null && { lat: live.lat, lng: live.lng })
      || (p.lat != null && { lat: p.lat, lng: p.lng })
      || lastSeen.get(p.id)
      || cityPosition(city) || cityPosition(p.city_location);

    return {
      employeeId: p.id,
      name: p.name,
      empCode: p.emp_code,
      roleTitle: p.role_title,
      avatarColor: p.avatar_color,
      avatarVersion: p.avatar_version || null,
      city,
      country: p.country || cityPosition(city)?.country || null,
      countryCode: p.country_code || null,
      lat: pos?.lat ?? null,
      lng: pos?.lng ?? null,
      status: open ? (open.break_open_at ? 'on_break' : 'clocked_in')
        : done.length ? 'completed' : 'off',
      hoursToday: Math.round(list.reduce((s, e) => s + Number(e.paid_hours || 0), 0) * 100) / 100,
      since: open ? zonedClock(open.clock_in, schedule.timezone) : null,
      connection: live?.connection || null,
    };
  });

  // Group by country for the "how many in Pakistan" question.
  const byCountry = new Map();
  for (const m of members) {
    const key = m.country || m.countryCode
      || (m.city ? m.city.split(',').pop().trim() : 'Unknown');
    const bucket = byCountry.get(key) || { country: key, total: 0, working: 0, members: [] };
    bucket.total += 1;
    if (m.status === 'clocked_in' || m.status === 'on_break') bucket.working += 1;
    bucket.members.push(m.name);
    byCountry.set(key, bucket);
  }

  return ok(res, {
    date: today,
    timezone: schedule.timezone,
    members,
    countries: [...byCountry.values()].sort((a, b) => b.total - a.total),
    counts: {
      total: members.length,
      working: members.filter((m) => m.status === 'clocked_in').length,
      onBreak: members.filter((m) => m.status === 'on_break').length,
      done: members.filter((m) => m.status === 'completed').length,
      located: members.filter((m) => m.lat != null).length,
    },
  });
}

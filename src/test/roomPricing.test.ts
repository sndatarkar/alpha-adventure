import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gstAmount } from "../lib/tripCost";

// Runs the real migrations in an in-memory Postgres. Never touches a hosted database.
const TREK = "00000000-0000-4000-8000-000000000001";
const DEPARTURE = "00000000-0000-4000-8000-000000000002";
const USER = "00000000-0000-4000-8000-000000000003";
const SUPABASE_STUB = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create schema storage; create schema extensions;
  create extension if not exists pgcrypto with schema extensions;
  create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}',
    email_confirmed_at timestamptz, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create function auth.role() returns text language sql stable as $$ select null::text $$;
  create table storage.buckets(id text primary key, name text, public boolean);
  create table storage.objects(id uuid primary key, bucket_id text, name text);`;

let db: PGlite;
const room = (id: string, name: string, sleeps: number, selling: number | null, discounted: number | null = null) => ({ id, name, sleeps, selling, discounted });
const ROOMS = [room("quad-1", "Quad sharing", 4, 50000), room("double", "Double sharing", 2, 150000, 120000), room("dorm", "Dorm bed", 8, null)];

const setCost = (cost: unknown) => db.query("update treks set trip_cost = $1 where id = $2", [JSON.stringify(cost), TREK]);
async function price(quantities: Record<string, unknown>, adults: number) {
  const { rows } = await db.query<{ p: Record<string, unknown> }>(
    "select price_booking($1, $2, $3, 0, '[]'::jsonb, null, $4::jsonb) as p",
    [TREK, DEPARTURE, adults, JSON.stringify({ quantities })]);
  return rows[0].p;
}

beforeAll(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_STUB);
  for (const file of readdirSync("supabase/migrations").sort()) {
    // 0007 spells "event trigger" with an underscore, which plain Postgres rejects.
    const sql = readFileSync(`supabase/migrations/${file}`, "utf8").replace("create event_trigger trg_", "create event trigger trg_");
    try { await db.exec(sql); }
    catch (error) { throw new Error(`${file}: ${(error as Error).message}`); }
  }
  await db.exec(`
    insert into auth.users(id, email) values ('${USER}', 'guest@example.test') on conflict do nothing;
    insert into treks(id, slug, title, status, base_price) values ('${TREK}', 'room-test', 'Room test', 'published', 200000);
    insert into trek_departures(id, trek_id, start_date, capacity) values ('${DEPARTURE}', '${TREK}', current_date + 30, 20);`);
}, 60000);
afterAll(() => db?.close());

describe("price_booking with an admin's own sharing options", () => {
  it("charges each option on top of the trek price and stores its name", async () => {
    await setCost({ rooms: ROOMS });
    expect(await price({ "quad-1": 4, double: 2, dorm: 0 }, 6)).toMatchObject({
      room_lines: [
        { sharing: "quad-1", label: "Quad sharing", quantity: 4, rate: 50000 },
        { sharing: "double", label: "Double sharing", quantity: 2, rate: 120000 },
      ],
      room_total: 440000, room_pricing: "add_on", grand_total: 1640000,
    });
  });

  it("ignores old three-type rates once options are saved", async () => {
    await setCost({ rooms: ROOMS, rates: { double: { selling: 1, discounted: null } } });
    expect(await price({ double: 1 }, 1)).toMatchObject({ room_total: 120000 });
  });

  it.each([
    ["an unpriced option", { dorm: 1 }, "no longer available"],
    ["an option that was removed", { double: 1, gone: 1 }, "no longer available"],
    ["too few travellers", { double: 1 }, "every traveller"],
    ["a negative count", { double: 3, "quad-1": -1 }, "Invalid room-sharing quantity"],
    ["a fractional count", { double: 1.5 }, "Invalid room-sharing quantity"],
    ["a text count", { double: "2" }, "Invalid room-sharing quantity"],
  ])("refuses %s", async (_name, quantities, message) => {
    await setCost({ rooms: ROOMS });
    await expect(price(quantities, 2)).rejects.toThrow(message);
  });

  it("prices a trek without its own options exactly as before", async () => {
    const rate = (selling: number) => ({ selling, discounted: null });
    await setCost({ rates: { triple: rate(0), double: rate(150000), single: rate(400000) } });
    expect(await price({ triple: 3, double: 2, single: 0 }, 5)).toMatchObject({
      room_lines: [{ sharing: "triple", quantity: 3, rate: 0 }, { sharing: "double", quantity: 2, rate: 150000 }],
      grand_total: 1300000,
    });
  });
});

it("keeps pricing functions closed to browsers", async () => {
  for (const fn of ["price_booking(uuid,uuid,integer,integer,jsonb,uuid,jsonb)", "finalize_booking(uuid,bigint)", "room_line_prices(jsonb)"]) {
    const { rows } = await db.query(`select has_function_privilege('anon', '${fn}', 'execute') as anon,
      has_function_privilege('authenticated', '${fn}', 'execute') as signed_in, has_function_privilege('service_role', '${fn}', 'execute') as server`);
    expect(rows[0]).toEqual({ anon: false, signed_in: false, server: true });
  }
});

describe("finalize_booking with an admin's own sharing options", () => {
  async function draft() {
    await setCost({ rooms: ROOMS });
    const priced = await price({ "quad-1": 2 }, 2);
    const selection = { quantities: { "quad-1": 2 }, lines: priced.room_lines, pricing: priced.room_pricing };
    const { rows } = await db.query<{ id: string }>(
      `insert into bookings(user_id, trek_id, departure_id, status, adults, children, price_adult, price_child, subtotal, grand_total, trek_title, departure_date, contact_name, room_selection)
       values ($1, $2, $3, 'pending_auth', 2, 0, 200000, 200000, $4, $4, 'Room test', current_date + 30, 'Test', $5) returning id`,
      [USER, TREK, DEPARTURE, priced.grand_total, JSON.stringify(selection)]);
    return { id: rows[0].id, total: priced.grand_total };
  }

  it("reserves at the same total the guest was shown", async () => {
    const { id, total } = await draft();
    const { rows } = await db.query<{ status: string; grand_total: number }>("select * from finalize_booking($1, $2)", [id, total]);
    expect(rows[0]).toMatchObject({ status: "pending_payment", grand_total: 500000 });
  });

  it("still books when an option was only renamed, keeping the name the guest saw", async () => {
    const { id } = await draft();
    await setCost({ rooms: [{ ...ROOMS[0], name: "Four-bed room" }] });
    const { rows } = await db.query<{ status: string; room_selection: { lines: { label: string }[] } }>("select * from finalize_booking($1)", [id]);
    expect(rows[0].status).toBe("pending_payment");
    expect(rows[0].room_selection.lines[0].label).toBe("Quad sharing");
  });

  it("still books a draft made before the trek's options were first saved", async () => {
    const { id } = await draft();
    await db.query("update bookings set room_selection = room_selection #- '{lines,0,label}' where id = $1", [id]);
    const { rows } = await db.query<{ status: string }>("select * from finalize_booking($1)", [id]);
    expect(rows[0].status).toBe("pending_payment");
  });

  it("refuses to charge if the option's price changed meanwhile", async () => {
    const { id } = await draft();
    await setCost({ rooms: [{ ...ROOMS[0], selling: 60000 }] });
    await expect(db.query("select finalize_booking($1)", [id])).rejects.toThrow("Room-sharing price changed");
  });
});

it("saving a trek's options round-trips them", async () => {
  const cost = { rooms: ROOMS, notes: "", selection: { mode: "manual", rule: "lowest", room: "quad-1" } };
  await db.query("select save_trek_trip_cost('room-test', $1::jsonb, '[]'::jsonb)", [JSON.stringify(cost)]);
  const { rows } = await db.query<{ trip_cost: unknown }>("select trip_cost from treks where id = $1", [TREK]);
  expect(rows[0].trip_cost).toEqual(cost);
});

describe("GST on everything except boarding", () => {
  const priceWithout = async () => (await db.query<{ p: Record<string, unknown> }>(
    "select price_booking($1, $2, 1, 0, '[]'::jsonb, null, null::jsonb) as p", [TREK, DEPARTURE])).rows[0].p;

  it("is charged on the trek and discounted room price together", async () => {
    await setCost({ rooms: ROOMS, gst_percent: 5 });
    expect(await price({ double: 2 }, 2)).toMatchObject({ subtotal: 640000, tax_amount: 32000, grand_total: 672000 });
  });

  it("applies without a room selection, and is zero without a rate", async () => {
    await setCost({ gst_percent: 5 });
    expect(await priceWithout()).toMatchObject({ subtotal: 200000, tax_amount: 10000, grand_total: 210000 });
    await setCost({});
    expect(await priceWithout()).toMatchObject({ tax_amount: 0, grand_total: 200000 });
  });

  it.each([[1799900, 5], [1000, 5], [199950, 2.5], [1234567, 18], [333333, 12.25]])("matches checkout for %i paise at %d%%", async (base, percent) => {
    await db.query("update treks set base_price = $1 where id = $2", [base, TREK]);
    await setCost({ gst_percent: percent });
    const priced = await priceWithout();
    await db.query("update treks set base_price = 200000 where id = $1", [TREK]);
    expect(priced.tax_amount).toBe(gstAmount(base, percent));
  });

  it("is stored when the booking is reserved", async () => {
    await setCost({ gst_percent: 5 });
    const { rows } = await db.query<{ id: string }>(
      `insert into bookings(user_id, trek_id, departure_id, status, adults, children, grand_total, trek_title, departure_date, contact_name)
       values ($1, $2, $3, 'pending_auth', 1, 0, 210000, 'Room test', current_date + 30, 'Test') returning id`, [USER, TREK, DEPARTURE]);
    const done = await db.query("select * from finalize_booking($1, 210000)", [rows[0].id]);
    expect(done.rows[0]).toMatchObject({ subtotal: 200000, tax_amount: 10000, grand_total: 210000 });
  });

  it("is charged on trek, rooms and add-ons but never on boarding, quoted or reserved", async () => {
    await setCost({ rooms: ROOMS, gst_percent: 5 });
    const boarding = (await db.query<{ id: string }>(
      "insert into trek_boarding_locations(trek_id, name, price) values ($1, 'Nagpur', 100000) returning id", [TREK])).rows[0].id;
    const addon = (await db.query<{ id: string }>(
      "insert into trek_addons(trek_id, name, price) values ($1, 'Tent', 30000) returning id", [TREK])).rows[0].id;
    const { rows } = await db.query<{ p: Record<string, unknown> }>(
      "select price_booking($1, $2, 2, 0, $3::jsonb, $4, $5::jsonb) as p",
      [TREK, DEPARTURE, JSON.stringify([{ addon_id: addon, quantity: 2 }]), boarding, JSON.stringify({ quantities: { double: 2 } })]);
    // Taxable: 2 x (2000 trek + 1200 room + 300 add-on) = 7000. Boarding 2 x 1000 is added untaxed.
    expect(rows[0].p).toMatchObject({ boarding_total: 200000, addons_total: 60000, subtotal: 900000, tax_amount: 35000, grand_total: 935000 });

    const draft = await db.query<{ id: string }>(
      `insert into bookings(user_id, trek_id, departure_id, status, adults, children, grand_total, trek_title, departure_date, contact_name, boarding_location_id)
       values ($1, $2, $3, 'pending_auth', 1, 0, 310000, 'Room test', current_date + 30, 'Test', $4) returning id`, [USER, TREK, DEPARTURE, boarding]);
    const done = await db.query("select * from finalize_booking($1, 310000)", [draft.rows[0].id]);
    expect(done.rows[0]).toMatchObject({ boarding_total: 100000, subtotal: 300000, tax_amount: 10000, grand_total: 310000 });
  });

  it("keeps the renamed pricing function closed to browsers", async () => {
    const { rows } = await db.query(`select has_function_privilege('anon', oid, 'execute') as anon,
      has_function_privilege('authenticated', oid, 'execute') as signed_in from pg_proc where proname = 'price_booking_before_tax'`);
    expect(rows).toEqual([{ anon: false, signed_in: false }]);
  });
});

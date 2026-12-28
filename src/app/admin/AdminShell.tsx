"use client";

import { notifyError, useFormError } from "@/lib/formErrors";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import {
  LayoutDashboard, CalendarRange, Inbox, Mountain, Package, FileText, Image as ImageIcon,
  Users, Star, CreditCard, RotateCcw, Banknote, Settings as Cog, Mail, ShieldCheck,
  Search, Bell, ChevronRight, Plus, Filter, MoreHorizontal, TrendingUp, TrendingDown, Ticket,
  X, Check, Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { trekAboutHtml, trekAboutStyles } from "@/lib/trekAbout";
import { readTrekHighlight } from "@/lib/trekHighlights";
import { saveGoogleReviewSettings } from "./saveGoogleReviewSettings";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton, SkeletonGroup } from "@/components/ui/skeleton";
// recharts is heavy and only the Dashboard tab uses it - split it out of the
// shell bundle. ssr:false because ResponsiveContainer has no width on the
// server anyway; the placeholder reserves the chart's height (no layout shift).
const ChartSkeletonTall = () => <Skeleton className="h-[250px] w-full" />;
const ChartSkeleton = () => <Skeleton className="h-[220px] w-full" />;
const RevenueArea = dynamic(() => import("./Charts").then((m) => m.RevenueArea), { ssr: false, loading: ChartSkeletonTall });
const StatusDonut = dynamic(() => import("./Charts").then((m) => m.StatusDonut), { ssr: false, loading: ChartSkeleton });
const TopTreksBar = dynamic(() => import("./Charts").then((m) => m.TopTreksBar), { ssr: false, loading: ChartSkeleton });
import GalleryPage, { seedGallery, type GalleryImage } from "./GalleryPage";
import type { AdminData } from "./data";
import { createDeparture } from "./actions";
import { deleteTour } from "./tours/actions";
import { deletePost } from "./posts/actions";
import { deleteTrek, getTrekDetail, type TrekDetail } from "./treks/actions";
import { deleteGalleryAlbum } from "./gallery/actions";
import { deleteTestimonial } from "./testimonials/actions";
import { updateDeparture, deleteDeparture } from "./actions";
import { cancelBooking, getBookingDetail, type BookingDetail } from "./bookings/actions";
import { updateLeadStatus, replyToLead } from "./leads/actions";

/* ─────────────────────────── types ─────────────────────────── */
type Booking = { id?: string; ref: string; customer: string; trek: string; date: string; pax: number; amount: number; status: string; manager?: string; paid?: number; balance?: number; balanceDue?: string };
type Trek = { title: string; region: string; difficulty: string; price: number; departures: number; status: string };
type Departure = { trek: string; start: string; end: string; capacity: number; booked: number; status: string };
type MenuItem = { label: string; onClick: () => void | Promise<unknown>; tone?: "danger" };
type ModalType = "booking" | "departure" | "trek";
type DeparturePayload = {
  trek_id: string; start_date: string; end_date: string; start_time: string;
  capacity: string; price_override: string; status: string;
};
type AdminActions = {
  go: (next: string) => void;
  notify: (msg: string, ok?: boolean) => void;
  addBooking: (b: Omit<Booking, "ref">) => void;
  addTrek: (t: Trek) => void;
  saveDeparture: (d: DeparturePayload) => Promise<{ ok: boolean; error?: string }>;
  trekOptions: AdminData["trekOptions"];
  exportCsv: () => void;
  openModal: React.Dispatch<React.SetStateAction<{ type: ModalType } | null>>;
  bookings: Booking[];
  setBookings: React.Dispatch<React.SetStateAction<Booking[]>>;
  gallery: GalleryImage[];
  setGallery: React.Dispatch<React.SetStateAction<GalleryImage[]>>;
  treks: Trek[];
  setTreks: React.Dispatch<React.SetStateAction<Trek[]>>;
  departures: Departure[];
  setDepartures: React.Dispatch<React.SetStateAction<Departure[]>>;
  search: string;
  setSearch: React.Dispatch<React.SetStateAction<string>>;
  notifs: { id: number; text: string; when: string }[];
  setNotifs: React.Dispatch<React.SetStateAction<{ id: number; text: string; when: string }[]>>;
  // Real Supabase-backed, read-only slices (kept separate from the editable
  // mock state above, which the add-modals mutate locally).
  kpis: AdminData["kpis"];
  googleReviews: AdminData["googleReviews"];
  charts: AdminData["charts"];
  leads: AdminData["leadRows"];
  customers: AdminData["customerRows"];
  payments: AdminData["paymentRows"];
  tours: AdminData["tourRows"];
  posts: AdminData["postRows"];
  trekCatalog: AdminData["trekRows"];
  galleryAlbums: AdminData["galleryRows"];
  testimonials: AdminData["testimonialRows"];
  departureRows: AdminData["departureRows"];
};

/* ─────────────────────────── nav ─────────────────────────── */
const NAV = [
  { key: "overview", label: "Overview", icon: LayoutDashboard, items: [{ key: "dashboard", label: "Dashboard" }] },
  { key: "bookings", label: "Bookings", icon: Ticket, items: [
    { key: "all-bookings", label: "All Bookings" },
    { key: "travel-coins", label: "Travel Coins", href: "/admin/travel-coins" },
    { key: "departures", label: "Departures" }, { key: "leads", label: "Leads" },
  ] },
  { key: "catalog", label: "Catalog", icon: Package, items: [
    { key: "treks", label: "Treks" }, { key: "tours", label: "Tours" }, { key: "content", label: "Blog" }, { key: "gallery", label: "Gallery" },
    { key: "shop", label: "Shop", href: "/admin/shop" },
  ] },
  { key: "customers", label: "Customers", icon: Users, items: [
    { key: "all-customers", label: "All Customers" }, { key: "reviews", label: "Testimonials" },
    { key: "cust-reviews", label: "Reviews", href: "/admin/reviews" },
  ] },
  { key: "finance", label: "Finance", icon: Banknote, items: [
    { key: "payments", label: "Payments" }, { key: "refunds", label: "Refunds" }, { key: "payouts", label: "Payouts" },
  ] },
  { key: "settings", label: "Settings", icon: Cog, items: [
    { key: "s-general", label: "General" }, { key: "s-email", label: "Email" }, { key: "s-payments", label: "Payments" }, { key: "s-team", label: "Team" },
    { key: "team-members", label: "Account Managers", href: "/admin/team" },
  ] },
] as const;

const PAGE_ICON: Record<string, any> = {
  "travel-coins": Banknote, departures: CalendarRange, leads: Inbox, treks: Mountain, tours: Package, content: FileText,
  gallery: ImageIcon, reviews: Star, refunds: RotateCcw, payouts: Banknote, "s-email": Mail, "s-team": ShieldCheck,
};

/* ─────────────────────────── mock data ─────────────────────────── */
const rupee = (n: number) => "₹" + n.toLocaleString("en-IN");
// Treks are not DB-backed yet (no price column) — catalog CRUD is a later phase.
const TREKS: Trek[] = [
  { title: "Harishchandragad Trek", region: "Sahyadri", difficulty: "moderate", price: 1299, departures: 6, status: "published" },
  { title: "Kalsubai Peak Trek", region: "Sahyadri", difficulty: "beginner", price: 799, departures: 8, status: "published" },
  { title: "Seven Sisters Hill Trek", region: "Sahyadri", difficulty: "moderate", price: 1199, departures: 4, status: "published" },
  { title: "Spiti Valley", region: "Himalayan", difficulty: "difficult", price: 25999, departures: 2, status: "published" },
  { title: "Rajgad Fort Trek", region: "Sahyadri", difficulty: "beginner", price: 899, departures: 0, status: "draft" },
];
const NOTIFS = [
  { id: 1, text: "New booking AA-9F2P (Sneha Kulkarni)", when: "2m" },
  { id: 2, text: "Payment captured AA-7C1X ₹51,998", when: "1h" },
  { id: 3, text: "Kalsubai departure 12 Oct is full", when: "3h" },
];

const badgeFor = (s: string): "success" | "warning" | "danger" | "neutral" | "brand" => (
  ["confirmed", "completed", "deposit_paid", "paid", "captured", "published", "open", "scheduled", "replied"].includes(s) ? "success"
    : ["pending_payment", "pending_auth", "pending", "new", "draft"].includes(s) ? "warning"
    : ["cancelled", "refunded", "failed", "expired", "full"].includes(s) ? "danger" : "neutral"
);
const label = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const S = ({ s }: { s: string }) => <Badge variant={badgeFor(s)}>{label(s)}</Badge>;
const genRef = (used: string[]) => {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let ref = "";
  do {
    ref = "AA-" + Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  } while (used.some((r) => r === ref));
  return ref;
};

/* ─────────────────────────── shell ─────────────────────────── */
export default function AdminShell({ data, children }: { data: AdminData; children?: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [section, setSection] = useState(children ? "bookings" : "overview");
  const [item, setItem] = useState(children ? "travel-coins" : "dashboard");
  // Seed editable state from real data (falls back to mock if a slice is empty
  // only for treks, which isn't DB-backed yet).
  const [bookings, setBookings] = useState<Booking[]>(data.bookingRows);
  const [gallery, setGallery] = useState<GalleryImage[]>(seedGallery());
  const [treks, setTreks] = useState<Trek[]>(TREKS);
  const [departures, setDepartures] = useState<Departure[]>(data.departureRows);
  // Server actions revalidate /admin and stream fresh props; re-seed the
  // editable copies so a cancelled booking/edited date shows without reload.
  useEffect(() => setBookings(data.bookingRows), [data.bookingRows]);
  useEffect(() => setDepartures(data.departureRows), [data.departureRows]);
  const [notifs, setNotifs] = useState(NOTIFS);
  const [bellOpen, setBellOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<null | { type: ModalType }>(null);
  const [toast, setToast] = useState<string | null>(null);
  const active = NAV.find((n) => n.key === section)!;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = (msg: string, ok = true) => {
    if (!ok) { notifyError(msg); return; }
    setToast(msg);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 3000);
  };

  const addBooking = (b: Omit<Booking, "ref">) => {
    const ref = genRef(bookings.map((x) => x.ref));
    setBookings((prev) => [{ ref, ...b }, ...prev]);
    notify(`Booking ${ref} created`);
  };
  const addTrek = (t: Trek) => {
    setTreks((prev) => [t, ...prev]);
    notify(`Trek “${t.title}” added`);
  };
  // Persists a new date to Supabase, then reflects it in the local table.
  const saveDeparture = async (p: DeparturePayload) => {
    const r = await createDeparture(p);
    if (r.ok) {
      const title = data.trekOptions.find((t) => t.id === p.trek_id)?.title ?? "Trek";
      notify(`Date added to ${title}`);
    }
    return r;
  };

  const exportCsv = () => {
    const head = "Payment ID,Booking,Method,Amount,Date,Status";
    const lines = data.paymentRows.map((p) => [p.id, p.ref, p.method, p.amount, p.when, p.status].join(","));
    const blob = new Blob([[head, ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "payments.csv";
    a.click();
    URL.revokeObjectURL(url);
    notify("payments.csv exported");
  };

  const actions: AdminActions = {
    go: (next: string) => { setSection(NAV.find((n) => n.items.some((i) => i.key === next))?.key ?? section); setItem(next); },
    notify,
    addBooking,
    addTrek,
    saveDeparture,
    trekOptions: data.trekOptions,
    exportCsv,
    openModal: setModal,
    bookings,
    setBookings,
    gallery,
    setGallery,
    treks,
    setTreks,
    departures,
    setDepartures,
    search,
    setSearch,
    notifs,
    setNotifs,
    kpis: data.kpis,
    googleReviews: data.googleReviews,
    charts: data.charts,
    leads: data.leadRows,
    customers: data.customerRows,
    payments: data.paymentRows,
    tours: data.tourRows,
    posts: data.postRows,
    trekCatalog: data.trekRows,
    galleryAlbums: data.galleryRows,
    testimonials: data.testimonialRows,
    departureRows: data.departureRows,
  };

  return (
    <div className="flex min-h-screen bg-page text-ink">
      {/* level 1 — icon rail */}
      <nav className="sticky top-0 flex h-dvh w-16 shrink-0 flex-col items-center gap-1 self-start overflow-y-auto border-r border-line bg-ink py-4">
        <div className="mb-3 grid h-10 w-10 shrink-0 place-items-center rounded-xl2 bg-primary text-white">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M3 20L9 8l4 7 2-3 6 8z" fill="#fff" /></svg>
        </div>
        {NAV.map((n) => {
          const Icon = n.icon;
          const on = section === n.key;
          return (
            <button key={n.key} title={n.label}
              onClick={() => { setSection(n.key); setItem(n.items[0].key); }}
              className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl2 transition-colors",
                on ? "bg-white/15 text-white" : "text-white/50 hover:bg-white/10 hover:text-white")}>
              <Icon size={20} />
            </button>
          );
        })}
      </nav>

      {/* level 2 — secondary nav */}
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col self-start border-r border-line bg-white sm:flex">
        <div className="flex h-16 shrink-0 items-center px-5 text-lg font-bold">{active.label}</div>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3">
          {active.items.map((it) => {
            const on = item === it.key;
            const Icon = PAGE_ICON[it.key];
            return (
              <button key={it.key} onClick={() => (it.key === "travel-coins" && pathname === "/admin/travel-coins" ? setItem(it.key) : "href" in it ? router.push(it.href) : setItem(it.key))}
                className={cn("flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                  on ? "bg-primary/10 text-primary" : "text-gray-600 hover:bg-slate-100")}>
                {Icon ? <Icon size={16} /> : <span className="h-1.5 w-1.5 rounded-full bg-current opacity-40" />}
                {it.label}
                {on && <ChevronRight size={15} className="ml-auto" />}
              </button>
            );
          })}
        </div>
        <div className="shrink-0 border-t border-line p-3">
          <div className="flex items-center gap-2 rounded-lg px-2 py-2">
            <div className="grid h-8 w-8 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary">SA</div>
            <div className="min-w-0"><div className="truncate text-sm font-semibold">Shubham</div><div className="truncate text-xs text-gray-400">Owner</div></div>
          </div>
        </div>
      </aside>

      {/* main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-line bg-white px-5">
          <div className="relative flex min-w-0 max-w-md flex-1 items-center rounded-lg border border-line bg-slate-50 focus-within:border-primary focus-within:bg-white">
            <Search size={16} className="ml-3 text-gray-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") actions.go("all-bookings"); }}
              placeholder="Search bookings, treks, customers…"
              className="min-w-0 w-full bg-transparent px-2.5 py-2 text-sm text-ink outline-none" />
          </div>
          <div className="relative">
            <button onClick={() => setBellOpen((v) => !v)} className={cn("relative grid h-9 w-9 place-items-center rounded-lg text-gray-500 hover:bg-slate-100", bellOpen && "bg-slate-100")}>
              <Bell size={18} />
              {notifs.length > 0 && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-primary" />}
            </button>
            {bellOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setBellOpen(false)} />
                <div className="absolute right-0 top-11 z-20 w-80 rounded-xl border border-line bg-white p-2 shadow-xl">
                  <div className="flex items-center justify-between px-2 py-1.5">
                    <span className="text-sm font-bold">Notifications</span>
                    <button onClick={() => { setNotifs([]); notify("All notifications cleared"); }}
                      className="text-xs font-medium text-primary hover:underline">Clear all</button>
                  </div>
                  {notifs.length === 0 ? (
                    <p className="px-2 py-6 text-center text-sm text-gray-400">No new notifications.</p>
                  ) : notifs.map((n) => (
                    <button key={n.id} onClick={() => { setNotifs((prev) => prev.filter((x) => x.id !== n.id)); setBellOpen(false); notify(`Marked read: ${n.text}`); }}
                      className="block w-full rounded-lg px-2 py-2.5 text-left hover:bg-slate-50">
                      <div className="text-sm text-ink">{n.text}</div>
                      <div className="mt-0.5 text-xs text-gray-400">{n.when} ago</div>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <Button size="sm" aria-label="New booking" onClick={() => setModal({ type: "booking" })}><Plus size={16} /><span className="hidden sm:inline">New booking</span></Button>
        </header>

        <main className="flex-1 p-3 sm:p-6">
          {item === "travel-coins" ? children : <Page actions={actions} item={item} />}
        </main>
      </div>

      {modal && <EntityModal type={modal.type} treks={actions.treks} trekOptions={actions.trekOptions} onSave={modal.type === "booking" ? actions.addBooking : modal.type === "trek" ? actions.addTrek : actions.saveDeparture} onClose={() => setModal(null)} />}
      {toast && (
        <div role="status" className="fixed bottom-6 right-6 z-[60] flex items-center gap-2 rounded-xl border border-line bg-ink px-4 py-3 text-sm font-medium text-white shadow-xl">
          <Check size={16} className="text-green-400" /> {toast}
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────── pages ─────────────────────────── */
function Page({ item, actions }: { item: string; actions: AdminActions }) {
  switch (item) {
    case "dashboard": return <Overview actions={actions} />;
    case "all-bookings": return <BookingsPage actions={actions} />;
    case "departures": return <DeparturesPage actions={actions} />;
    case "leads": return <LeadsPage actions={actions} />;
    case "treks": return <TreksPage actions={actions} />;
    case "tours": return <ToursPage actions={actions} />;
    case "content": return <PostsPage actions={actions} />;
    case "gallery": return <GalleryAlbumsPage actions={actions} />;
    case "all-customers": return <CustomersPage actions={actions} />;
    case "reviews": return <TestimonialsPage actions={actions} />;
    case "payments": return <PaymentsPage actions={actions} />;
    case "s-general": return <SettingsGeneral notify={actions.notify} googleReviews={actions.googleReviews} />;
    case "s-email": return <SettingsEmail />;
    default: return <Stub title={label(item.replace(/^s-/, ""))} notify={actions.notify} />;
  }
}

export function PageHead({ title, sub, action }: { title: string; sub?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-6 flex items-end justify-between gap-4">
      <div><h1 className="text-2xl font-bold">{title}</h1>{sub && <p className="mt-1 text-sm text-gray-500">{sub}</p>}</div>
      {action}
    </div>
  );
}
function Kpi({ label, value, delta, up = true, icon: Icon }: any) {
  return (
    <Card><CardContent className="p-4">
      <div className="text-sm text-gray-500">{label}</div>
      <div className="mt-2 flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-primary/10 text-primary"><Icon size={22} /></span>
        <div className="text-2xl font-bold">{value}</div>
      </div>
      {delta && <div className={cn("mt-1 flex items-center gap-1 text-xs font-medium", up ? "text-green-600" : "text-red-500")}>
        {up ? <TrendingUp size={13} /> : <TrendingDown size={13} />} {delta} vs last month</div>}
    </CardContent></Card>
  );
}

const monthLabel = new Date().toLocaleDateString("en-IN", { month: "short" });

function Overview({ actions }: { actions: AdminActions }) {
  const { kpis, charts } = actions;
  return (
    <div>
      <PageHead title="Dashboard" sub="Snapshot of bookings, revenue and departures." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={`Revenue (${monthLabel})`} value={rupee(kpis.revenueMonth)} icon={Banknote} />
        <Kpi label="Bookings" value={String(kpis.bookings)} icon={Ticket} />
        <Kpi label="Upcoming departures" value={String(kpis.upcomingDepartures)} icon={CalendarRange} />
        <Kpi label="New customers" value={String(kpis.newCustomers)} icon={Users} />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Revenue analytics</CardTitle></CardHeader>
          <CardContent className="pt-0"><RevenueArea sixMonth={charts.revenue} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Bookings by status</CardTitle></CardHeader>
          <CardContent className="pt-0"><StatusDonut data={charts.status} /></CardContent>
        </Card>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Top treks by bookings</CardTitle></CardHeader>
          <CardContent className="pt-0"><TopTreksBar data={charts.topTreks} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Upcoming departures</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {actions.departures.slice(0, 4).map((d: Departure, i: number) => (
              <div key={i} className="flex items-center justify-between text-sm">
                <div><div className="font-medium">{d.trek}</div><div className="text-xs text-gray-400">{d.start}</div></div>
                <span className="text-xs font-semibold text-gray-500">{d.booked}/{d.capacity}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Recent bookings</CardTitle>
          <Button variant="ghost" size="sm" onClick={() => actions.go("all-bookings")}>View all</Button>
        </CardHeader>
        <CardContent className="p-0"><BookingsTable rows={actions.bookings.slice(0, 5)} /></CardContent>
      </Card>
    </div>
  );
}

export function Toolbar({
  tabs, tab, onTab, query, onQuery, filtersOpen, onToggleFilters, activeFilters = 0, children,
}: {
  tabs: { key: string; label: string }[];
  tab: string;
  onTab: (key: string) => void;
  query: string;
  onQuery: (value: string) => void;
  filtersOpen: boolean;
  onToggleFilters: () => void;
  activeFilters?: number;
  children?: React.ReactNode;
}) {
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex max-w-full flex-wrap gap-1 rounded-lg border border-line bg-white p-1">
          {tabs.map((t) => (
            <button key={t.key} aria-pressed={tab === t.key} onClick={() => onTab(t.key)} className={cn("rounded-md px-3 py-1.5 text-sm font-medium", tab === t.key ? "bg-primary text-white" : "text-gray-500 hover:text-ink")}>{t.label}</button>
          ))}
        </div>
        <button aria-expanded={filtersOpen} onClick={onToggleFilters} className={cn("flex items-center gap-1.5 rounded-lg border bg-white px-3 py-2 text-sm", filtersOpen ? "border-primary text-primary" : "border-line text-gray-500 hover:text-ink")}>
          <Filter size={15} /> Filters
          {activeFilters > 0 && <span className="grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-white">{activeFilters}</span>}
        </button>
        <div className="relative w-full sm:ml-auto sm:w-56">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input type="search" aria-label="Search records" value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search…"
            className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm text-ink outline-none focus:border-primary" />
        </div>
      </div>
      {filtersOpen && <div className="mb-4 rounded-lg border border-line bg-white p-4">{children}</div>}
    </>
  );
}

function RowMenu({ options }: { options: MenuItem[] }) {
  const [busy, setBusy] = useState(false);
  if (!options.length) return null;
  // Spinner + disabled trigger while the chosen action runs, so a row can't
  // fire a second delete/cancel before the first settles.
  const run = async (o: MenuItem) => {
    setBusy(true);
    try { await o.onClick(); } finally { setBusy(false); }
  };
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger disabled={busy} aria-busy={busy}
        className="grid h-7 w-7 place-items-center rounded-md text-gray-400 hover:bg-slate-100 hover:text-ink active:scale-95 disabled:cursor-wait" aria-label="Row actions">
        {busy ? <Loader2 size={16} className="animate-spin text-primary" /> : <MoreHorizontal size={16} />}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} collisionPadding={8} hideWhenDetached
          className="z-40 min-w-40 rounded-lg border border-line bg-white py-1 shadow-xl">
          {options.map((o) => (
            <DropdownMenu.Item key={o.label} onSelect={() => run(o)}
              className={cn("cursor-pointer px-3 py-2 text-sm outline-none data-[highlighted]:bg-slate-100", o.tone === "danger" ? "text-red-600" : "text-ink")}>
              {o.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function BookingsTable({ rows, rowMenu }: { rows: Booking[]; rowMenu?: (b: Booking) => MenuItem[] }) {
  return (
    <Table>
      <TableHeader><TableRow className="hover:bg-transparent">
        <TableHead>Ref</TableHead><TableHead>Customer</TableHead><TableHead>Trek</TableHead><TableHead>Departure</TableHead>
        <TableHead>Pax</TableHead><TableHead>Amount</TableHead><TableHead>Paid</TableHead><TableHead>Balance</TableHead><TableHead>Manager</TableHead><TableHead>Status</TableHead>
        {rowMenu && <TableHead></TableHead>}
      </TableRow></TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow className="hover:bg-transparent">
            <TableCell colSpan={rowMenu ? 11 : 10} className="py-10 text-center text-gray-400">No bookings match your filters.</TableCell>
          </TableRow>
        ) : rows.map((b) => (
          <TableRow key={b.ref}>
            <TableCell className="font-mono text-xs text-gray-500">{b.ref}</TableCell>
            <TableCell className="font-medium text-ink">{b.customer}</TableCell>
            <TableCell>{b.trek}</TableCell>
            <TableCell>{b.date}</TableCell>
            <TableCell>{b.pax}</TableCell>
            <TableCell className="font-semibold text-ink">{rupee(b.amount)}</TableCell>
            <TableCell>{rupee(b.paid ?? 0)}</TableCell>
            <TableCell>{b.balance ? <>{rupee(b.balance)}<span className="block text-xs text-gray-400">by {b.balanceDue}</span></> : "—"}</TableCell>
            <TableCell className="text-gray-500">{b.manager ?? "—"}</TableCell>
            <TableCell><S s={b.status} /></TableCell>
            {rowMenu && <TableCell className="text-right">{<RowMenu options={rowMenu(b)} />}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

const BOOKING_TABS = [
  { key: "all", label: "All" },
  { key: "confirmed", label: "Confirmed" },
  { key: "deposit_paid", label: "Deposit paid" },
  { key: "pending_payment", label: "Pending" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
];
const BOOKING_TAB_STATUS: Record<string, string> = {
  all: "", confirmed: "confirmed", deposit_paid: "deposit_paid", pending_payment: "pending_payment", completed: "completed", cancelled: "cancelled",
};
export const selectCls = "rounded-lg border border-line bg-slate-50 px-3 py-2 text-sm text-ink outline-none focus:border-primary focus:bg-white";
const PAGE_SIZE = 4;

function BookingsPage({ actions }: { actions: AdminActions }) {
  const [tab, setTab] = useState("all");
  const [trek, setTrek] = useState("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(0);

  const { bookings, setSearch, notify, openModal } = actions;
  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<BookingDetail | null>(null);

  const reqId = useRef(0);
  const openDetail = async (b: Booking) => {
    if (!b.id) { notify("This booking isn't saved yet.", false); return; }
    const id = ++reqId.current;
    setDetail(null); setDetailOpen(true);
    const r = await getBookingDetail(b.id).catch(() => ({ ok: false as const, error: "Could not load the booking." }));
    if (id !== reqId.current) return; // a newer open superseded this one
    if (r.ok) setDetail(r.detail);
    else { setDetailOpen(false); notify(r.error, false); }
  };
  // Deferred so typing stays instant while the table re-filters.
  const query = useDeferredValue(actions.search);
  const trekOptions: string[] = [...new Set(bookings.map((b: Booking) => b.trek))];
  const status = BOOKING_TAB_STATUS[tab];
  const q = query.trim().toLowerCase();
  const rows = bookings.filter((b: Booking) =>
    (!status || b.status === status) &&
    (trek === "all" || b.trek === trek) &&
    (!q || [b.ref, b.customer, b.trek, b.date].join(" ").toLowerCase().includes(q)),
  );
  const maxPage = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1);
  const safePage = Math.min(page, maxPage);
  const pageRows = rows.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  const clearFilters = () => { setTab("all"); setTrek("all"); setSearch(""); setPage(0); };

  const rowMenu = (b: Booking): MenuItem[] => [
    { label: "View booking", onClick: () => openDetail(b) },
    ...(b.status !== "cancelled" && b.id ? [{
      label: "Cancel booking", tone: "danger" as const,
      onClick: async () => {
        if (!confirm(`Cancel booking ${b.ref}?`)) return;
        const r = await cancelBooking(b.id!);
        notify(r.ok ? `${b.ref} cancelled` : r.error, r.ok);
      },
    }] : []),
  ];

  return (
    <div>
      <PageHead title="Bookings" sub="Every booking across all treks." action={<Button size="sm" onClick={() => openModal({ type: "booking" })}><Plus size={16} /> Add booking</Button>} />
      <Toolbar
        tabs={BOOKING_TABS}
        tab={tab}
        onTab={(k) => { setTab(k); setPage(0); }}
        query={query}
        onQuery={(v) => { setSearch(v); setPage(0); }}
        filtersOpen={filtersOpen}
        onToggleFilters={() => setFiltersOpen((v) => !v)}
        activeFilters={trek === "all" ? 0 : 1}
      >
        <div className="flex flex-wrap items-end gap-4">
          <label className="grid gap-1.5">
            <span className="text-xs font-medium text-gray-500">Trek</span>
            <select className={selectCls} value={trek} onChange={(e) => { setTrek(e.target.value); setPage(0); }}>
              <option value="all">All treks</option>
              {trekOptions.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <button onClick={clearFilters} className="rounded-lg border border-line px-3 py-2 text-sm font-medium text-gray-500 hover:bg-slate-100">Clear filters</button>
        </div>
      </Toolbar>
      <Card><CardContent className="p-0"><BookingsTable rows={pageRows} rowMenu={rowMenu} /></CardContent></Card>
      <div className="mt-4 flex items-center justify-between text-sm text-gray-500">
        <span>{rows.length === 0 ? `Showing 0 of ${bookings.length}` : `Showing ${safePage * PAGE_SIZE + 1}–${Math.min((safePage + 1) * PAGE_SIZE, rows.length)} of ${rows.length}`}</span>
        <div className="flex gap-1">
          <button disabled={safePage === 0} onClick={() => setPage(safePage - 1)} className="rounded-md border border-line px-3 py-1.5 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40">Prev</button>
          <button disabled={safePage === maxPage || rows.length === 0} onClick={() => setPage(safePage + 1)} className="rounded-md border border-line px-3 py-1.5 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40">Next</button>
        </div>
      </div>
      {detailOpen && <BookingDetailModal detail={detail} onClose={() => setDetailOpen(false)} />}
    </div>
  );
}

const money = (n: number) => "₹" + n.toLocaleString("en-IN");
const fmtDay = (d: string | null) =>
  d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

function BookingDetailModal({ detail, onClose }: { detail: BookingDetail | null; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-start overflow-y-auto bg-ink/40 p-4 sm:p-6">
      <div className="mx-auto w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl" role="dialog" aria-label="Booking details">
        {!detail ? (
          <SkeletonGroup label="Loading booking">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="space-y-2"><Skeleton className="h-6 w-40" /><Skeleton className="h-4 w-56" /></div>
              <button onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-gray-400 hover:bg-slate-100 hover:text-ink" aria-label="Close"><X size={18} /></button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => <div key={i} className="space-y-1.5"><Skeleton className="h-3 w-16" /><Skeleton className="h-4 w-24" /></div>)}
            </div>
            <Skeleton className="mt-6 h-24 w-full" />
          </SkeletonGroup>
        ) : (
          <>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold">{detail.reference}</h2>
                  <Badge variant={badgeVariant(detail.status)}>{label(detail.status)}</Badge>
                </div>
                <p className="mt-0.5 text-sm text-gray-500">{detail.trekTitle} · {fmtDay(detail.departureDate)}</p>
              </div>
              <button onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-gray-400 hover:bg-slate-100 hover:text-ink"><X size={18} /></button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <DetailBox title="Contact">
                <DRow k="Name" v={detail.contact.name || "—"} />
                <DRow k="Email" v={detail.contact.email || "—"} />
                <DRow k="Phone" v={detail.contact.phone || "—"} />
                <DRow k="Account manager" v={detail.accountManager || "—"} />
                <DRow k="Travellers" v={`${detail.adults} adult${detail.adults === 1 ? "" : "s"}${detail.children ? ` · ${detail.children} child` : ""} · ${detail.seats} seat(s)`} />
              </DetailBox>
              <DetailBox title="Payment">
                <DRow k="Subtotal" v={money(detail.totals.subtotal)} />
                {detail.totals.addons > 0 && <DRow k="Add-ons" v={money(detail.totals.addons)} />}
                {detail.totals.gst > 0 && <DRow k="GST" v={money(detail.totals.gst)} />}
                <DRow k="Grand total" v={money(detail.totals.grandTotal)} />
                <DRow k="Paid" v={money(detail.totals.amountPaid)} />
                {detail.totals.balanceDue > 0 && <DRow k="Balance due" v={money(detail.totals.balanceDue)} />}
                {detail.balanceDueDate && <DRow k="Balance due by" v={fmtDay(detail.balanceDueDate)} />}
                {detail.payBalanceUrl && <CopyLink url={detail.payBalanceUrl} />}
              </DetailBox>
            </div>

            <DetailBox title={`Travellers (${detail.travellers.length})`} className="mt-4">
              {detail.travellers.length === 0 ? <p className="text-sm text-gray-400">No traveller details recorded.</p> : (
                <div className="divide-y divide-line">
                  {detail.travellers.map((t, i) => (
                    <div key={i} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <span className="font-medium text-ink">{t.name || "—"}{t.isLead && <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-primary">Lead</span>}</span>
                      <span className="text-gray-500">{[t.age ? `${t.age} yrs` : null, t.gender, t.phone, t.emergencyPhone ? `SOS ${t.emergencyPhone}` : null].filter(Boolean).join(" · ") || "—"}</span>
                    </div>
                  ))}
                </div>
              )}
            </DetailBox>

            {detail.addons.length > 0 && (
              <DetailBox title="Add-ons" className="mt-4">
                {detail.addons.map((a, i) => (
                  <DRow key={i} k={`${a.name} ×${a.quantity}`} v={money(a.lineTotal)} />
                ))}
              </DetailBox>
            )}

            <DetailBox title={`Payments (${detail.payments.length})`} className="mt-4">
              {detail.payments.length === 0 ? <p className="text-sm text-gray-400">No payments recorded.</p> : (
                <div className="divide-y divide-line">
                  {detail.payments.map((p, i) => (
                    <div key={i} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <span className="text-ink">{money(p.amount)} <span className="text-gray-400">· {[p.method, p.kind].filter(Boolean).join(" ") || "—"}</span></span>
                      <span className="text-gray-500">{p.status} · {p.when}{p.txnId ? ` · ${p.txnId}` : ""}</span>
                    </div>
                  ))}
                </div>
              )}
            </DetailBox>

            {detail.notes && <DetailBox title="Notes" className="mt-4"><p className="text-sm text-gray-600 whitespace-pre-wrap">{detail.notes}</p></DetailBox>}

            <div className="mt-5 flex justify-end"><Button variant="secondary" size="sm" onClick={onClose}>Close</Button></div>
          </>
        )}
      </div>
    </div>
  );
}

function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-center gap-2">
      <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Pay-balance link"
        className="min-w-0 flex-1 rounded-lg border border-line bg-slate-50 px-2 py-1.5 text-xs text-ink" />
      <Button size="sm" variant="secondary" onClick={() => { navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {}); }}>
        {copied ? "Copied" : "Copy link"}
      </Button>
    </div>
  );
}

function DetailBox({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-xl border border-line p-4", className)}>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">{title}</h3>
      {children}
    </div>
  );
}
function DRow({ k, v }: { k: string; v: string }) {
  return <div className="flex items-center justify-between gap-3 py-1 text-sm"><span className="text-gray-500">{k}</span><span className="font-medium text-ink text-right">{v}</span></div>;
}
function badgeVariant(status: string): "neutral" | "success" | "warning" | "danger" {
  if (status === "confirmed" || status === "deposit_paid" || status === "completed") return "success";
  if (status === "cancelled") return "danger";
  if (status === "pending_payment" || status === "pending_auth") return "warning";
  return "neutral";
}

function TrekDetailModal({ detail, onClose }: { detail: TrekDetail | null; onClose: () => void }) {
  const facts = detail
    ? ([
        ["Group", detail.group], ["Difficulty", detail.difficulty], ["Base price", money(detail.price)],
        ["Departures", String(detail.departures)], ["Region", detail.facts.region], ["Location", detail.facts.location],
        ["State", detail.facts.state], ["Duration", detail.facts.durationDays ? `${detail.facts.durationDays} days` : ""],
        ["Altitude", detail.facts.altitude], ["Base camp", detail.facts.baseCamp],
        ["Best season", detail.facts.bestSeason], ["Group size", detail.facts.groupSize],
        ["Suitable age", detail.facts.suitableAge], ["Accommodation", detail.facts.accommodation],
        ["Fitness", detail.facts.fitnessCriteria],
      ].filter(([, v]) => v) as [string, string][])
    : [];
  return (
    <div className="fixed inset-0 z-50 grid place-items-start overflow-y-auto bg-ink/40 p-4 sm:p-6">
      <div className="mx-auto w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl" role="dialog" aria-label="Trek details">
        {!detail ? (
          <SkeletonGroup label="Loading trek">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="space-y-2"><Skeleton className="h-6 w-40" /><Skeleton className="h-4 w-56" /></div>
              <button onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-gray-400 hover:bg-slate-100 hover:text-ink" aria-label="Close"><X size={18} /></button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => <div key={i} className="space-y-1.5"><Skeleton className="h-3 w-16" /><Skeleton className="h-4 w-24" /></div>)}
            </div>
            <Skeleton className="mt-6 h-24 w-full" />
          </SkeletonGroup>
        ) : (
          <>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                {detail.heroImage && <img src={detail.heroImage} alt="" className="h-16 w-24 shrink-0 rounded-lg object-cover" />}
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold">{detail.title}</h2>
                    <Badge variant={detail.status === "published" ? "success" : "neutral"}>{detail.status}</Badge>
                    {detail.badge && <Badge variant="brand">{detail.badge}</Badge>}
                  </div>
                  <p className="mt-0.5 text-sm text-gray-500">/{detail.slug}</p>
                </div>
              </div>
              <button onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-gray-400 hover:bg-slate-100 hover:text-ink"><X size={18} /></button>
            </div>

            {detail.summary && <p className="mb-4 text-sm text-gray-600">{detail.summary}</p>}

            <DetailBox title="Facts">
              <div className="grid gap-x-4 sm:grid-cols-2">
                {facts.map(([k, v]) => <DRow key={k} k={k} v={v} />)}
              </div>
            </DetailBox>

            {detail.overview && <DetailBox title="About" className="mt-4"><div className={`text-sm text-gray-600 ${trekAboutStyles}`} dangerouslySetInnerHTML={{ __html: trekAboutHtml(detail.overview) }} /></DetailBox>}

            {detail.notToMiss.length > 0 && (
              <DetailBox title="Not to miss" className="mt-4">
                <ul className="list-disc pl-4 text-sm text-gray-600 space-y-1">{detail.notToMiss.map((value, i) => {
                  const { title, subtext } = readTrekHighlight(value);
                  return <li key={i}>{title}{subtext && <p className="whitespace-pre-line">{subtext}</p>}</li>;
                })}</ul>
              </DetailBox>
            )}
            {detail.brochureUrl && (
              <p className="mt-4 text-sm"><a href={detail.brochureUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">Download brochure / itinerary PDF ↗</a></p>
            )}

            {(detail.inclusions.length > 0 || detail.exclusions.length > 0) && (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {detail.inclusions.length > 0 && (
                  <DetailBox title="Inclusions"><ul className="list-disc pl-4 text-sm text-gray-600 space-y-1">{detail.inclusions.map((x, i) => <li key={i}>{x}</li>)}</ul></DetailBox>
                )}
                {detail.exclusions.length > 0 && (
                  <DetailBox title="Exclusions"><ul className="list-disc pl-4 text-sm text-gray-600 space-y-1">{detail.exclusions.map((x, i) => <li key={i}>{x}</li>)}</ul></DetailBox>
                )}
              </div>
            )}

            {detail.boarding.length > 0 && (
              <DetailBox title="Boarding locations" className="mt-4">
                <div className="divide-y divide-line">
                  {detail.boarding.map((b, i) => (
                    <div key={i} className="py-2">
                      <div className="flex items-center justify-between text-sm"><span className="font-medium text-ink">{b.name}</span><span className="font-semibold text-primary">{b.price ? `${money(b.price)} / traveller` : "Included"}</span></div>
                      {b.subtext && <p className="mt-0.5 text-xs text-gray-500">{b.subtext}</p>}
                    </div>
                  ))}
                </div>
                {detail.boardingDisclaimer && <p className="mt-2 text-xs text-gray-500 whitespace-pre-wrap">{detail.boardingDisclaimer}</p>}
              </DetailBox>
            )}

            {detail.packages.length > 0 && (
              <DetailBox title="Pricing packages" className="mt-4">
                <div className="divide-y divide-line">
                  {detail.packages.map((p, i) => (
                    <div key={i} className="py-2">
                      <div className="flex items-center justify-between text-sm"><span className="font-medium text-ink">{p.name}</span><span className="font-semibold text-primary">{money(p.price)}</span></div>
                      {p.inclusions.length > 0 && <p className="mt-0.5 text-xs text-gray-500">{p.inclusions.join(" · ")}</p>}
                    </div>
                  ))}
                </div>
              </DetailBox>
            )}

            {detail.itinerary.length > 0 && (
              <DetailBox title={`Itinerary (${detail.itinerary.length} day${detail.itinerary.length === 1 ? "" : "s"})`} className="mt-4">
                <ol className="space-y-2">
                  {detail.itinerary.map((d) => (
                    <li key={d.day_no} className="text-sm">
                      <span className="font-medium text-ink">Day {d.day_no}: {d.title}</span>
                      {d.description && <div className={`mt-0.5 text-gray-500 ${trekAboutStyles}`}
                        dangerouslySetInnerHTML={{ __html: trekAboutHtml(d.description) }} />}
                    </li>
                  ))}
                </ol>
              </DetailBox>
            )}

            {detail.faqs.length > 0 && (
              <DetailBox title={`FAQs (${detail.faqs.length})`} className="mt-4">
                <div className="divide-y divide-line">
                  {detail.faqs.map((q, i) => (
                    <div key={i} className="py-2 text-sm">
                      <p className="font-medium text-ink">{q.question}</p>
                      <p className="mt-0.5 text-gray-500 whitespace-pre-wrap">{q.answer}</p>
                    </div>
                  ))}
                </div>
              </DetailBox>
            )}

            {detail.gallery.length > 0 && (
              <DetailBox title={`Gallery (${detail.gallery.length})`} className="mt-4">
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {detail.gallery.map((g, i) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={i} src={g.imageUrl} alt={g.caption} title={g.caption} className="h-20 w-full rounded-lg border border-line object-cover" />
                  ))}
                </div>
              </DetailBox>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <a href={`/treks/${detail.slug}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-slate-100">View on site ↗</a>
              <Button variant="secondary" size="sm" onClick={onClose}>Close</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

type DepartureRow = AdminData["departureRows"][number];
function DeparturesPage({ actions }: { actions: AdminActions }) {
  const rows = actions.departureRows;
  const [editing, setEditing] = useState<DepartureRow | null>(null);
  const rowMenu = (d: DepartureRow): MenuItem[] => [
    { label: "Edit", onClick: () => setEditing(d) },
    {
      label: "Delete", tone: "danger",
      onClick: async () => {
        if (!confirm(`Delete this ${d.trek} date (${d.start})?`)) return;
        const r = await deleteDeparture(d.id);
        actions.notify(r.ok ? "Date deleted" : r.error, r.ok);
      },
    },
  ];
  return (
    <div>
      <PageHead title="Departures" sub="Manage trek dates, pricing, and capacity for the public Travel Calendar." action={<div className="flex flex-wrap gap-2">
        <Button asChild variant="secondary" size="sm"><Link href="/travel-calendar">View Travel Calendar</Link></Button>
        <Button size="sm" onClick={() => actions.openModal({ type: "departure" })}><Plus size={16} /> New departure</Button>
      </div>} />
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow className="hover:bg-transparent">
            <TableHead>Trek</TableHead><TableHead>Start</TableHead><TableHead>End</TableHead><TableHead>Occupancy</TableHead><TableHead>Seats left</TableHead><TableHead>Status</TableHead><TableHead></TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow className="hover:bg-transparent"><TableCell colSpan={7} className="py-10 text-center text-gray-400">No departures yet — add one.</TableCell></TableRow>
            ) : rows.map((d) => {
              const pct = d.capacity > 0 ? Math.round((d.booked / d.capacity) * 100) : 0;
              return (
                <TableRow key={d.id}>
                  <TableCell className="font-medium text-ink">{d.trek}</TableCell>
                  <TableCell>{d.start}</TableCell><TableCell>{d.end}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-100"><div className={cn("h-full rounded-full", pct >= 100 ? "bg-red-500" : "bg-primary")} style={{ width: `${pct}%` }} /></div>
                      <span className="text-xs text-gray-500">{d.booked}/{d.capacity}</span>
                    </div>
                  </TableCell>
                  <TableCell className="font-semibold text-ink">{d.capacity - d.booked}</TableCell>
                  <TableCell><S s={d.status} /></TableCell>
                  <TableCell className="text-right"><RowMenu options={rowMenu(d)} /></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent></Card>
      {editing && <DepartureEditModal dep={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); actions.notify("Date updated"); }} />}
    </div>
  );
}

function useDialogDismiss(onClose: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, onClose]);

  return (event: React.MouseEvent<HTMLDivElement>) => {
    if (enabled && event.target === event.currentTarget) onClose();
  };
}

function DepartureEditModal({ dep, onClose, onSaved }: { dep: DepartureRow; onClose: () => void; onSaved: () => void }) {
  const dismissBackdrop = useDialogDismiss(onClose);
  const [f, setF] = useState({
    start_date: dep.startDate, end_date: dep.endDate, start_time: dep.startTime,
    capacity: String(dep.capacity), price_override: String(dep.priceOverride ?? ""), status: dep.status,
  });
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useFormError();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const r = await updateDeparture(dep.id, f);
    if (r.ok) onSaved(); else { setErr(r.error); setBusy(false); }
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/40 p-3 sm:p-6" onClick={dismissBackdrop}>
      <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-2xl sm:p-6" role="dialog" aria-modal="true" aria-label="Edit departure">
        <div className="mb-1 flex items-center justify-between"><h2 className="text-lg font-bold">Edit date</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-md text-gray-400 hover:bg-slate-100 hover:text-ink"><X size={18} /></button></div>
        <p className="mb-4 text-sm text-gray-500">{dep.trek}</p>
        {err && <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">{err}</div>}
        <form className="space-y-3" onSubmit={submit}>
          <div className="grid grid-cols-1 items-start gap-3 min-[390px]:grid-cols-2 sm:grid-cols-3">
            <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Start date</span><input type="date" className={cn(inp, "h-11 min-w-0")} value={f.start_date} onChange={(e) => set("start_date", e.target.value)} /></label>
            <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">End date</span><input type="date" className={cn(inp, "h-11 min-w-0")} value={f.end_date} onChange={(e) => set("end_date", e.target.value)} /></label>
            <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Start time</span><input className={cn(inp, "h-11 min-w-0")} value={f.start_time} onChange={(e) => set("start_time", e.target.value)} /></label>
          </div>
          <div className="grid grid-cols-1 items-start gap-3 min-[390px]:grid-cols-2 sm:grid-cols-3">
            <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Capacity</span><input type="number" min={1} className={cn(inp, "h-11 min-w-0")} value={f.capacity} onChange={(e) => set("capacity", e.target.value)} /></label>
            <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Price ₹</span><input type="number" min={0} className={cn(inp, "h-11 min-w-0")} value={f.price_override} onChange={(e) => set("price_override", e.target.value)} placeholder="Base price" /></label>
            <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Status</span>
              <select className={cn(inp, "h-11 min-w-0")} value={f.status} onChange={(e) => set("status", e.target.value)}>
                <option>open</option><option>scheduled</option><option>full</option><option>closed</option><option>cancelled</option><option>completed</option>
              </select></label>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>Cancel</Button>
            <Button type="submit" size="sm" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
          </div>
        </form>
      </div>
    </div>
  );
}

type LeadRow = AdminData["leadRows"][number];
function LeadsPage({ actions }: { actions: AdminActions }) {
  const leads = actions.leads;
  const { notify } = actions;
  const [reply, setReply] = useState<LeadRow | null>(null);

  const setStatus = async (id: string, status: string, label: string) => {
    const r = await updateLeadStatus(id, status);
    notify(r.ok ? `Marked ${label}` : r.error, r.ok);
  };
  const rowMenu = (l: LeadRow): MenuItem[] => [
    { label: "Reply", onClick: () => setReply(l) },
    { label: "Mark replied", onClick: () => setStatus(l.id, "replied", "replied") },
    { label: "Mark closed", onClick: () => setStatus(l.id, "closed", "closed") },
    { label: "Mark new", onClick: () => setStatus(l.id, "new", "new") },
  ];
  return (
    <div>
      <PageHead title="Leads" sub="Enquiries from the contact form and WhatsApp." />
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Subject</TableHead><TableHead>Received</TableHead><TableHead>Status</TableHead><TableHead></TableHead></TableRow></TableHeader>
          <TableBody>
            {leads.length === 0 && (
              <TableRow className="hover:bg-transparent"><TableCell colSpan={6} className="py-10 text-center text-gray-400">No leads yet.</TableCell></TableRow>
            )}
            {leads.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="font-medium text-ink">{l.name}</TableCell>
                <TableCell className="text-gray-500">{l.email}</TableCell>
                <TableCell>{l.subject}</TableCell>
                <TableCell className="text-gray-400">{l.when}</TableCell>
                <TableCell><S s={l.status} /></TableCell>
                <TableCell className="text-right"><RowMenu options={rowMenu(l)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>
      {reply && <ReplyModal lead={reply} onClose={() => setReply(null)} onSent={() => { setReply(null); notify("Reply sent"); }} />}
    </div>
  );
}

function ReplyModal({ lead, onClose, onSent }: { lead: LeadRow; onClose: () => void; onSent: () => void }) {
  const [subject, setSubject] = useState(`Re: ${lead.subject !== "—" ? lead.subject : "Your enquiry"}`);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useFormError();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) { setErr("Message required."); return; }
    setBusy(true); setErr(null);
    const r = await replyToLead(lead.id, { subject, body });
    if (r.ok) onSent(); else { setErr(r.error); setBusy(false); }
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/40 p-6">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" role="dialog" aria-label="Reply to lead">
        <div className="mb-1 flex items-center justify-between"><h2 className="text-lg font-bold">Reply</h2>
          <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-md text-gray-400 hover:bg-slate-100 hover:text-ink"><X size={18} /></button></div>
        <p className="mb-4 text-sm text-gray-500">To <b className="text-ink">{lead.name}</b> &lt;{lead.email}&gt;</p>
        {err && <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">{err}</div>}
        <form className="space-y-3" onSubmit={submit}>
          <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Subject</span>
            <input className={inp} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
          <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Message</span>
            <textarea className={`${inp} min-h-32`} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write your reply…" /></label>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>Cancel</Button>
            <Button type="submit" size="sm" disabled={busy}>{busy ? "Sending…" : "Send reply"}</Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function TreksPage({ actions }: { actions: AdminActions }) {
  const treks = actions.trekCatalog;
  const router = useRouter();
  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<TrekDetail | null>(null);

  const reqId = useRef(0);
  const openDetail = async (slug: string) => {
    const id = ++reqId.current;
    setDetail(null); setDetailOpen(true);
    const r = await getTrekDetail(slug).catch(() => ({ ok: false as const, error: "Could not load the trek." }));
    if (id !== reqId.current) return;
    if (r.ok) setDetail(r.detail);
    else { setDetailOpen(false); actions.notify(r.error, false); }
  };

  const rowMenu = (slug: string, title: string): MenuItem[] => [
    { label: "View details", onClick: () => openDetail(slug) },
    { label: "View on site", onClick: () => window.open(`/treks/${slug}`, "_blank", "noopener") },
    { label: "Edit", onClick: () => router.push(`/admin/treks/${slug}/edit`) },
    {
      label: "Delete", tone: "danger",
      onClick: async () => {
        if (!confirm(`Delete "${title}"? It will be removed from every listing.`)) return;
        const r = await deleteTrek(slug);
        actions.notify(r.ok ? `Deleted "${title}"` : r.error, r.ok);
      },
    },
  ];
  return (
    <div>
      {detailOpen && <TrekDetailModal detail={detail} onClose={() => setDetailOpen(false)} />}
      <PageHead title="Treks" sub="Your catalogue — pricing, difficulty and publish state." action={<Button asChild size="sm"><Link href="/admin/treks/new"><Plus size={16} /> Add trek</Link></Button>} />
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Trek</TableHead><TableHead>Group</TableHead><TableHead>Difficulty</TableHead><TableHead>Price</TableHead><TableHead>Status</TableHead><TableHead></TableHead></TableRow></TableHeader>
          <TableBody>
            {treks.length === 0 && (
              <TableRow className="hover:bg-transparent"><TableCell colSpan={6} className="py-10 text-center text-gray-400">No treks yet — add one.</TableCell></TableRow>
            )}
            {treks.map((t) => (
              <TableRow key={t.slug}>
                <TableCell className="font-medium text-ink">{t.title}</TableCell>
                <TableCell>{t.group}</TableCell>
                <TableCell><S s={t.difficulty} /></TableCell>
                <TableCell className="font-semibold text-ink">{rupee(t.price)}</TableCell>
                <TableCell><S s={t.status} /></TableCell>
                <TableCell className="text-right"><RowMenu options={rowMenu(t.slug, t.title)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}

function ToursPage({ actions }: { actions: AdminActions }) {
  const tours = actions.tours;
  const router = useRouter();
  const rowMenu = (slug: string, title: string): MenuItem[] => [
    { label: "View on site", onClick: () => window.open(`/tour-packages/${slug}`, "_blank", "noopener") },
    { label: "Edit", onClick: () => router.push(`/admin/tours/${slug}/edit`) },
    {
      label: "Delete", tone: "danger",
      onClick: async () => {
        if (!confirm(`Delete "${title}"? It will be removed from the site.`)) return;
        const r = await deleteTour(slug);
        actions.notify(r.ok ? `Deleted "${title}"` : r.error, r.ok);
      },
    },
  ];
  return (
    <div>
      <PageHead title="Tours" sub="Domestic & international tour packages." action={<Button asChild size="sm"><Link href="/admin/tours/new"><Plus size={16} /> Add tour</Link></Button>} />
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Tour</TableHead><TableHead>Type</TableHead><TableHead>Duration</TableHead><TableHead>Price</TableHead><TableHead>Status</TableHead><TableHead></TableHead></TableRow></TableHeader>
          <TableBody>
            {tours.length === 0 && (
              <TableRow className="hover:bg-transparent"><TableCell colSpan={6} className="py-10 text-center text-gray-400">No tours yet — add one.</TableCell></TableRow>
            )}
            {tours.map((t) => (
              <TableRow key={t.slug}>
                <TableCell className="font-medium text-ink">{t.title}</TableCell>
                <TableCell>{t.type}</TableCell>
                <TableCell>{t.duration}</TableCell>
                <TableCell className="font-semibold text-ink">{rupee(t.price)}</TableCell>
                <TableCell><S s={t.status} /></TableCell>
                <TableCell className="text-right"><RowMenu options={rowMenu(t.slug, t.title)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}

function PostsPage({ actions }: { actions: AdminActions }) {
  const posts = actions.posts;
  const router = useRouter();
  const rowMenu = (slug: string, title: string): MenuItem[] => [
    { label: "View on site", onClick: () => window.open(`/blog/${slug}`, "_blank", "noopener") },
    { label: "Edit", onClick: () => router.push(`/admin/posts/${slug}/edit`) },
    {
      label: "Delete", tone: "danger",
      onClick: async () => {
        if (!confirm(`Delete "${title}"? It will be removed from the blog.`)) return;
        const r = await deletePost(slug);
        actions.notify(r.ok ? `Deleted "${title}"` : r.error, r.ok);
      },
    },
  ];
  return (
    <div>
      <PageHead title="Blog" sub="Stories shown on /blog and linked trek pages." action={<Button asChild size="sm"><Link href="/admin/posts/new"><Plus size={16} /> Add post</Link></Button>} />
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Title</TableHead><TableHead>Linked trek</TableHead><TableHead>Published</TableHead><TableHead>Status</TableHead><TableHead></TableHead></TableRow></TableHeader>
          <TableBody>
            {posts.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={5} className="py-10 text-center text-gray-400">No posts yet — add one.</TableCell></TableRow>}
            {posts.map((p) => (
              <TableRow key={p.slug}>
                <TableCell className="font-medium text-ink">{p.title}</TableCell>
                <TableCell>{p.trek}</TableCell>
                <TableCell>{p.published}</TableCell>
                <TableCell><S s={p.status} /></TableCell>
                <TableCell className="text-right"><RowMenu options={rowMenu(p.slug, p.title)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}

function GalleryAlbumsPage({ actions }: { actions: AdminActions }) {
  const albums = actions.galleryAlbums;
  const router = useRouter();
  const rowMenu = (slug: string, title: string): MenuItem[] => [
    { label: "Edit", onClick: () => router.push(`/admin/gallery/${slug}/edit`) },
    {
      label: "Delete", tone: "danger",
      onClick: async () => {
        if (!confirm(`Delete album "${title}"?`)) return;
        const r = await deleteGalleryAlbum(slug);
        actions.notify(r.ok ? `Deleted "${title}"` : r.error, r.ok);
      },
    },
  ];
  return (
    <div>
      <PageHead title="Gallery" sub="Photo albums shown on /gallery." action={<Button asChild size="sm"><Link href="/admin/gallery/new"><Plus size={16} /> Add album</Link></Button>} />
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Album</TableHead><TableHead>Slug</TableHead><TableHead>Status</TableHead><TableHead></TableHead></TableRow></TableHeader>
          <TableBody>
            {albums.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={4} className="py-10 text-center text-gray-400">No albums yet — add one.</TableCell></TableRow>}
            {albums.map((a) => (
              <TableRow key={a.slug}>
                <TableCell className="font-medium text-ink">{a.title}</TableCell>
                <TableCell className="font-mono text-xs text-gray-500">{a.slug}</TableCell>
                <TableCell><S s={a.status} /></TableCell>
                <TableCell className="text-right"><RowMenu options={rowMenu(a.slug, a.title)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}

function TestimonialsPage({ actions }: { actions: AdminActions }) {
  const items = actions.testimonials;
  const router = useRouter();
  const rowMenu = (id: string, author: string): MenuItem[] => [
    { label: "Edit", onClick: () => router.push(`/admin/testimonials/${id}/edit`) },
    {
      label: "Delete", tone: "danger",
      onClick: async () => {
        if (!confirm(`Delete testimonial by ${author}?`)) return;
        const r = await deleteTestimonial(id);
        actions.notify(r.ok ? `Deleted testimonial by ${author}` : r.error, r.ok);
      },
    },
  ];
  return (
    <div>
      <PageHead title="Testimonials" sub="Shown in the homepage testimonials slider." action={<Button asChild size="sm"><Link href="/admin/testimonials/new"><Plus size={16} /> Add testimonial</Link></Button>} />
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Author</TableHead><TableHead>Role</TableHead><TableHead>Rating</TableHead><TableHead>Status</TableHead><TableHead></TableHead></TableRow></TableHeader>
          <TableBody>
            {items.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={5} className="py-10 text-center text-gray-400">No testimonials yet — add one.</TableCell></TableRow>}
            {items.map((t) => (
              <TableRow key={t.id}>
                <TableCell className="font-medium text-ink">{t.author}</TableCell>
                <TableCell>{t.role}</TableCell>
                <TableCell>{"★".repeat(t.rating)}</TableCell>
                <TableCell><S s={t.status} /></TableCell>
                <TableCell className="text-right"><RowMenu options={rowMenu(t.id, t.author)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}

function CustomersPage({ actions }: { actions: AdminActions }) {
  const customers = actions.customers;
  return (
    <div>
      <PageHead title="Customers" sub="Everyone who's booked or signed up." />
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Bookings</TableHead><TableHead>Total spent</TableHead><TableHead>Joined</TableHead></TableRow></TableHeader>
          <TableBody>
            {customers.length === 0 && (
              <TableRow className="hover:bg-transparent"><TableCell colSpan={5} className="py-10 text-center text-gray-400">No customers yet.</TableCell></TableRow>
            )}
            {customers.map((c) => (
              <TableRow key={c.email}>
                <TableCell className="flex items-center gap-2 font-medium text-ink">
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary">{c.name[0]}</span>{c.name}
                </TableCell>
                <TableCell className="text-gray-500">{c.email}</TableCell>
                <TableCell>{c.bookings}</TableCell>
                <TableCell className="font-semibold text-ink">{rupee(c.spent)}</TableCell>
                <TableCell className="text-gray-400">{c.joined}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}

function PaymentsPage({ actions }: { actions: AdminActions }) {
  const pays = actions.payments;
  const sum = (pred: (s: string) => boolean) => pays.filter((p) => pred(p.status)).reduce((s, p) => s + p.amount, 0);
  const captured = sum((s) => ["captured", "paid", "success"].includes(s));
  const pending = sum((s) => ["pending", "processing"].includes(s));
  const refunded = sum((s) => s === "refunded");
  return (
    <div>
      <PageHead title="Payments" sub="Captured, pending and refunded transactions." action={<Button variant="secondary" size="sm" onClick={actions.exportCsv}>Export CSV</Button>} />
      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <Kpi label="Captured" value={rupee(captured)} icon={CreditCard} />
        <Kpi label="Pending" value={rupee(pending)} icon={RotateCcw} />
        <Kpi label="Refunded" value={rupee(refunded)} icon={Banknote} />
      </div>
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Payment ID</TableHead><TableHead>Booking</TableHead><TableHead>Method</TableHead><TableHead>Amount</TableHead><TableHead>Date</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {pays.length === 0 && (
              <TableRow className="hover:bg-transparent"><TableCell colSpan={6} className="py-10 text-center text-gray-400">No payments yet.</TableCell></TableRow>
            )}
            {pays.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="font-mono text-xs text-gray-500">{p.id}</TableCell>
                <TableCell className="font-mono text-xs">{p.ref}</TableCell>
                <TableCell>{p.method}</TableCell>
                <TableCell className="font-semibold text-ink">{rupee(p.amount)}</TableCell>
                <TableCell className="text-gray-400">{p.when}</TableCell>
                <TableCell><S s={p.status} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}

/* ─────────────────────────── forms ─────────────────────────── */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5 sm:grid-cols-[200px_1fr] sm:items-center">
      <span className="text-sm font-medium text-ink">{label}</span>
      {children}
    </label>
  );
}
const inp = "w-full rounded-[10px] border border-line bg-slate-50 px-3.5 py-2.5 text-sm outline-none focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/15";

function EntityModal({ type, treks, trekOptions, onSave, onClose }: {
  type: ModalType;
  treks: Trek[];
  trekOptions: { id: string; title: string }[];
  onSave: (payload: any) => void | Promise<{ ok: boolean; error?: string }>;
  onClose: () => void;
}) {
  const dismissBackdrop = useDialogDismiss(onClose, type === "departure");
  const [b, setB] = useState({ customer: "", trek: treks[0]?.title ?? "", date: "", pax: 1, amount: "", status: "pending_payment" });
  const [t, setT] = useState({ title: "", region: "Sahyadri", difficulty: "beginner", price: "", departures: 0, status: "draft" });
  const [d, setD] = useState({ trek_id: trekOptions[0]?.id ?? "", start_date: "", end_date: "", start_time: "", capacity: "30", price_override: "", status: "open" });
  const [err, setErr] = useFormError();
  const [busy, setBusy] = useState(false);

  const titles = type === "booking" ? "Add booking" : type === "trek" ? "Add trek" : "New departure";
  const themes = {
    booking: {
      subtitle: "Create a new booking record.", submit: "Save booking",
      accepts: () => !!b.customer.trim() && !!b.trek,
      commit: () => onSave({ customer: b.customer.trim(), trek: b.trek, date: b.date || "—", pax: Number(b.pax) || 1, amount: Number(b.amount) || 0, status: b.status }),
    },
    trek: {
      subtitle: "Add a trek to the catalogue.", submit: "Save trek",
      accepts: () => !!t.title.trim(),
      commit: () => onSave({ title: t.title.trim(), region: t.region, difficulty: t.difficulty, price: Number(t.price) || 0, departures: Number(t.departures) || 0, status: t.status }),
    },
    departure: {
      subtitle: "Add a date to an existing trek. Saved to the database.", submit: "Save date",
      accepts: () => !!d.trek_id && !!d.start_date,
      commit: () => onSave({ trek_id: d.trek_id, start_date: d.start_date, end_date: d.end_date, start_time: d.start_time, capacity: d.capacity, price_override: d.price_override, status: d.status }),
    },
  } as const;
  const theme = themes[type];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!theme.accepts()) { setErr("Please fill the required fields."); return; }
    setErr(null);
    setBusy(true);
    try {
      const r = await theme.commit();
      if (r && !r.ok) { setErr(r.error ?? "Could not save."); setBusy(false); return; }
      onClose();
    } catch {
      setErr("Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/40 p-3 sm:p-6" onClick={dismissBackdrop}>
      <div className={cn("w-full rounded-2xl bg-white shadow-2xl", type === "departure" ? "max-w-lg p-4 sm:p-6" : "max-w-md p-6")} role="dialog" aria-modal="true" aria-label={titles}>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg font-bold">{titles}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-md text-gray-400 hover:bg-slate-100 hover:text-ink"><X size={18} /></button>
        </div>
        <p className="mb-5 text-sm text-gray-500">{theme.subtitle}</p>
        {err && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">{err}</div>}
        <form className="space-y-3" onSubmit={submit}>
          {type === "booking" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Customer</span>
                  <input className={inp} value={b.customer} onChange={(e) => setB({ ...b, customer: e.target.value })} placeholder="Full name" />
                </label>
                <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Trek</span>
                  <select className={inp} value={b.trek} onChange={(e) => setB({ ...b, trek: e.target.value })}>
                    {treks.map((x) => <option key={x.title} value={x.title}>{x.title}</option>)}
                    {!treks.some((x) => x.title === b.trek) && <option value={b.trek}>{b.trek}</option>}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Date</span>
                  <input className={inp} value={b.date} onChange={(e) => setB({ ...b, date: e.target.value })} placeholder="26 Sep 2026" />
                </label>
                <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Pax</span>
                  <input type="number" min={1} className={inp} value={b.pax} onChange={(e) => setB({ ...b, pax: Number(e.target.value) })} />
                </label>
                <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Amount (₹)</span>
                  <input type="number" min={0} className={inp} value={b.amount} onChange={(e) => setB({ ...b, amount: e.target.value })} placeholder="1299" />
                </label>
              </div>
              <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Status</span>
                <select className={inp} value={b.status} onChange={(e) => setB({ ...b, status: e.target.value })}>
                  <option value="confirmed">Confirmed</option><option value="pending_payment">Pending payment</option>
                  <option value="completed">Completed</option><option value="cancelled">Cancelled</option>
                </select>
              </label>
            </>
          )}
          {type === "trek" && (
            <>
              <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Trek title</span>
                <input className={inp} value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} placeholder="Sandhan Valley Trek" />
              </label>
              <div className="grid grid-cols-3 gap-3">
                <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Region</span>
                  <input className={inp} value={t.region} onChange={(e) => setT({ ...t, region: e.target.value })} placeholder="Sahyadri" />
                </label>
                <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Difficulty</span>
                  <select className={inp} value={t.difficulty} onChange={(e) => setT({ ...t, difficulty: e.target.value })}>
                    <option>beginner</option><option>moderate</option><option>difficult</option>
                  </select>
                </label>
                <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Price (₹)</span>
                  <input type="number" min={0} className={inp} value={t.price} onChange={(e) => setT({ ...t, price: e.target.value })} placeholder="1299" />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Departures</span>
                  <input type="number" min={0} className={inp} value={t.departures} onChange={(e) => setT({ ...t, departures: Number(e.target.value) })} />
                </label>
                <label className="grid gap-1.5"><span className="text-xs font-medium text-gray-500">Status</span>
                  <select className={inp} value={t.status} onChange={(e) => setT({ ...t, status: e.target.value })}>
                    <option>draft</option><option>published</option>
                  </select>
                </label>
              </div>
            </>
          )}
          {type === "departure" && (
            <>
              <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Trek</span>
                <select className={cn(inp, "h-11 min-w-0")} value={d.trek_id} onChange={(e) => setD({ ...d, trek_id: e.target.value })}>
                  {trekOptions.length === 0 && <option value="">No treks yet — add one first</option>}
                  {trekOptions.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-1 items-start gap-3 min-[390px]:grid-cols-2 sm:grid-cols-3">
                <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Start date</span>
                  <input type="date" className={cn(inp, "h-11 min-w-0")} value={d.start_date} onChange={(e) => setD({ ...d, start_date: e.target.value })} />
                </label>
                <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">End date</span>
                  <input type="date" className={cn(inp, "h-11 min-w-0")} value={d.end_date} onChange={(e) => setD({ ...d, end_date: e.target.value })} />
                </label>
                <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Start time</span>
                  <input className={cn(inp, "h-11 min-w-0")} value={d.start_time} onChange={(e) => setD({ ...d, start_time: e.target.value })} placeholder="10:00 PM" />
                </label>
              </div>
              <div className="grid grid-cols-1 items-start gap-3 min-[390px]:grid-cols-2 sm:grid-cols-3">
                <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Capacity</span>
                  <input type="number" min={1} className={cn(inp, "h-11 min-w-0")} value={d.capacity} onChange={(e) => setD({ ...d, capacity: e.target.value })} />
                </label>
                <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Price ₹</span>
                  <input type="number" min={0} className={cn(inp, "h-11 min-w-0")} value={d.price_override} onChange={(e) => setD({ ...d, price_override: e.target.value })} placeholder="Base price" />
                </label>
                <label className="grid min-w-0 gap-1.5"><span className="text-xs font-medium text-gray-500">Status</span>
                  <select className={cn(inp, "h-11 min-w-0")} value={d.status} onChange={(e) => setD({ ...d, status: e.target.value })}>
                    <option>open</option><option>scheduled</option><option>full</option><option>closed</option><option>cancelled</option><option>completed</option>
                  </select>
                </label>
              </div>
            </>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>Cancel</Button>
            <Button type="submit" size="sm" disabled={busy}>{busy ? "Saving…" : theme.submit}</Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function SettingsGeneral({ notify, googleReviews }: { notify: AdminActions["notify"]; googleReviews: AdminData["googleReviews"] }) {
  const [saved, setSaved] = useState(false);
  const [savingReviews, setSavingReviews] = useState(false);
  async function saveReviews(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSavingReviews(true);
    try {
      const result = await saveGoogleReviewSettings({
        rating: Number(fields.get("rating")),
        count: Number(fields.get("count")),
        showPlus: fields.has("showPlus"),
      });
      notify(result.ok ? "Google reviews updated" : result.error, result.ok);
    } catch {
      notify("Could not save Google review settings.", false);
    } finally {
      setSavingReviews(false);
    }
  }
  const save = () => {
    setSaved(true);
    notify("Settings saved");
    setTimeout(() => setSaved(false), 2500);
  };
  return (
    <div className="max-w-2xl">
      <PageHead title="General settings" sub="Business identity shown across the site." action={
        <Button size="sm" onClick={save}>{saved ? <><Check size={15} /> Saved</> : "Save"}</Button>
      } />
      <Card><CardContent className="space-y-4 p-6">
        <Row label="Business name"><input className={inp} defaultValue="Alpha Adventures" /></Row>
        <Row label="Support email"><input className={inp} defaultValue="info@alphaadventures.in" /></Row>
        <Row label="Phone / WhatsApp"><input className={inp} defaultValue="+91 8180001597" /></Row>
        <Row label="Base city"><input className={inp} defaultValue="Nagpur, Maharashtra" /></Row>
        <Row label="Currency"><select className={inp} defaultValue="INR"><option>INR</option><option>USD</option></select></Row>
      </CardContent></Card>
      <Card className="mt-5"><CardContent className="p-6">
        <form onSubmit={saveReviews} className="space-y-4">
          <h2 className="text-base font-semibold text-ink">Google reviews</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm font-medium">Rating out of 5
              <input name="rating" type="number" min="1" max="5" step="0.1" required defaultValue={googleReviews.rating} className={inp} />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">Review count
              <input name="count" type="number" min="0" step="1" required defaultValue={googleReviews.count} className={inp} />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input name="showPlus" type="checkbox" defaultChecked={googleReviews.showPlus} /> Show a + after the count
          </label>
          <Button type="submit" size="sm" disabled={savingReviews}>{savingReviews ? "Saving…" : "Save Google reviews"}</Button>
        </form>
      </CardContent></Card>
    </div>
  );
}

function SettingsEmail() {
  return (
    <div>
      <PageHead title="Email" sub="Every email the website sends to customers and to you." />
      <Card><CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-lg bg-primary/10 text-primary"><Mail size={20} /></span>
          <div><div className="font-semibold">Email templates</div><div className="text-sm text-gray-500">Preview every email with sample data. Nothing is sent.</div></div>
        </div>
        <Button size="sm" asChild><Link href="/admin/emails">Preview templates</Link></Button>
      </CardContent></Card>
    </div>
  );
}

function Stub({ title, notify }: { title: string; notify: (m: string) => void }) {
  return (
    <div>
      <PageHead title={title} sub="UI mockup — not wired yet." />
      <Card><CardContent className="flex flex-col items-center gap-3 py-16 text-center">
        <div className="grid h-14 w-14 place-items-center rounded-full bg-slate-100 text-gray-400"><FileText size={24} /></div>
        <p className="text-gray-500">The <b>{title}</b> screen will live here.</p>
        <Button size="sm" variant="secondary" onClick={() => notify(`The ${title} screen is on the roadmap.`)}>Configure</Button>
      </CardContent></Card>
    </div>
  );
}

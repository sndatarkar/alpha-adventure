import Link from "next/link";
import AdminShell from "../AdminShell";
import { getAdminData } from "../data";
import { Card } from "@/components/ui/card";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { formatCoins } from "@/components/TravelWallet";
import { coinAdmin } from "./access";
import GiveCoins from "./GiveCoins";

export default async function TravelCoins({searchParams}:{searchParams:Promise<{page?:string}>}) {
  const {admin} = await coinAdmin();
  const page = Math.max(1, Math.floor(Number((await searchParams).page) || 1));
  const start = (page - 1) * 25;
  const [dashboard, {data, error}] = await Promise.all([
    getAdminData(),
    admin.from("travel_coin_summary").select("id,customer,mobile,email,issued,available,trek_title,trek_id,reference,departure_date,linked").gt("issued",0)
      .order("last_issued",{ascending:false}).order("id").range(start,start+25),
  ]);
  const rows = data ?? [];
  return <AdminShell data={dashboard}>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">Travel Coins</h1>
      <GiveCoins/>
    </div>
    <Card className="overflow-hidden">
      <Table className="block xl:table">
        <TableHeader className="hidden xl:table-header-group">
          <TableRow>
            <TableHead>Customer</TableHead>
            <TableHead>Trek &amp; ID</TableHead>
            <TableHead>Booking</TableHead>
            <TableHead className="text-right">Issued coins</TableHead>
            <TableHead className="text-right">Available</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="block xl:table-row-group">
          {!rows.length && <TableRow><TableCell colSpan={5} className="py-10 text-center text-gray-500">
            {error ? "Could not load issued coins." : "No issued coins to show."}
          </TableCell></TableRow>}
          {rows.slice(0,25).map(row=><TableRow key={row.id} className="block p-2 xl:table-row">
            <TableCell className="block xl:table-cell">
              <strong className="block text-ink">{row.customer || "Customer"}</strong>
              <div className="break-all">{row.email || "—"}</div>
              <div className="mt-1 text-xs text-gray-500">{row.mobile || "No mobile number"}</div>
            </TableCell>
            <TableCell className="block xl:table-cell">
              <strong className="block text-ink">{row.trek_title || "No linked trek"}</strong>
              {row.trek_id && <div className="mt-1 max-w-64 break-all text-xs text-gray-500">Trek ID <code className="select-all">{row.trek_id}</code></div>}
            </TableCell>
            <TableCell className="block xl:table-cell">
              {row.reference ? <>
                <span className="block text-xs text-gray-500">{row.linked ? "Latest credited booking" : "Latest paid booking"}</span>
                <span className="select-all whitespace-nowrap font-medium">{row.reference}</span>
                {row.departure_date && <span className="block text-xs text-gray-500">Departure {new Date(row.departure_date).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata",day:"numeric",month:"short",year:"numeric"})}</span>}
              </> : "—"}
            </TableCell>
            <TableCell className="block font-semibold tabular-nums xl:table-cell xl:text-right"><span className="mr-2 text-xs font-normal text-gray-500 xl:hidden">Issued coins</span>{formatCoins(row.issued)}</TableCell>
            <TableCell className="block font-semibold tabular-nums text-green-700 xl:table-cell xl:text-right"><span className="mr-2 text-xs font-normal text-gray-500 xl:hidden">Available</span>{formatCoins(row.available)}</TableCell>
          </TableRow>)}
        </TableBody>
      </Table>
    </Card>
    <div className="mt-3 flex justify-end gap-4 text-sm">
      {page>1 && <Link href={"?page="+(page-1)}>Previous</Link>}
      {rows.length>25 && <Link href={"?page="+(page+1)}>Next</Link>}
    </div>
  </AdminShell>;
}

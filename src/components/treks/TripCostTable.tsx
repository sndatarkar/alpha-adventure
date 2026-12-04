import { formatTripPrice, type TripCost } from "@/lib/tripCost";

export default function TripCostTable({ cost }: { cost: TripCost }) {
  return (
    <div className="space-y-5">
      <div className="overflow-hidden rounded-xl2 border border-line">
        <table className="w-full table-fixed border-collapse text-sm">
          <caption className="sr-only">Pickup and drop prices by room type, per person</caption>
          <thead className="bg-primary text-ink">
            <tr>
              <th scope="col" className="w-[40%] px-2 py-3 text-left sm:px-4">Pickup – drop</th>
              <th scope="col" className="border-l border-ink/20 px-1 py-3 text-center">Double sharing</th>
              <th scope="col" className="border-l border-ink/20 px-1 py-3 text-center">Triple sharing</th>
            </tr>
          </thead>
          <tbody>
            {cost.rows.map((row, index) => (
              <tr key={index} className="border-t border-line even:bg-page">
                <th scope="row" className="break-words px-2 py-3 text-left font-semibold sm:px-4">
                  {row.route}
                  {row.note && <span className="mt-1 block text-xs font-normal text-gray-600">{row.note}</span>}
                </th>
                {[row.double, row.triple].map((price, column) => (
                  <td key={column} className="border-l border-line px-1 py-3 text-center tabular-nums">
                    {price === null ? <span className="text-gray-600">Unavailable</span> : (
                      <>
                        <span className="break-words font-bold text-ink">{formatTripPrice(price)}</span>
                        <span className="block text-xs text-gray-600">per person</span>
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cost.notes && <p className="whitespace-pre-line text-sm leading-relaxed text-gray-600">{cost.notes}</p>}
    </div>
  );
}

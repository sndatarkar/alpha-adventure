import { formatTripPrice, ROOM_TYPES, type TripCost } from "@/lib/tripCost";

export default function TripCostTable({ cost }: { cost: TripCost }) {
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl2 border border-line">
        <table className="w-full table-fixed border-collapse text-sm">
          <caption className="sr-only">Room-sharing prices per person</caption>
          <thead className="bg-primary/10 text-ink">
            <tr>
              <th scope="col" className="p-3 text-left">Room sharing</th>
              <th scope="col" className="p-3 text-center">Selling cost <span className="block text-xs">per person</span></th>
              <th scope="col" className="p-3 text-center">Discounted cost <span className="block text-xs">per person</span></th>
            </tr>
          </thead>
          <tbody>
            {ROOM_TYPES.map(({ key, label }) => {
              const { selling, discounted } = cost.rates[key];
              if (selling == null) return null;
              return (
                <tr key={key} className="border-t border-line">
                  <th scope="row" className="p-3 text-left font-semibold">{label}</th>
                  <td className="p-3 text-center tabular-nums">{discounted == null ? formatTripPrice(selling) : <del className="text-gray-500">{formatTripPrice(selling)}</del>}</td>
                  <td className="p-3 text-center font-bold tabular-nums">{discounted == null ? "—" : formatTripPrice(discounted)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {cost.notes && <p className="whitespace-pre-line text-sm leading-relaxed text-gray-600">{cost.notes}</p>}
    </div>
  );
}

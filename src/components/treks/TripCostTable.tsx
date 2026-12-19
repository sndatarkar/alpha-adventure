import { formatTripPrice, type RoomType, type StoredTripCost, type TripCost } from "@/lib/tripCost";
import styles from "./TripCostTable.module.css";

const rooms: RoomType[] = ["double", "triple", "single"];

export default function TripCostTable({ cost, routes = [] }: {
  cost: TripCost;
  routes?: StoredTripCost["rows"];
}) {
  const rows = routes.filter(row => row.route?.trim() && rooms.some(key => row[key] != null));
  const columns = rooms.filter(key => rows.some(row => row[key] != null));
  if (!rows.length) {
    return (
      <div className={styles.pricing}>
        <table aria-label="Room charges per traveller">
          <thead><tr><th scope="col">Room sharing</th><th scope="col">Extra per person</th></tr></thead>
          <tbody>
            {rooms.map(key => {
              const { selling, discounted } = cost.rates[key];
              if (selling == null) return null;
              return (
                <tr key={key}>
                  <th scope="row">{key} sharing</th>
                  <td>{formatTripPrice(discounted ?? selling)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className={styles.pricing}>
      <table aria-label="Trip cost per person by pickup and drop location">
        <thead>
          <tr>
            <th scope="col">Pickup – Drop</th>
            {columns.map(key => <th scope="col" key={key}>{key} Sharing<br />Rooms</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              <th scope="row">{row.route}{row.note && <strong>({row.note})</strong>}</th>
              {columns.map(key => (
                <td key={key}>{row[key] == null ? "—" : <>{formatTripPrice(row[key])} <span>/ person</span></>}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

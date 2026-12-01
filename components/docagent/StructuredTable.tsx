import type { Structured } from "@/lib/schemas";

export function StructuredTable({ data }: { data: Structured }) {
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Schema: <code>{data.schemaName}</code>
      </p>
      <table className="w-full text-sm">
        <tbody>
          {Object.entries(data.fields).map(([key, value]) => (
            <tr key={key} className="border-b align-top last:border-0">
              <th scope="row" className="py-1.5 pr-3 text-left font-mono text-xs font-normal text-muted-foreground">
                {key}
              </th>
              <td className="py-1.5">
                {value === null ? (
                  <span className="text-muted-foreground">—</span>
                ) : Array.isArray(value) ? (
                  value.join(", ")
                ) : (
                  String(value)
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

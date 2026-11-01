import { forwardRef } from "react";
import { type LucideProps } from "lucide-react";

// Three distinct silhouettes on one grid; controls retain their own accessible labels.
const symbol = (name: string, path: string) => {
  const Icon = forwardRef<SVGSVGElement, LucideProps>(function PilatesIcon({ size = 24, strokeWidth = 1.8, ...props }, ref) {
    return <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d={path} />
    </svg>;
  });
  Icon.displayName = name;
  return Icon;
};

export const ReformerIcon = symbol("ReformerIcon", "M3 11h18v4H3zM7 8h8v3H7zM5 15l-1 5m15-5 1 5m1-9 1-6h-3M3 11 2 8");
export const PilatesCalendarIcon = symbol("PilatesCalendarIcon", "M6 5h12a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3ZM7 3v4m10-4v4M3 10h18m-15 5h12m-11 0v3m10-3v3m1-3 1-3m-10 1h5");
export const ClassPassesIcon = symbol("ClassPassesIcon", "M6 18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2M9.5 7h9a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5H9.5A2.5 2.5 0 0 1 7 19.5v-10A2.5 2.5 0 0 1 9.5 7ZM11 12h6m-6 3h6m-6 4h1m4 0h1");

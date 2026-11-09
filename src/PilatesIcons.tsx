import { forwardRef } from "react";
import { type LucideProps } from "lucide-react";

// Three distinct silhouettes on one grid; controls retain their own accessible labels.
const symbol = (name: string, path: string, filled = false) => {
  const Icon = forwardRef<SVGSVGElement, LucideProps>(function PilatesIcon({ size = 24, strokeWidth = 1.8, ...props }, ref) {
    return <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d={path} />
    </svg>;
  });
  Icon.displayName = name;
  return Icon;
};

// The reformer silhouette, shared by Inicio and the bed inside the Clases calendar.
const REFORMER = "M3 13 L17.8 13 C17.1 14.6 18.4 16 19.8 15.4 C20.5 15.1 20.8 14 21.3 13 L21.6 13 C22.4 13 22.8 13.5 22.8 14.3 L22.8 17.6 C22.8 18.2 22.5 18.5 21.9 18.5 L21.1 18.5 C20.5 18.5 20.2 18.2 20.2 17.6 L20.2 17.3 C20.2 16.8 19.9 16.5 19.4 16.5 L5 16.5 C4.5 16.5 4.2 16.8 4.2 17.3 L4.2 17.6 C4.2 18.2 3.9 18.5 3.3 18.5 L2.5 18.5 C1.9 18.5 1.6 18.2 1.6 17.6 L1.6 14.4 C1.6 13.5 2.1 13 3 13 Z M8.3 11.1 L8.3 10 C8.3 9.2 9.5 9.2 9.5 10 L9.5 11.1 L10.1 11.1 L10.1 8.6 C10.1 7.2 11.9 7.2 11.9 8.6 L11.9 11.1 L17.7 11.1 C18.4 11.1 18.7 11.5 18.7 12.2 L7.5 12.2 C5.9 12.2 4.3 10.9 3.1 9.8 L3.1 12.2 L2 12.2 L2 7.5 C2 6.7 3.1 6.7 3.1 7.5 L3.1 8.3 C4.6 9.8 6.4 11.1 8.3 11.1 Z M18.2 13.4 L20.9 7.9 C21.5 6.7 23 7.5 22.4 8.7 L19.7 14.2 C19.1 15.4 17.6 14.6 18.2 13.4 Z";

export const ReformerIcon = symbol("ReformerIcon", REFORMER, true);
// Calendar outline with the same reformer as Inicio, scaled into the day area.
export const PilatesCalendarIcon = forwardRef<SVGSVGElement, LucideProps>(function PilatesCalendarIcon({ size = 24, strokeWidth = 1.8, ...props }, ref) {
  return <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    <path d="M6 5h12a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3ZM7 3v4m10-4v4M3 10h18" />
    <path d={REFORMER} fill="currentColor" stroke="none" transform="translate(3.95 7.6) scale(0.654)" />
  </svg>;
});
PilatesCalendarIcon.displayName = "PilatesCalendarIcon";
export const ClassPassesIcon = symbol("ClassPassesIcon", "M6 18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2M9.5 7h9a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5H9.5A2.5 2.5 0 0 1 7 19.5v-10A2.5 2.5 0 0 1 9.5 7ZM11 12h6m-6 3h6m-6 4h1m4 0h1");

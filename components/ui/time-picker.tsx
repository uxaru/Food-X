"use client";

/**
 * Locale-stable AM/PM time picker. Native `<input type="time">` shows
 * 24-hour format on most desktop browsers when the OS locale is
 * en-IN / en-GB; this picker forces the 12-hour AM/PM format that the
 * admin team prefers.
 *
 * Stores the selected time as a "HH:MM" string (24h) so the existing
 * API contracts don't change — only the visual control is different.
 */

type Props = {
  /** "HH:MM" 24-hour string (e.g. "07:00", "13:30"). Empty allowed. */
  value: string;
  onChange: (next: string) => void;
  className?: string;
  ariaLabel?: string;
};

function parse(value: string): { hour12: number; minute: number; ampm: "AM" | "PM" } {
  if (!/^\d{1,2}:\d{2}/.test(value)) {
    return { hour12: 12, minute: 0, ampm: "AM" };
  }
  const [hStr, mStr] = value.split(":");
  const h24 = Math.max(0, Math.min(23, parseInt(hStr, 10) || 0));
  const m = Math.max(0, Math.min(59, parseInt(mStr, 10) || 0));
  const ampm: "AM" | "PM" = h24 >= 12 ? "PM" : "AM";
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute: m, ampm };
}

function build(hour12: number, minute: number, ampm: "AM" | "PM"): string {
  const h24 =
    ampm === "AM"
      ? hour12 === 12
        ? 0
        : hour12
      : hour12 === 12
        ? 12
        : hour12 + 12;
  return `${String(h24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function TimePicker({ value, onChange, className, ariaLabel }: Props) {
  const { hour12, minute, ampm } = parse(value);
  const baseSelect =
    "h-11 rounded-md border border-input bg-white px-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-green/40";
  return (
    <div className={`inline-flex items-center gap-1 ${className ?? ""}`} aria-label={ariaLabel}>
      <select
        className={`${baseSelect} w-16`}
        value={hour12}
        onChange={(e) => onChange(build(Number(e.target.value), minute, ampm))}
        aria-label="Hour"
      >
        {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span className="text-sm font-semibold text-muted-foreground">:</span>
      <select
        className={`${baseSelect} w-16`}
        value={minute}
        onChange={(e) => onChange(build(hour12, Number(e.target.value), ampm))}
        aria-label="Minute"
      >
        {Array.from({ length: 60 }, (_, i) => i).map((m) => (
          <option key={m} value={m}>
            {String(m).padStart(2, "0")}
          </option>
        ))}
      </select>
      <select
        className={`${baseSelect} w-16`}
        value={ampm}
        onChange={(e) => onChange(build(hour12, minute, e.target.value as "AM" | "PM"))}
        aria-label="AM or PM"
      >
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </div>
  );
}

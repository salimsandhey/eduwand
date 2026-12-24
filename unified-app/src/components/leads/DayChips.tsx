import { useState } from "react";
import { View } from "react-native";
import { DatePicker } from "../DatePicker";
import { Chip, ChipRow } from "./Chip";
import { isoDay } from "../../utils/leads";

const QUICK_DAYS: { label: string; offset: number }[] = [
  { label: "Today", offset: 0 },
  { label: "Tomorrow", offset: 1 },
  { label: "In 2 days", offset: 2 },
  { label: "Next week", offset: 7 },
];

/**
 * Pick a day with one tap ("Tomorrow"), or open the calendar for any other day.
 * value / onChange use "YYYY-MM-DD".
 */
export function DayChips({
  value,
  onChange,
  showToday = true,
}: {
  value: string;
  onChange: (day: string) => void;
  showToday?: boolean;
}) {
  const quick = QUICK_DAYS.filter((d) => showToday || d.offset !== 0);
  const matchesQuick = quick.some((d) => isoDay(d.offset) === value);
  const [pickOther, setPickOther] = useState(!!value && !matchesQuick);

  return (
    <View style={{ gap: 10 }}>
      <ChipRow>
        {quick.map((d) => (
          <Chip
            key={d.label}
            label={d.label}
            selected={!pickOther && isoDay(d.offset) === value}
            onPress={() => {
              setPickOther(false);
              onChange(isoDay(d.offset));
            }}
          />
        ))}
        <Chip label="Pick a date" icon="calendar-outline" selected={pickOther} onPress={() => setPickOther(true)} />
      </ChipRow>
      {pickOther ? <DatePicker value={value} onChange={onChange} minimumDate={new Date()} placeholder="Choose a date" /> : null}
    </View>
  );
}

const VISIT_TIMES = ["09:00", "10:00", "11:00", "12:00", "14:00", "15:00", "16:00"];

function timeLabel(value: string) {
  const [h, m] = value.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** Visit time as chips - no clock wheel needed for the usual school hours. */
export function TimeChips({ value, onChange }: { value: string; onChange: (time: string) => void }) {
  return (
    <ChipRow>
      {VISIT_TIMES.map((t) => (
        <Chip key={t} label={timeLabel(t)} selected={value === t} onPress={() => onChange(t)} />
      ))}
    </ChipRow>
  );
}

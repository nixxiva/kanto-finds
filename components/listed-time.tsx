const relativeTime = new Intl.RelativeTimeFormat("en", { numeric: "always" });
const calendarDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export function ListedTime({ createdAt }: { createdAt: string }) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;

  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  let age = "just now";
  if (minutes >= 30 * 24 * 60) {
    age = `on ${calendarDate.format(date)}`;
  } else if (minutes >= 24 * 60) {
    age = relativeTime.format(-Math.floor(minutes / (24 * 60)), "day");
  } else if (minutes >= 60) {
    age = relativeTime.format(-Math.floor(minutes / 60), "hour");
  } else if (minutes >= 1) {
    age = relativeTime.format(-minutes, "minute");
  }

  return (
    <time dateTime={date.toISOString()} title={date.toUTCString()} className="block text-xs text-muted-foreground sm:text-sm">
      Listed {age}
    </time>
  );
}

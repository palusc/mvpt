export default function Skip10Icon({
  dir,
  size = 24,
}: {
  dir: "back" | "forward";
  size?: number;
}) {
  if (dir === "back") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M9.5 4.2 6.8 6.8l2.7 2.6" />
        <path d="M7.2 6.8H12a7.5 7.5 0 1 1-7.4 8.7" />
        <text
          x="12"
          y="16.2"
          textAnchor="middle"
          fill="currentColor"
          stroke="none"
          fontSize="7.4"
          fontWeight="700"
          fontFamily="system-ui, -apple-system, sans-serif"
          letterSpacing="-0.03em"
        >
          10
        </text>
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14.5 4.2 17.2 6.8l-2.7 2.6" />
      <path d="M16.8 6.8H12a7.5 7.5 0 1 0 7.4 8.7" />
      <text
        x="12"
        y="16.2"
        textAnchor="middle"
        fill="currentColor"
        stroke="none"
        fontSize="7.4"
        fontWeight="700"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="-0.03em"
      >
        10
      </text>
    </svg>
  );
}

type Illustration = {
  id: string;
  name: string;
  fill: string;
  ink: string;
  pot: string;
  detail: string;
};

// Original, local illustrations. Names select a label and icon only; nothing
// here tells the macro what to plant or which inputs to send.
export const planterTypes: readonly Illustration[] = [
  {
    id: "paper",
    name: "Paper Planter",
    fill: "#e8be86",
    ink: "#84523a",
    pot: "M8 15l3-3 4 1 6-2 4 4-2 12H10z",
    detail: "M9 16l6 2 8-3M15 18l1 7M11 24l2 1",
  },
  {
    id: "ticket",
    name: "Ticket Planter",
    fill: "#ffd071",
    ink: "#8f4e20",
    pot: "M6 14h20v4a2 2 0 0 0 0 4v4H6v-4a2 2 0 0 0 0-4z",
    detail: "M11 17v1m0 3v2m5-5h6m-6 4h4",
  },
  {
    id: "festive",
    name: "Festive Planter",
    fill: "#e96868",
    ink: "#7a272d",
    pot: "M6 13h20v5h-2v9H8v-9H6z",
    detail: "M6 18h20M14 26V13m4 13V13M16 13c-9 0-5-8 0 0 5-8 9 0 0 0z",
  },
  {
    id: "plastic",
    name: "Plastic Planter",
    fill: "#70d6eb",
    ink: "#255e99",
    pot: "M6 13h20v4l-3 1-2 8H11l-2-8-3-1z",
    detail: "M9 18h14m-10 2 1 4m5-4-1 4",
  },
  {
    id: "candy",
    name: "Candy Planter",
    fill: "#f6a5df",
    ink: "#91376e",
    pot: "M11 12h10v3l4 3v6l-4 3H11l-4-3v-6l4-3z",
    detail:
      "M12 15h8m-7 6-3-2v5l3-2m6-1 3-2v5l-3-2M19 21.5a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0z",
  },
  {
    id: "red-clay",
    name: "Red Clay Planter",
    fill: "#e58c72",
    ink: "#843e34",
    pot: "M7 13h18v4h-2c0 6-2 10-7 10s-7-4-7-10H7z",
    detail: "M9 17h14m-10 4 3 3 3-3",
  },
  {
    id: "blue-clay",
    name: "Blue Clay Planter",
    fill: "#9daef6",
    ink: "#404791",
    pot: "M7 13h18v4h-2c0 6-2 10-7 10s-7-4-7-10H7z",
    detail: "M9 17h14m-11 5q2-3 4 0t4 0",
  },
  {
    id: "tacky",
    name: "Tacky Planter",
    fill: "#ffad6d",
    ink: "#894433",
    pot: "M7 13h18l-2 7 1 5-4 2-4-1-4 1-4-2 1-5z",
    detail: "M9 17h14m-10 3v5m-2-3h4m4-3v4m-2-2h4",
  },
  {
    id: "pesticide",
    name: "Pesticide Planter",
    fill: "#b3db78",
    ink: "#466b34",
    pot: "M12 11h8v4l4 3v6l-3 3H11l-3-3v-6l4-3z",
    detail: "M12 15h8m-4 3-4 6h8zM16 20.5v1.5",
  },
  {
    id: "petal",
    name: "Petal Planter",
    fill: "#dfbaf6",
    ink: "#74478e",
    pot: "M6 15q6 0 10-4 4 4 10 4-1 12-10 12S7 23 6 15z",
    detail: "M16 23q-6-2-4-6 3 0 4 3 1-3 4-3 2 4-4 6z",
  },
  {
    id: "hydroponic",
    name: "Hydroponic Planter",
    fill: "#71e3ca",
    ink: "#236d79",
    pot: "M7 13h18v4h-2l1 8-3 2H11l-3-2 1-8H7z",
    detail: "M9 17h14m-12 7q2-2 5 0t5 0m-5-1c-4 0-1-4 0-5 1 1 4 5 0 5z",
  },
  {
    id: "heat-treated",
    name: "Heat-Treated Planter",
    fill: "#f99b61",
    ink: "#92392b",
    pot: "M7 13h18v4l-2 1v7l-2 2H11l-2-2v-7l-2-1z",
    detail: "M9 18h14m-7 7c-6-1-3-5-2-6l1 3 3-4c3 4 2 7-2 7z",
  },
  {
    id: "plenty",
    name: "Planter of Plenty",
    fill: "#f7db82",
    ink: "#986120",
    pot: "M5 13l5 2 3-4 3 5 3-5 3 4 5-2-2 9-4 5H11l-4-5z",
    detail: "M8 22h16m-8-4 3 3-3 4-3-4zM10 18l1 1m11-1-1 1",
  },
];

const custom: Illustration = {
  id: "custom",
  name: "",
  fill: "#9cabbf",
  ink: "#475670",
  pot: "M7 13h18v4h-2l-2 10H11l-2-10H7z",
  detail: "M9 17h14m-9 4 2 2 2-2",
};

function nameKey(name: string) {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/ planter$/, "");
}

export function planterType(name: string) {
  const key = nameKey(name);
  return planterTypes.find((type) => nameKey(type.name) === key) ?? custom;
}

export function PlanterIcon({
  name,
  className = "size-8 shrink-0",
}: {
  name: string;
  className?: string;
}) {
  const { id, fill, ink, pot, detail } = planterType(name);
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-planter-icon={id}
      viewBox="0 0 32 32"
      className={className}
    >
      <rect width="32" height="32" rx="8" fill={fill} opacity=".15" />
      <path d="M16 14V9" stroke="#62ab74" strokeWidth="1.5" />
      <path
        d="M16 11c-5 0-7-2-7-5 4 0 7 1 7 5zm0 0c0-5 3-7 7-7 0 4-3 7-7 7z"
        fill="#7ac98b"
      />
      <path d={pot} fill={fill} stroke={ink} strokeLinejoin="round" />
      <path
        d={detail}
        fill="none"
        stroke={ink}
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

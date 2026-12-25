export function getStatusMessage(status: number | undefined) {
  if (status === 401) return "Your session has expired";
  if (status === 403)
    return "You do not have permission to perform this action";
  if (status === 404) return "Data not found";
  if (status === 500) return "Internal server error";
  return status ? "Error " + status : "Request failed";
}

export const overviewTrafficChartConfig = {
  visitors: {
    label: "Visitors",
  },
  desktop: {
    label: "Desktop",
    color: "var(--primary)",
  },
  mobile: {
    label: "Mobile",
    color: "var(--primary)",
  },
} as const;

export const overviewDocumentChartConfig = {
  desktop: {
    label: "Desktop",
    color: "var(--primary)",
  },
  mobile: {
    label: "Mobile",
    color: "var(--primary)",
  },
} as const;

export const overviewReviewerOptions = ["Eddie Lake", "Jamik Tashpulatov"].map(
  (value) => ({
    label: value,
    value,
  }),
);

export const overviewVisitorRangeOptions = [
  { value: "90d", label: "Last 3 months" },
  { value: "30d", label: "Last 30 days" },
  { value: "7d", label: "Last 7 days" },
];

export const overviewViewOptions = [
  { label: "Outline", value: "outline" },
  { label: "Past Performance", value: "past-performance" },
  { label: "Key Personnel", value: "key-personnel" },
  { label: "Focus Documents", value: "focus-documents" },
];

export const overviewDocumentTypeOptions = [
  { label: "Table of Contents", value: "Table of Contents" },
  { label: "Executive Summary", value: "Executive Summary" },
  {
    label: "Technical Approach",
    value: "Technical Approach",
  },
  { label: "Design", value: "Design" },
  { label: "Capabilities", value: "Capabilities" },
  { label: "Focus Documents", value: "Focus Documents" },
  { label: "Narrative", value: "Narrative" },
  { label: "Cover Page", value: "Cover Page" },
];

export const overviewDocumentStatusOptions = [
  { label: "Done", value: "Done" },
  { label: "In Progress", value: "In Progress" },
  { label: "Not Started", value: "Not Started" },
];

export const overviewDocumentReviewerOptions = [
  { label: "Eddie Lake", value: "Eddie Lake" },
  { label: "Jamik Tashpulatov", value: "Jamik Tashpulatov" },
  { label: "Emily Whalen", value: "Emily Whalen" },
];

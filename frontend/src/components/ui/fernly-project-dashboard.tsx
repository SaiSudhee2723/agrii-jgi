"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  AnimatePresence,
  MotionConfig,
  animate,
  motion,
  useAnimate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type Variants,
} from "motion/react";
import {
  ArrowUpRight,
  Bell,
  Check,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChartNoAxesColumn,
  Clock,
  Ellipsis,
  Flag,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  MessageSquare,
  Moon,
  Palette,
  Pause,
  Play,
  Plus,
  Search,
  Settings,
  Square,
  SquareCheckBig,
  Sun,
  UserPlus,
  UserRound,
  Users,
  Video,
  X,
  type LucideIcon,
} from "lucide-react";

type FullView = "analytics" | "team" | "help";
type View = "dashboard" | "tasks" | "calendar" | "settings" | FullView;
type Theme = "light" | "dark";
type Status = "todo" | "progress" | "review" | "done";
type Tag = "Design" | "Backend" | "Frontend" | "QA" | "Marketing";
type Pri = "high" | "med" | "low";
type Kind = "meeting" | "team" | "review" | "deadline" | "social";
type TaskFilter = "all" | "mine" | "high" | "week";
type DialogKind = "project" | "member" | "task";
type Pico = "api" | "flow" | "dash" | "speed" | "qa" | "new";

interface Person {
  id: string;
  name: string;
  tint: string;
}

interface Task {
  id: string;
  title: string;
  tag: Tag;
  pri: Pri;
  status: Status;
  due: number;
  who: string[];
  prog: number;
  notes: number;
}

interface Project {
  id: string;
  name: string;
  due: number;
  pico: Pico;
}

interface Member {
  id: string;
  name: string;
  tint: string;
  task: string;
  state: "done" | "prog" | "pend";
}

interface CalEvent {
  d: number;
  from: string;
  to: string;
  title: string;
  kind: Kind;
  who: string[];
}

interface Notice {
  id: string;
  who: string;
  verb: string;
  what: string;
  tail: string;
  ago: string;
  unread: boolean;
  view: View;
}

export interface FernlyDashboardProps {
  accent?: string;
  workspaceName?: string;
  userName?: string;
  theme?: Theme;
  className?: string;
}

const ME = "tm";

const PEOPLE: Person[] = [
  { id: "tm", name: "Noah Castell", tint: "#f4c9b4" },
  { id: "ad", name: "Priya Raman", tint: "#f6c6c2" },
  { id: "ea", name: "Mateo Silva", tint: "#cdeccf" },
  { id: "io", name: "Hana Kobayashi", tint: "#cfd6f7" },
  { id: "do", name: "Owen Mercer", tint: "#f5dfb5" },
  { id: "ss", name: "Sofia Sato", tint: "#e5d3f5" },
  { id: "mk", name: "Maya Kovac", tint: "#c9ebf0" },
  { id: "lr", name: "Liam Reyes", tint: "#fde2c4" },
  { id: "nb", name: "Nadia Bello", tint: "#d8eccb" },
];

const SEED_TASKS: Task[] = [
  { id: "t1", title: "Design login & sign-up screens", tag: "Design", pri: "high", status: "progress", due: 2, who: ["ad", "mk"], prog: 0.6, notes: 4 },
  { id: "t2", title: "Passkey sign-in", tag: "Backend", pri: "high", status: "progress", due: 3, who: ["ea", "tm"], prog: 0.45, notes: 7 },
  { id: "t3", title: "Saved filters for projects", tag: "Frontend", pri: "med", status: "todo", due: 6, who: ["io"], prog: 0, notes: 2 },
  { id: "t4", title: "Marketing site refresh", tag: "Frontend", pri: "med", status: "progress", due: 4, who: ["do", "io"], prog: 0.7, notes: 3 },
  { id: "t5", title: "Write API endpoint docs", tag: "Backend", pri: "low", status: "todo", due: 9, who: ["ea"], prog: 0, notes: 1 },
  { id: "t6", title: "Safari & Firefox regression pass", tag: "QA", pri: "med", status: "review", due: 1, who: ["ss"], prog: 0.9, notes: 5 },
  { id: "t7", title: "Onboarding email sequence", tag: "Marketing", pri: "low", status: "todo", due: 12, who: ["lr", "nb"], prog: 0, notes: 0 },
  { id: "t8", title: "Monorepo cleanup", tag: "Backend", pri: "low", status: "done", due: -2, who: ["ad"], prog: 1, notes: 2 },
  { id: "t9", title: "Brand illustration set", tag: "Design", pri: "med", status: "review", due: 2, who: ["mk", "tm"], prog: 0.85, notes: 6 },
  { id: "t10", title: "Cut LCP under 2 seconds", tag: "Frontend", pri: "high", status: "todo", due: 5, who: ["do"], prog: 0, notes: 3 },
  { id: "t11", title: "Q4 launch announcement", tag: "Marketing", pri: "med", status: "progress", due: 8, who: ["nb"], prog: 0.3, notes: 1 },
  { id: "t12", title: "Dashboard analytics widgets", tag: "Frontend", pri: "high", status: "done", due: -1, who: ["io", "ad"], prog: 1, notes: 9 },
  { id: "t13", title: "Kickoff with Halcyon Labs", tag: "Marketing", pri: "med", status: "done", due: -3, who: ["tm", "lr"], prog: 1, notes: 4 },
];

const SEED_PROJECTS: Project[] = [
  { id: "p1", name: "Payments API v2", due: 8, pico: "api" },
  { id: "p2", name: "Mobile Onboarding", due: 12, pico: "flow" },
  { id: "p3", name: "Design System Audit", due: 15, pico: "dash" },
  { id: "p4", name: "Search Revamp", due: 20, pico: "speed" },
  { id: "p5", name: "Q4 Launch Site", due: 22, pico: "qa" },
];

const SEED_TEAM: Member[] = [
  { id: "m1", name: "Priya Raman", tint: "#f6c6c2", task: "Design System Tokens", state: "done" },
  { id: "m2", name: "Mateo Silva", tint: "#cdeccf", task: "Passkey Sign-in", state: "prog" },
  { id: "m3", name: "Hana Kobayashi", tint: "#cfd6f7", task: "Saved Filters for Projects", state: "pend" },
  { id: "m4", name: "Owen Mercer", tint: "#f5dfb5", task: "Marketing Site Refresh", state: "prog" },
];

const EVENTS: CalEvent[] = [
  { d: 0, from: "10:00", to: "10:30", title: "Daily stand-up", kind: "team", who: ["ea", "io", "do"] },
  { d: 0, from: "14:00", to: "16:00", title: "Check-in with Halcyon Labs", kind: "meeting", who: ["tm", "lr"] },
  { d: 1, from: "11:00", to: "12:00", title: "Design review: auth flow", kind: "review", who: ["ad", "mk", "tm"] },
  { d: 1, from: "17:00", to: "17:30", title: "Regression sign-off", kind: "deadline", who: ["ss"] },
  { d: 2, from: "09:30", to: "10:30", title: "Sprint planning", kind: "team", who: ["tm", "ea", "do", "io"] },
  { d: 3, from: "15:00", to: "16:00", title: "Passkey demo", kind: "review", who: ["ea", "tm"] },
  { d: 5, from: "13:00", to: "14:00", title: "Lunch & learn: Web Vitals", kind: "social", who: ["do", "io", "ss"] },
  { d: 6, from: "10:00", to: "11:00", title: "Search feature handoff", kind: "review", who: ["io", "ad"] },
  { d: 8, from: "16:00", to: "17:00", title: "Launch announcement due", kind: "deadline", who: ["nb", "lr"] },
  { d: 9, from: "11:00", to: "12:00", title: "Investor update", kind: "meeting", who: ["tm"] },
  { d: 12, from: "14:00", to: "15:00", title: "Retro + team lunch", kind: "social", who: ["tm", "ad", "ea", "io", "do"] },
  { d: -2, from: "10:00", to: "11:00", title: "Monorepo cleanup review", kind: "review", who: ["ad", "ea"] },
  { d: -3, from: "15:00", to: "16:00", title: "Halcyon Labs kickoff", kind: "meeting", who: ["tm", "lr"] },
  { d: -6, from: "09:00", to: "17:00", title: "Design sprint", kind: "team", who: ["ad", "mk"] },
  { d: 15, from: "10:00", to: "12:00", title: "Quarterly planning", kind: "meeting", who: ["tm", "lr", "ea"] },
  { d: 19, from: "12:00", to: "13:00", title: "Regression pass due", kind: "deadline", who: ["ss"] },
];

const NOTICES: Notice[] = [
  { id: "n1", who: "ea", verb: "moved", what: "Passkey sign-in", tail: "to In progress", ago: "5m", unread: true, view: "tasks" },
  { id: "n2", who: "ss", verb: "commented on", what: "Safari & Firefox regression pass", tail: "", ago: "32m", unread: true, view: "tasks" },
  { id: "n3", who: "ad", verb: "booked", what: "Design review: auth flow", tail: "for tomorrow", ago: "1h", unread: true, view: "calendar" },
];

const STATUSES: { id: Status; label: string; dot: string }[] = [
  { id: "todo", label: "To do", dot: "var(--fy-hatch)" },
  { id: "progress", label: "In progress", dot: "#e8a317" },
  { id: "review", label: "In review", dot: "#3b5bdb" },
  { id: "done", label: "Done", dot: "var(--fy-600)" },
];

const KINDS: Record<Kind, string> = { meeting: "Meeting", team: "Team", review: "Review", deadline: "Deadline", social: "Social" };
const PRI_LABEL: Record<Pri, string> = { high: "High", med: "Medium", low: "Low" };
const TAGS: Tag[] = ["Design", "Backend", "Frontend", "QA", "Marketing"];
const TINTS = ["#f6c6c2", "#cdeccf", "#cfd6f7", "#f5dfb5", "#e5d3f5", "#c9ebf0"];

const BARS: { d: string; full: string; v: number; kind: "plan" | "mid" | "light" | "dark" }[] = [
  { d: "S", full: "Sunday", v: 60, kind: "plan" },
  { d: "M", full: "Monday", v: 86, kind: "mid" },
  { d: "T", full: "Tuesday", v: 74, kind: "light" },
  { d: "W", full: "Wednesday", v: 96, kind: "dark" },
  { d: "T", full: "Thursday", v: 95, kind: "plan" },
  { d: "F", full: "Friday", v: 70, kind: "plan" },
  { d: "S", full: "Saturday", v: 85, kind: "plan" },
];

interface NavItem {
  id: View;
  label: string;
  icon: LucideIcon;
  full?: boolean;
}

const NAV_GROUPS: { id: string; label: string; items: NavItem[] }[] = [
  {
    id: "menu",
    label: "Menu",
    items: [
      { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
      { id: "tasks", label: "Tasks", icon: SquareCheckBig },
      { id: "calendar", label: "Calendar", icon: CalendarDays },
      { id: "analytics", label: "Analytics", icon: ChartNoAxesColumn, full: true },
      { id: "team", label: "Team", icon: Users, full: true },
    ],
  },
  {
    id: "general",
    label: "General",
    items: [
      { id: "settings", label: "Settings", icon: Settings },
      { id: "help", label: "Help", icon: LifeBuoy, full: true },
    ],
  },
];
const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

const FULL: Record<FullView, { title: string; sub: string; points: string[] }> = {
  analytics: {
    title: "Analytics",
    sub: "How the team is shipping, and where the time goes.",
    points: [
      "KPI cards with sparklines: tasks completed, hours tracked, on-time delivery, average cycle time",
      "Throughput chart against the previous period, with a 7D, 30D and 90D range",
      "Time-by-project donut and a 20-week activity heatmap",
      "Top contributors list and CSV export",
    ],
  },
  team: {
    title: "Team",
    sub: "Everyone on the workspace, what they're carrying and who's around.",
    points: [
      "A card per teammate with role, department, status and a workload meter",
      "Department filters and a live count of who is online",
      "Profile side panel with location, open tasks and assigned work",
      "Invite member dialog",
    ],
  },
  help: {
    title: "Help center",
    sub: "Answers, shortcuts, and a human when you need one.",
    points: [
      "Topic filters that narrow a searchable FAQ accordion",
      "Keyboard shortcuts reference for search and navigation",
      "A contact card for chat and email support",
    ],
  },
};

const E_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
const E_P4: [number, number, number, number] = [0.16, 1, 0.3, 1];
const E_IN: [number, number, number, number] = [0.4, 0, 1, 1];
const E_INOUT: [number, number, number, number] = [0.65, 0, 0.35, 1];

const noon = () => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d;
};
const dayOffset = (base: Date, n: number) => {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
};
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseIso = (k: string) => new Date(`${k}T12:00:00`);
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86400000);
const fmtLong = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const fmtShort = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const fmtMonth = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
const fmtDow = new Intl.DateTimeFormat("en-US", { weekday: "long" });
const fmtDowShort = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const fmtDayLong = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" });
const fmtFull = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const fmtMon = new Intl.DateTimeFormat("en-US", { month: "short" });
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
const hms = (s: number) => [s / 3600, (s % 3600) / 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, "0")).join(":");
const ms = (s: number) => [s / 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, "0")).join(":");
const ampm = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "") || "fernly";

function dueLabel(t: Task, today: Date) {
  const n = t.due;
  if (t.status === "done") return { text: fmtShort.format(dayOffset(today, n)), late: false };
  if (n < 0) return { text: `${-n}d late`, late: true };
  if (n === 0) return { text: "Today", late: true };
  if (n === 1) return { text: "Tomorrow", late: false };
  return { text: `In ${n} days`, late: false };
}

function moveTask(list: Task[], id: string, status: Status, before: string | null) {
  const t = list.find((x) => x.id === id);
  if (!t) return list;
  const rest = list.filter((x) => x.id !== id);
  const moved = { ...t, status };
  const at = before ? rest.findIndex((x) => x.id === before) : -1;
  if (at < 0) return [...rest, moved];
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
}

const STYLE = `
.fy-root{
  --fy-950:color-mix(in srgb,var(--fy-a) 46%,#000);--fy-800:color-mix(in srgb,var(--fy-a) 76%,#000);
  --fy-700:var(--fy-a);--fy-600:color-mix(in oklab,var(--fy-a) 86%,#fff);
  --fy-400:color-mix(in oklab,var(--fy-a) 60%,#fff);--fy-100:color-mix(in oklab,var(--fy-a) 13%,#fff);
  --background:#e9ebe9;--muted:#f5f6f5;--card:#fdfdfc;--card-foreground:#131a15;--foreground:#131a15;
  --muted-foreground:#646d67;--border:#e3e7e4;--ring:var(--fy-600);
  --fy-faint:#6c756f;--fy-hatch:#8d9a92;--fy-text:var(--fy-800);--fy-mark:var(--fy-700);--fy-strong:var(--fy-950);
  --fy-line:var(--fy-950);--fy-soft:var(--fy-100);--fy-mark-bg:#cdeedb;
  --fy-amber:#b06d0a;--fy-amber-bg:#fdf3e2;--fy-rose:#c23b3b;--fy-rose-bg:#fdeceb;
  --fy-shadow:0 1px 2px rgb(19 26 21/.04),0 8px 24px -12px rgb(19 26 21/.10);
  --fy-pop:0 0 0 1px var(--border),0 24px 60px -20px rgb(19 26 21/.35);
  --fy-deep:color-mix(in srgb,var(--fy-950) 55%,#000);--fy-swirl:color-mix(in srgb,var(--fy-400) 22%,transparent);
  font-family:"Plus Jakarta Sans",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  font-size:15px;line-height:1.45;color:var(--foreground);background:var(--background);
  font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;color-scheme:light;
}
.fy-root.fy-dark{
  --background:#0a0e0b;--muted:#111712;--card:#172019;--card-foreground:#e7eee9;--foreground:#e7eee9;
  --muted-foreground:#9ba69f;--border:#243029;--fy-faint:#8d9891;--fy-hatch:#5f6d65;
  --fy-text:var(--fy-400);--fy-mark:var(--fy-400);--fy-strong:color-mix(in oklab,var(--fy-400) 38%,#eef4f0);
  --fy-line:color-mix(in oklab,var(--fy-400) 60%,transparent);--fy-soft:color-mix(in oklab,var(--fy-a) 24%,#172019);
  --fy-mark-bg:color-mix(in oklab,var(--fy-a) 45%,transparent);
  --fy-amber:#f0b45a;--fy-amber-bg:rgb(240 180 90/.12);--fy-rose:#f39191;--fy-rose-bg:rgb(243 145 145/.12);
  --fy-shadow:0 1px 2px rgb(0 0 0/.3),0 14px 30px -16px rgb(0 0 0/.7);
  --fy-pop:0 0 0 1px var(--border),0 24px 60px -20px rgb(0 0 0/.8);color-scheme:dark;
}
.fy-root *,.fy-root *::before,.fy-root *::after{box-sizing:border-box}
.fy-focus:focus-visible{outline:none;box-shadow:0 0 0 3px var(--card),0 0 0 5px var(--fy-600)}
.fy-focus-in:focus-visible{outline:none;box-shadow:inset 0 0 0 2px var(--fy-600)}
.fy-scroll{scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--fy-hatch) 55%,transparent) transparent}
.fy-noscroll{scrollbar-width:none}.fy-noscroll::-webkit-scrollbar{display:none}
.fy-primary{color:#f2f8f4;background:linear-gradient(180deg,var(--fy-700),var(--fy-950))}
.fy-primary:hover{background:linear-gradient(180deg,var(--fy-600),var(--fy-800))}
.fy-ghost{color:var(--foreground);background:var(--card);box-shadow:inset 0 0 0 1.5px var(--fy-line)}
.fy-ghost:hover{background:var(--fy-soft)}
.fy-chip{box-shadow:inset 0 0 0 1.5px var(--fy-line)}.fy-chip:hover{background:var(--fy-soft)}
.fy-hero{color:#f1f8f3;background:linear-gradient(135deg,var(--fy-800) 0%,var(--fy-950) 100%);box-shadow:0 14px 30px -16px color-mix(in srgb,var(--fy-950) 70%,transparent)}
.fy-hero::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:radial-gradient(90% 80% at 100% 100%,color-mix(in srgb,var(--fy-400) 28%,transparent),transparent 60%)}
.fy-swirl{position:relative;isolation:isolate;overflow:hidden;color:#eef6f1;background:var(--fy-deep)}
.fy-swirl::before{content:"";position:absolute;inset:-40%;z-index:-1;background:
  repeating-radial-gradient(circle at 78% 70%,transparent 0 14px,var(--fy-swirl) 15px 16px),
  radial-gradient(70% 60% at 85% 85%,var(--fy-700),transparent 70%),
  radial-gradient(60% 50% at 10% 0%,var(--fy-950),transparent 70%)}
.fy-hatch{background:repeating-linear-gradient(-45deg,var(--fy-hatch) 0 2.4px,transparent 2.4px 8px);box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--fy-hatch) 35%,transparent)}
.fy-sw-hatch{background:repeating-linear-gradient(-45deg,var(--fy-hatch) 0 2px,transparent 2px 5px);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--fy-hatch) 40%,transparent)}
.fy-stem::after{content:"";position:absolute;left:50%;top:100%;width:1px;height:10px;transform:translateX(-50%);background:var(--fy-hatch)}
.fy-grid{display:grid;gap:12px;grid-template-columns:repeat(2,minmax(0,1fr));
  grid-template-areas:"s1 s2" "s3 s4" "an an" "re re" "pr pr" "tm tm" "pg pg" "tr tr"}
.fy-side{display:contents}
@media (min-width:768px){.fy-grid{gap:16px;grid-template-areas:"s1 s2" "s3 s4" "an an" "re pr" "tm tm" "pg tr"}}
@media (min-width:1280px){
  .fy-grid{grid-template-columns:repeat(12,minmax(0,1fr));grid-template-areas:
    "s1 s1 s1 s2 s2 s2 s3 s3 s3 s4 s4 s4" "an an an an an an re re re sd sd sd" "tm tm tm tm tm pg pg pg pg sd sd sd"}
  .fy-grid{flex:1}
  .fy-side{display:flex;flex-direction:column;gap:16px;grid-area:sd;min-width:0}
  .fy-side>.fy-grow{flex:1}
}
`;

export default function FernlyDashboard({
  accent: accentProp = "#1d7347",
  workspaceName = "Fernly",
  userName = "Noah Castell",
  theme: themeProp = "light",
  className = "",
}: FernlyDashboardProps) {
  const [theme, setTheme] = useState<Theme>(themeProp);
  const [accent] = useState(accentProp);
  const [view, setView] = useState<View>("dashboard");
  const dark = theme === "dark";

  return (
    <MotionConfig reducedMotion="user">
      <div className={`fy-root ${dark ? "fy-dark" : ""} w-full ${className}`} style={{ "--fy-a": accent } as CSSProperties}>
        <style>{STYLE}</style>
        <div className="mx-auto flex min-h-[100dvh] w-full max-w-[100rem] gap-[14px] p-2.5 sm:p-[14px]">
          <aside className="hidden w-[252px] flex-none flex-col rounded-[26px] bg-muted p-5 lg:flex">
            <div className="flex items-center gap-3">
              <LayoutDashboard className="h-7 w-7 text-[var(--fy-mark)]" />
              <span className="text-[22px] font-semibold tracking-[-0.03em]">{workspaceName}</span>
            </div>
            <nav className="mt-8 grid gap-1">
              {NAV.map((n) => {
                const Icon = n.icon;
                const on = n.id === view;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => setView(n.id)}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors ${on ? "bg-card font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    <Icon className="h-4 w-4" />
                    {n.label}
                  </button>
                );
              })}
            </nav>
          </aside>
          <main className="min-w-0 flex-1 rounded-[26px] bg-muted p-5">
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-semibold tracking-[-0.03em]">{userName} — {workspaceName}</h1>
              <button
                type="button"
                onClick={() => setTheme(dark ? "light" : "dark")}
                className="grid h-10 w-10 place-items-center rounded-full bg-card"
                aria-label="Toggle theme"
              >
                {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="fy-hero relative rounded-[20px] p-5">
                <p className="text-sm font-medium">Total Projects</p>
                <p className="mt-4 text-4xl font-semibold">24</p>
              </div>
              <div className="rounded-[20px] bg-card p-5 shadow-[var(--fy-shadow)]">
                <p className="text-sm font-medium">Ended Projects</p>
                <p className="mt-4 text-4xl font-semibold">10</p>
              </div>
              <div className="rounded-[20px] bg-card p-5 shadow-[var(--fy-shadow)]">
                <p className="text-sm font-medium">Running Projects</p>
                <p className="mt-4 text-4xl font-semibold">12</p>
              </div>
              <div className="rounded-[20px] bg-card p-5 shadow-[var(--fy-shadow)]">
                <p className="text-sm font-medium">Pending Projects</p>
                <p className="mt-4 text-4xl font-semibold">2</p>
              </div>
            </div>
          </main>
        </div>
      </div>
    </MotionConfig>
  );
}


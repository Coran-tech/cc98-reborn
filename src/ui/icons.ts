import {
  ALargeSmall,
  ArrowUp,
  ArrowUpRight,
  Ban,
  Baseline,
  Bold,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock,
  ClockCheck,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  Flame,
  Gauge,
  Image as ImageIcon,
  Info,
  Italic,
  Link,
  Lock,
  Mail,
  MessagesSquare,
  Minus,
  Music,
  Pause,
  PenLine,
  Pin,
  Play,
  Plus,
  Quote,
  Redo2,
  RefreshCw,
  RemoveFormatting,
  RotateCcw,
  RotateCw,
  Smile,
  Star,
  Strikethrough,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  Trash2,
  TvMinimalPlay,
  Type,
  Underline,
  Undo2,
  Video,
  X
} from "lucide";

// Pair an A with the small cancellation mark used by the font-family control.
const removeColor: typeof RemoveFormatting = [
  ["path", { d: "m3 18 6-14 6 14M5 13h8" }],
  ["path", { d: "m16 15 5 6m0-6-5 6" }]
];

const ICONS = {
  alert: CircleAlert,
  "align-center": TextAlignCenter,
  "align-left": TextAlignStart,
  "align-right": TextAlignEnd,
  "arrow-up": ArrowUp,
  "arrow-up-right": ArrowUpRight,
  ban: Ban,
  baseline: Baseline,
  bold: Bold,
  check: Check,
  "chevron-down": ChevronDown,
  "chevron-left": ChevronLeft,
  "chevron-right": ChevronRight,
  clock: Clock,
  "clock-check": ClockCheck,
  copy: Copy,
  download: Download,
  "external-link": ExternalLink,
  eye: Eye,
  "eye-off": EyeOff,
  "file-up": FileUp,
  flame: Flame,
  gauge: Gauge,
  image: ImageIcon,
  info: Info,
  italic: Italic,
  link: Link,
  lock: Lock,
  mail: Mail,
  "messages-square": MessagesSquare,
  minus: Minus,
  music: Music,
  pause: Pause,
  "pen-line": PenLine,
  pin: Pin,
  play: Play,
  plus: Plus,
  quote: Quote,
  "redo-2": Redo2,
  "refresh-cw": RefreshCw,
  "remove-color": removeColor,
  "remove-formatting": RemoveFormatting,
  "rotate-ccw": RotateCcw,
  "rotate-cw": RotateCw,
  smile: Smile,
  star: Star,
  strikethrough: Strikethrough,
  "text-size": ALargeSmall,
  "trash-2": Trash2,
  "tv-play": TvMinimalPlay,
  type: Type,
  underline: Underline,
  "undo-2": Undo2,
  video: Video,
  x: X
} as const;

export type IconName = keyof typeof ICONS;

/**
 * ASCII theme labels. They live next to the icon names so both renderers read
 * from one registry instead of maintaining separate selector maps.
 */
export const ASCII_LABELS: Record<IconName, string> = {
  alert: "[!]",
  "align-center": "[C]",
  "align-left": "[L]",
  "align-right": "[R]",
  "arrow-up": "^",
  "arrow-up-right": "[^]",
  ban: "[BAN]",
  baseline: "[A]",
  bold: "B",
  check: "[OK]",
  "chevron-down": "v",
  "chevron-left": "[<]",
  "chevron-right": "[>]",
  clock: "[LATER]",
  "clock-check": "[SAVED]",
  copy: "[C]",
  download: "[SAVE]",
  "external-link": "[^]",
  eye: "[T]",
  "eye-off": "[HIDE]",
  "file-up": "[FILE]",
  flame: "[HOT]",
  gauge: "[+/-]",
  image: "[IMG]",
  info: "[i]",
  italic: "I",
  link: "[URL]",
  lock: "[LOCK]",
  mail: "[M]",
  "messages-square": "[THREAD]",
  minus: "[-]",
  music: "[~]",
  pause: "[||]",
  "pen-line": "[E]",
  pin: "[P]",
  play: "[>]",
  plus: "[+]",
  quote: "[Q]",
  "redo-2": "[REDO]",
  "refresh-cw": "[R]",
  "remove-color": "Ax",
  "remove-formatting": "[-F]",
  "rotate-ccw": "[L]",
  "rotate-cw": "[R]",
  smile: "[EMO]",
  star: "[*]",
  strikethrough: "S",
  "text-size": "[Sz]",
  "trash-2": "[DEL]",
  "tv-play": "[BV]",
  type: "[F]",
  underline: "U",
  "undo-2": "[UNDO]",
  video: "[VID]",
  x: "[X]"
};

const SVG_NS = "http://www.w3.org/2000/svg";

export interface IconOptions {
  size?: number;
  className?: string;
}

export function createIcon(name: IconName, options: IconOptions = {}): SVGSVGElement {
  const { size = 18, className = "cc98-icon" } = options;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add(className);
  for (const [tag, attributes] of ICONS[name]) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes)) {
      child.setAttribute(key, String(value));
    }
    svg.append(child);
  }
  return svg;
}

export function setIcon(
  control: Element,
  name: IconName,
  options: IconOptions & { label?: string } = {}
): SVGSVGElement {
  const icon = createIcon(name, options);
  control.replaceChildren(icon);
  control.setAttribute("data-icon", name);
  control.setAttribute("data-cc98-ascii-glyph", ASCII_LABELS[name]);
  if (options.label) {
    control.setAttribute("aria-label", options.label);
    control.setAttribute("title", options.label);
  }
  return icon;
}

export function prependIcon(
  container: Element,
  name: IconName,
  options: IconOptions = {}
): SVGSVGElement {
  const icon = createIcon(name, options);
  container.prepend(icon);
  return icon;
}

export function replaceWithTextIcon(
  control: Element,
  name: IconName,
  fallback: string,
  options: IconOptions = {}
): void {
  if (typeof document === "undefined" || !(control instanceof Element)) {
    control.textContent = fallback;
    return;
  }
  setIcon(control, name, options);
}

export const ICON_NAMES = Object.keys(ICONS) as IconName[];

export function installLegacyIcons(): void {
  const api = Object.freeze({
    create: createIcon,
    set: setIcon,
    prepend: prependIcon,
    ascii: ASCII_LABELS,
    names: ICON_NAMES
  });
  (globalThis as unknown as { CC98RebornIcons?: typeof api }).CC98RebornIcons = api;
}

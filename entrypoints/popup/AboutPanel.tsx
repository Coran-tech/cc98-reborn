import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { aboutStarKeyframes } from "./about-star-motion";

const people = [
  {
    name: "Coran",
    role: "开发者",
    avatar: "coran-tech.jpg",
    github: "https://github.com/Coran-tech",
    forum: "https://www.cc98.org/user/id/795406"
  },
  {
    name: "EveSunMaple",
    role: "协作开发者",
    avatar: "evesunmaple.jpg",
    github: "https://github.com/EveSunMaple"
  }
];

function AboutLink({ href, label, owner }: { href: string; label: string; owner?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={owner ? owner + " 的 " + label : undefined}
      className="inline-flex items-center gap-0.5 text-xs text-accent hover:underline"
    >
      {label}
      <ArrowUpRight size={12} aria-hidden="true" focusable="false" />
    </a>
  );
}

const STAR_DURATION = 2300;

function AboutVersion({ version }: { version: string }) {
  const count = useRef(0);
  const image = useRef<HTMLImageElement>(null);
  const star = useRef<HTMLSpanElement>(null);
  const reset = useRef<number | undefined>(undefined);
  const flight = useRef<Animation | null>(null);
  const [active, setActive] = useState(false);

  useEffect(
    () => () => {
      window.clearTimeout(reset.current);
      flight.current?.cancel();
    },
    []
  );

  function dropStar() {
    if (reset.current !== undefined) return;
    count.current += 1;
    if (count.current < 10) return;
    count.current = 0;
    const mark = image.current;
    const spark = star.current;
    if (!mark || !spark) return;

    flight.current?.cancel();
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const from = mark.getBoundingClientRect();
      const to = spark.getBoundingClientRect();
      // The logo's sparkle sits at (59, 19) in its 830 × 126 viewBox.
      const x = from.left + (59 / 830) * from.width - (to.left + to.width / 2);
      const y = from.top + (19 / 126) * from.height - (to.top + to.height / 2);
      flight.current = spark.animate(aboutStarKeyframes(x, y, STAR_DURATION), {
        duration: STAR_DURATION,
        fill: "both"
      });
    }
    setActive(true);
    reset.current = window.setTimeout(() => {
      reset.current = undefined;
      setActive(false);
    }, STAR_DURATION);
  }

  return (
    <div className="flex flex-col items-start gap-1.5 py-2.5">
      <button
        type="button"
        className="about-brand-trigger w-52 max-w-full"
        data-star-active={active || undefined}
        onClick={dropStar}
      >
        <img
          ref={image}
          src={chrome.runtime.getURL("assets/brand/cc98-reborn-wordmark.svg")}
          alt="CC98 Reborn"
          width={830}
          height={126}
          className="block h-auto w-full"
          draggable={false}
        />
      </button>
      <p className="text-xs text-muted">
        当前版本 <strong className="relative z-2 text-foreground">{version}</strong>
        <span
          className="about-version-star"
          data-active={active || undefined}
          aria-hidden="true"
          ref={star}
        >
          <svg viewBox="0 0 16 16" fill="currentColor" focusable="false">
            <path d="M8 1.25c.93 3.57 3.18 5.82 6.75 6.75-3.57.93-5.82 3.18-6.75 6.75C7.07 11.18 4.82 8.93 1.25 8 4.82 7.07 7.07 4.82 8 1.25Z" />
          </svg>
        </span>
      </p>
      <span className="sr-only" role="status">
        {active ? "星星落到了版本号旁边。" : ""}
      </span>
    </div>
  );
}

export function AboutPanel({ version }: { version: string }) {
  return (
    <section
      id="cc98-popup-about"
      aria-label="关于 CC98 Reborn"
      className="about-panel absolute right-0 top-full z-20 mt-1 w-80 max-w-full divide-y divide-border rounded-xl border border-border bg-surface px-3.5 shadow-xl"
    >
      <AboutVersion version={version} />
      {people.map(({ name, role, avatar, github, forum }) => (
        <section key={name} aria-label={name} className="flex items-center gap-2.5 py-3">
          <img
            src={chrome.runtime.getURL("images/avatar/" + avatar)}
            alt=""
            width={36}
            height={36}
            className="size-9 shrink-0 rounded-full object-cover"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-sm font-semibold text-foreground">{name}</span>
              <span className="text-xs text-muted">{role}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-3">
              {forum && <AboutLink href={forum} label="CC98 主页" owner={name} />}
              <AboutLink href={github} label="GitHub 主页" owner={name} />
            </div>
          </div>
        </section>
      ))}
      <div className="py-2">
        <AboutLink href="https://github.com/Coran-tech/cc98-reborn/issues" label="Bug 反馈" />
      </div>
    </section>
  );
}

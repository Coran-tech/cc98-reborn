import { ArrowUpRight } from "lucide-react";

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

export function AboutPanel({ version }: { version: string }) {
  return (
    <section
      id="cc98-popup-about"
      aria-label="关于 CC98 Reborn"
      className="about-panel absolute right-0 top-full z-20 mt-1 w-80 max-w-full divide-y divide-border rounded-xl border border-border bg-surface px-3.5 shadow-xl"
    >
      <p className="py-2.5 text-xs text-muted">
        当前版本 <strong className="text-foreground">{version}</strong>
      </p>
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

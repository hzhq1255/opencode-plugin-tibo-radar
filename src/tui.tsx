/** @jsxImportSource @opentui/solid */

import { RGBA } from "@opentui/core";
import { Plugin } from "@opencode-ai/plugin/tui";
import { createSignal, For, onCleanup, Show } from "solid-js";

const RADAR_URL = "https://codexradar.com/";
const FETCH_TIMEOUT_MS = 10_000;
const POLL_MS = 120_000;
const CLOCK_MS = 30_000;
export const DISPLAY_POST_LIMIT = 10;

type Relevance = "direct" | "indirect" | "none";

type TiboPost = {
  id: string;
  url: string;
  datetime: string;
  timeLabel: string;
  tzLabel: string;
  relevance: Relevance;
  relevanceLabel: string;
  original: string;
  translation: string;
  phrases?: string;
};

type RadarData = {
  updatedAt?: string;
  posts: TiboPost[];
  timezone: string;
  locationLabel: string;
};

// ── Colors ───────────────────────────────────────────────
const C = {
  border: RGBA.fromHex("#3b4261"),
  title: RGBA.fromHex("#7aa2f7"),
  phase: {
    清晨: RGBA.fromHex("#7dcfff"),
    上班: RGBA.fromHex("#9ece6a"),
    可能在线: RGBA.fromHex("#e0af68"),
    睡觉: RGBA.fromHex("#565f89"),
    周末: RGBA.fromHex("#7aa2f7"),
  },
  signal: {
    direct: RGBA.fromHex("#f7768e"),
    indirect: RGBA.fromHex("#e0af68"),
    none: RGBA.fromHex("#565f89"),
  },
  keyword: RGBA.fromHex("#ff9e64"),
  summary: RGBA.fromHex("#a9b1d6"),
  dim: RGBA.fromHex("#565f89"),
  sep: RGBA.fromHex("#2f3550"),
  time: RGBA.fromHex("#c0caf8"),
};

// ── Parser ───────────────────────────────────────────────
export function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function blockText(block: string, className: string): string {
  const match = block.match(
    new RegExp(`<(\\w+) class="${className}"[^>]*>([\\s\\S]*?)</\\1>`),
  );
  return match ? stripTags(match[2]) : "";
}

function attr(block: string, name: string): string | undefined {
  const match = block.match(new RegExp(`${name}="([^"]*)"`));
  return match?.[1];
}

function parseRelevance(value: string | undefined): Relevance {
  if (value === "direct" || value === "indirect") return value;
  return "none";
}

export function parseRadar(html: string): RadarData {
  const preferred = html.match(/<section\b[^>]*\bid="tibo-updates"[^>]*>/i);
  let sectionStart = preferred?.index ?? -1;
  if (sectionStart === -1) {
    for (const candidate of html.matchAll(/<section\b[^>]*class="[^"]*\bdesktop-tibo-radar\b[^"]*"[^>]*>/gi)) {
      const start = candidate.index;
      const end = html.indexOf("</section>", start);
      if (end !== -1 && html.slice(start, end).includes('class="reset-tibo-post"')) {
        sectionStart = start;
        break;
      }
    }
  }
  const sectionEnd = sectionStart === -1 ? -1 : html.indexOf("</section>", sectionStart);
  const section = sectionStart === -1
    ? ""
    : html.slice(sectionStart, sectionEnd === -1 ? html.length : sectionEnd);

  const timezone = attr(section, "data-timezone") ?? "America/Los_Angeles";
  const locationLabel =
    attr(section, "data-location-label") ?? "旧金山湾区 / PT";

  const posts: TiboPost[] = [];
  const seen = new Set<string>();
  const liPattern = /<li class="reset-tibo-post"([\s\S]*?)<\/li>/g;
  for (const match of section.matchAll(liPattern)) {
    const block = match[1];
    const id = attr(block, "data-tibo-post-id") ?? "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const timeMatch = block.match(
      /<time datetime="([^"]*)"[^>]*>([^<]*)<\/time>/,
    );
    const phrases = blockText(block, "reset-tibo-post-phrases");
    posts.push({
      id,
      url: attr(block, "href") ?? RADAR_URL,
      datetime: timeMatch?.[1] ?? "",
      timeLabel: timeMatch?.[2] ?? "",
      tzLabel: blockText(block, "reset-tibo-post-timezone"),
      relevance: parseRelevance(attr(block, "data-reset-relevance")),
      relevanceLabel:
        blockText(block, "reset-tibo-post-relevance") || "无重置信号",
      original: blockText(block, "reset-tibo-post-original")
        .replace(/^英文原文/, "")
        .trim(),
      translation: blockText(block, "reset-tibo-post-translation")
        .replace(/^中文翻译/, "")
        .trim(),
      phrases: phrases
        ? phrases.replace(/^关键词句/, "").trim()
        : undefined,
    });
  }

  return {
    updatedAt: attr(section, "data-tibo-posts-updated-at"),
    posts,
    timezone,
    locationLabel,
  };
}

// ── Timezone status ──────────────────────────────────────
export function tiboStatus(timezone: string): { clock: string; phase: string } {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour12: false,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const parts = new Map(
    fmt.formatToParts(now).map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.get("hour")) % 24;
  const weekdayIndex = new Date(
    Date.UTC(
      Number(parts.get("year")),
      Number(parts.get("month")) - 1,
      Number(parts.get("day")),
    ),
  ).getUTCDay();
  let phase: string;
  if (weekdayIndex === 0 || weekdayIndex === 6) phase = "周末";
  else if (hour >= 7 && hour < 8) phase = "清晨";
  else if (hour >= 8 && hour < 18) phase = "上班";
  else if (hour >= 18 && hour < 23) phase = "可能在线";
  else phase = "睡觉";
  return {
    clock: `${String(hour).padStart(2, "0")}:${parts.get("minute")}`,
    phase,
  };
}

export function visiblePosts(posts: TiboPost[], limit = DISPLAY_POST_LIMIT): TiboPost[] {
  return posts.slice(0, Math.max(0, limit));
}

// ── Fetch ────────────────────────────────────────────────
async function fetchRadar(): Promise<string> {
  const res = await fetch(RADAR_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

// ── Truncate (CJK-aware) ────────────────────────────────
function trunc(text: string, width: number): string {
  let w = 0;
  let out = "";
  for (const ch of text) {
    const cw = ch.charCodeAt(0) > 0x2e7f ? 2 : 1;
    if (w + cw > width) return `${out}…`;
    out += ch;
    w += cw;
  }
  return out;
}

// ── Plugin ───────────────────────────────────────────────
export async function setup(api) {
  function PostRow(props) {
    const p = () => props.post;
    const color = () => C.signal[p().relevance];
    const marker = () =>
      p().relevance === "direct"
        ? "●"
        : p().relevance === "indirect"
          ? "◐"
          : "○";
    const summary = () => trunc(p().translation || p().original || "", 30);
    return (
      <box width="100%" flexDirection="column" paddingLeft={1} marginBottom={0}>
        <box width="100%" flexDirection="row">
          <text fg={C.time}>{p().timeLabel}</text>
          <text fg={C.dim}> </text>
          <text fg={color()}>{marker()} {p().relevanceLabel}</text>
        </box>
        <Show when={p().phrases}>
          <box width="100%" flexDirection="row" paddingLeft={1}>
            <text fg={C.dim}>└ </text>
            <text fg={C.keyword}>{trunc(p().phrases, 28)}</text>
          </box>
        </Show>
        <Show when={summary()}>
          <box width="100%" flexDirection="row" paddingLeft={1}>
            <text fg={C.dim}>{trunc(summary(), 30)}</text>
          </box>
        </Show>
      </box>
    );
  }

  function TiboPanel() {
    const [data, setData] = createSignal<RadarData | undefined>(undefined);
    const [failed, setFailed] = createSignal(false);
    const [clock, setClock] = createSignal("--:--");

    const load = async () => {
      try {
        setData(parseRadar(await fetchRadar()));
        setFailed(false);
        const d = data();
        if (d) setClock(tiboStatus(d.timezone).clock);
      } catch {
        setFailed(true);
      }
    };

    const tickClock = () => {
      const d = data();
      if (d) setClock(tiboStatus(d.timezone).clock);
    };

    void load();
    const pollTimer = setInterval(load, POLL_MS);
    const clockTimer = setInterval(tickClock, CLOCK_MS);
    onCleanup(() => {
      clearInterval(pollTimer);
      clearInterval(clockTimer);
    });

    const phaseLabel = () => {
      const d = data();
      return d ? tiboStatus(d.timezone).phase : "";
    };

    return (
      <box
        width="100%"
        flexDirection="column"
        border={true}
        borderStyle="single"
        borderColor={C.border}
        paddingTop={1}
        paddingBottom={1}
        paddingLeft={1}
        paddingRight={1}
      >
        <box width="100%" flexDirection="row" justifyContent="space-between">
          <text fg={C.title}>TIBO 雷达</text>
          <Show when={data()}>
            <text fg={C.phase[phaseLabel()]}>
              {phaseLabel()} {clock()}
            </text>
          </Show>
        </box>
        <Show
          when={data()}
          fallback={
            <text fg={C.dim}>{failed() ? "⚠ 获取失败，将重试" : "…加载中"}</text>
          }
        >
          <text fg={C.dim}>{trunc(data()?.locationLabel ?? "", 24)}</text>
          <box width="100%" marginTop={0}>
            <text fg={C.dim}>────────────────────────────</text>
          </box>
          <Show
            when={(data()?.posts.length ?? 0) > 0}
            fallback={<text fg={C.dim}>暂无动态（数据源结构可能已变化）</text>}
          >
            <For each={visiblePosts(data()?.posts ?? [])}>
              {(post) => <PostRow post={post} />}
            </For>
            <Show when={(data()?.posts.length ?? 0) > DISPLAY_POST_LIMIT}>
              <text fg={C.dim}>仅显示最近 {DISPLAY_POST_LIMIT} 条</text>
            </Show>
          </Show>
        </Show>
      </box>
    );
  }

  const disposeSidebar = api.ui.slot({
    append: "sidebar.content",
    render: () => <TiboPanel />,
  });

  return () => {
    disposeSidebar?.();
  };
}

export default Plugin.define({
  id: "omo-000-tibo-radar",
  setup,
});

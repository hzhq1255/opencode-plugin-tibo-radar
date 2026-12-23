/** @jsxImportSource @opentui/solid */

import { MouseButton } from "@opentui/core";
import { Plugin } from "@opencode/plugin/tui";
import { createSignal, For, onCleanup, Show } from "solid-js";

const RADAR_URL = "https://codexradar.com/";
const FETCH_TIMEOUT_MS = 10_000;
const POLL_MS = 120_000;
const CLOCK_MS = 30_000;
export const DISPLAY_POST_LIMIT = 10;
// 时间标签的固定列宽（"12月20日 06:21" = 14 列 + 1 列间隙），保证信号标记起始列稳定。
const TIME_COL_WIDTH = 15;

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
  return text;
}

// ── Plugin ───────────────────────────────────────────────
export async function setup(ctx: Plugin.Context) {
  // Reactive theme accessor: reading inside render keeps colors live when
  // the theme or mode switches (same pattern as opencode-plugin-agentbar).
  const T = () => ctx.theme;

  // 直接信号=需要关注（warning 暖色，不用 error 红——重置是预告不是故障）；
  // 间接相关=相关背景（info）；无信号=安静（faint）。
  const signalColor = (relevance: Relevance) => {
    const t = T();
    if (relevance === "direct") return t.text.feedback.warning.base;
    if (relevance === "indirect") return t.text.feedback.info.base;
    return t.text.faint;
  };

  const marker = (relevance: Relevance) =>
    relevance === "direct" ? "●" : relevance === "indirect" ? "◐" : "○";

  // ── Shared data (sidebar + timeline dialog) ────────────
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

  // ── Sidebar panel (compact timeline) ───────────────────
  function PostRow(props) {
    const p = () => props.post;
    const color = () => signalColor(p().relevance);
    const summary = () => trunc(p().translation || p().original || "", 32);
    return (
      <box width="100%" flexDirection="column" marginBottom={0}>
        <box width="100%" flexDirection="row">
          <text width={TIME_COL_WIDTH} fg={T().text.base}>{p().timeLabel}</text>
          <text fg={color()}>{marker(p().relevance)} {p().relevanceLabel}</text>
        </box>
        <Show when={p().phrases}>
          <box width="100%" flexDirection="row" paddingLeft={2}>
            <text fg={T().text.faint}>└ </text>
            <text fg={T().text.base}><b>{trunc(p().phrases, 30)}</b></text>
          </box>
        </Show>
        <Show when={summary()}>
          <box width="100%" flexDirection="row" paddingLeft={2}>
            <text fg={T().text.muted}>{trunc(summary(), 32)}</text>
          </box>
        </Show>
      </box>
    );
  }

  function TiboPanel() {
    return (
      <box
        width="100%"
        flexDirection="column"
        marginTop={1}
        onMouseUp={(event) => {
          // 左键松开时打开（与 agentbar 一致：按下后松开落在弹窗外不会立即关闭）。
          if (event.button !== MouseButton.LEFT) return;
          event.stopPropagation();
          openTimeline();
        }}
      >
        <box width="100%" flexDirection="row" justifyContent="space-between">
          <text fg={T().text.base}><b>TIBO 雷达</b></text>
          <Show when={data()}>
            <text fg={T().text.muted}>
              {phaseLabel()} {clock()}
            </text>
          </Show>
        </box>
        <Show
          when={data()}
          fallback={
            <text fg={T().text.muted}>{failed() ? "⚠ 获取失败，将重试" : "…加载中"}</text>
          }
        >
          <box width="100%" marginBottom={1}>
            <text fg={T().text.muted}>{trunc(data()?.locationLabel ?? "", 24)}</text>
          </box>
          <Show
            when={(data()?.posts.length ?? 0) > 0}
            fallback={<text fg={T().text.muted}>暂无动态（数据源结构可能已变化）</text>}
          >
            <For each={visiblePosts(data()?.posts ?? [])}>
              {(post) => <PostRow post={post} />}
            </For>
            <Show when={(data()?.posts.length ?? 0) > DISPLAY_POST_LIMIT}>
              <text fg={T().text.faint}>仅显示最近 {DISPLAY_POST_LIMIT} 条 · 点击或 /tibo 查看全部</text>
            </Show>
          </Show>
        </Show>
      </box>
    );
  }

  // ── Timeline dialog (full posts, /tibo) ────────────────
  function PostDetail(props) {
    const p = () => props.post;
    const sel = () => props.isSelected;
    return (
      <box
        width="100%"
        flexDirection="column"
        backgroundColor={sel() ? T().background.raised.base : undefined}
        onMouseUp={(event) => {
          if (event.button !== MouseButton.LEFT) return;
          event.stopPropagation();
          props.onSelect?.();
        }}
      >
        <box width="100%" flexDirection="row">
          <text fg={T().text.base}>{sel() ? "› " : "  "}</text>
          <text width={TIME_COL_WIDTH} fg={T().text.base}>{p().timeLabel}</text>
          <text fg={signalColor(p().relevance)}>{marker(p().relevance)} {p().relevanceLabel}</text>
          <Show when={p().tzLabel}>
            <text fg={T().text.faint}> · {p().tzLabel}</text>
          </Show>
        </box>
        <Show when={p().phrases}>
          <box width="100%" flexDirection="row" paddingLeft={4}>
            <text fg={T().text.faint}>└ </text>
            <text fg={T().text.base}><b>{p().phrases}</b></text>
          </box>
        </Show>
        <Show when={p().translation}>
          <box width="100%" flexDirection="row" paddingLeft={4}>
            <text fg={T().text.muted}>{p().translation}</text>
          </box>
        </Show>
        <Show when={p().original}>
          <box width="100%" flexDirection="row" paddingLeft={4}>
            <text fg={T().text.faint}>{p().original}</text>
          </box>
        </Show>
      </box>
    );
  }

  function Timeline() {
    const [index, setIndex] = createSignal(0);
    const posts = () => data()?.posts ?? [];
    const count = () => posts().length;
    const selected = () => Math.max(0, Math.min(index(), Math.max(0, count() - 1)));
    // 每条动态最多 4 行（时间行 + 关键词 + 翻译 + 原文），预留 8 行给头部和页脚。
    const page = () => Math.max(1, Math.floor((ctx.renderer.height - 8) / 4));
    const offset = () => Math.floor(selected() / page()) * page();
    const move = (step: number) =>
      setIndex(Math.max(0, Math.min(count() - 1, selected() + step)));
    const turnPage = (direction: -1 | 1) => {
      const target = offset() + direction * page();
      if (target >= 0 && target < count()) setIndex(target);
    };

    // 该层随对话框销毁自动解绑（由组件拥有的 reactive layer）。
    ctx.keymap.layer(() => ({
      mode: "global",
      priority: 100,
      commands: [
        { bind: "up", run: () => move(-1) },
        { bind: "down", run: () => move(1) },
        { bind: "pageup", run: () => turnPage(-1) },
        { bind: "pagedown", run: () => turnPage(1) },
        { bind: "escape", run: () => ctx.ui.dialog.clear() },
      ],
    }));

    const updatedLabel = () => {
      const u = data()?.updatedAt;
      if (!u) return "";
      const d = new Date(u);
      if (Number.isNaN(d.getTime())) return "";
      const fmt = new Intl.DateTimeFormat("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "UTC",
      });
      return `${fmt.format(d)} UTC`;
    };

    return (
      <box flexDirection="column" height="100%">
        <box width="100%" flexDirection="row" justifyContent="space-between" marginBottom={1}>
          <text fg={T().text.base}><b>TIBO 雷达 · 时间线</b></text>
          <Show when={data()}>
            <text fg={T().text.muted}>共 {count()} 条{updatedLabel() ? ` · 更新 ${updatedLabel()}` : ""}</text>
          </Show>
        </box>
        <Show
          when={count() > 0}
          fallback={
            <text fg={T().text.muted}>{failed() ? "⚠ 获取失败，将重试" : "…加载中"}</text>
          }
        >
          <For each={posts().slice(offset(), offset() + page())}>
            {(post, i) => (
              <PostDetail
                post={post}
                isSelected={offset() + i() === selected()}
                onSelect={() => setIndex(offset() + i())}
              />
            )}
          </For>
        </Show>
        <box width="100%" flexDirection="row" justifyContent="space-between" marginTop={1}>
          <text fg={T().text.faint}>↑↓ 选择 · pgup/pgdn 翻页 · esc 关闭</text>
          <Show when={count() > 0}>
            <text fg={T().text.faint}>{Math.floor(offset() / page()) + 1}/{Math.ceil(count() / page())}</text>
          </Show>
        </box>
      </box>
    );
  }

  function openTimeline() {
    ctx.ui.dialog.show(() => <Timeline />);
    ctx.ui.dialog.set({ size: "xlarge", centered: true });
  }

  ctx.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "omo-tibo-radar.timeline",
        title: "TIBO 雷达时间线",
        group: "TIBO 雷达",
        palette: true,
        slash: { name: "tibo", aliases: ["tibo-radar"] },
        run: () => openTimeline(),
      },
    ],
  }));

  const disposeSidebar = ctx.ui.slot({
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

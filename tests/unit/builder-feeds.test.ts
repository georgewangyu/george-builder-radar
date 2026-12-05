import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

const feedMarkdown = `# Example feed

Snapshot: October 12 at 09:00 PDT. Counters are not adoption.

## Late-Breaking AI Signal

[Model access](https://example.com/model) opened at 17:00.

Quota claims have not been independently tested.

## Late-Breaking AI Signal Mixed

No independent runtime validation was performed.

- **Second update**
  - Why it matters: Preserve the structured item.
  - Source: https://example.com/second

Interval growth does not establish acceleration.

## Top Signals

- **Existing signal**
  - Why it matters: Keep this signal.
  - Source: https://example.com/existing

Coverage is incomplete; missing data is not zero.

## GitHub / Repo Radar

- Repo: Existing repository
  - Why builders should care: Keep the existing card format.
  - Source: https://github.com/example/existing

## Official AI / Devtool Updates

- [Research](https://example.com/research): evaluator compute is excluded.

## Source Receipts

- Current follower counts are denominator proxies.
`;

let workspace = "";
let previousCwd = "";

const archiveCases = [
  ["2026-11-18", 15, "NVIDIA/SkillEvaluator", "https://github.com/NVIDIA/SkillEvaluator"],
  ["2026-11-19", 5, "Modern Web Guidance", "https://github.com/GoogleChrome/modern-web-guidance-src"],
  ["2026-11-20", 5, "FFmpeg Skill", "https://github.com/kajisho5/ffmpeg-skill"],
] as const;

beforeAll(() => {
  previousCwd = process.cwd();
  workspace = mkdtempSync(path.join(tmpdir(), "builder-feed-context-"));
  mkdirSync(path.join(workspace, "feeds/2026/10"), { recursive: true });
  writeFileSync(path.join(workspace, "feeds/2026/10/2026-10-12.md"), feedMarkdown);
  mkdirSync(path.join(workspace, "feeds/2026/11"), { recursive: true });
  for (const [date] of archiveCases) {
    const archivePath = path.join("feeds/2026/11", `${date}.md`);
    copyFileSync(path.join(previousCwd, archivePath), path.join(workspace, archivePath));
  }
  process.chdir(workspace);
});

afterAll(() => {
  process.chdir(previousCwd);
  rmSync(workspace, { recursive: true, force: true });
});

describe("builder feed parsing", () => {
  test("keeps late-breaking signals, snapshot and qualification paragraphs", async () => {
    vi.resetModules();
    const { feedById } = await import("@/lib/builder-feeds");
    const feed = feedById("2026-10-12");
    if (!feed) throw new Error("feed not found");
    expect(feed.signals.length).toBe(3);
    expect(feed.signals[0].title).toBe("Model access");
    expect(feed.signals[0].why).toMatch(/Quota claims have not been independently tested/);
    expect(feed.summary).toMatch(/Keep this signal/);
    const context = feed.context.map((entry) => entry.paragraphs.join(" ")).join(" ");
    expect(context).toMatch(/Counters are not adoption/);
    expect(context).toMatch(/Coverage is incomplete/);
    expect(context).toMatch(/evaluator compute is excluded/);
    expect(context).toMatch(/denominator proxies/);
    expect(context).toMatch(/No independent runtime validation was performed/);
    expect(context).toMatch(/Interval growth does not establish acceleration/);
    expect(feed.signals.some((signal) => signal.why.includes("Preserve the structured item"))).toBe(true);
    expect(feed.context.flatMap((entry) => entry.sources).includes("https://example.com/research")).toBe(true);
    expect(context.includes("Keep this signal")).toBe(false);
  });

  test.each(archiveCases)("restores repository cards for %s", async (date, count, title, source) => {
    vi.resetModules();
    const { feedById } = await import("@/lib/builder-feeds");
    const feed = feedById(date)!;

    expect(feed.repos).toHaveLength(count);
    expect(feed.repos[0]).toMatchObject({ title, source });
    expect(feed.repos.every((repo) => repo.description && repo.source)).toBe(true);
    const repoContext = feed.context.find((field) => field.title === "GitHub / Repo Radar");
    expect(repoContext?.paragraphs.join(" ") ?? "").not.toContain(title);
    if (date === "2026-11-18") {
      expect(repoContext?.paragraphs.join(" ")).toContain("D/W are displayed Trending gains");
      expect(feed.repos[0].description).toContain("Skill quality and behavioral effect");
      expect(feed.repos[0].description).toContain("3,577 /503");
    }
  });

  test("keeps labeled repository bullets", async () => {
    vi.resetModules();
    const { feedById } = await import("@/lib/builder-feeds");
    expect(feedById("2026-10-12")?.repos).toEqual([{
      title: "Existing repository",
      description: "Keep the existing card format.",
      source: "https://github.com/example/existing",
    }]);
  });
});

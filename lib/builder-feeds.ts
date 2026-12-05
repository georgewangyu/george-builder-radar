import { existsSync, readdirSync, readFileSync } from "fs";
import path from "path";
import { extractUrls } from "./source-links";

export type BuilderSignal = {
  title: string;
  why: string;
  source: string;
};

export type BuilderItem = {
  title: string;
  description: string;
  source: string;
};

export type BuilderFeed = {
  id: string;
  title: string;
  date: string;
  status: "latest" | "archive";
  summary: string;
  sourcePath: string;
  markdown: string;
  signals: BuilderSignal[];
  xNotes: BuilderItem[];
  repos: BuilderItem[];
  launches: BuilderItem[];
  takeaways: string[];
  context: { title: string; paragraphs: string[]; sources: string[] }[];
};

const feedsRoot = path.join(process.cwd(), "feeds");
const repositoryHeading = "GitHub / Repo Radar";

function slugify(input: string) {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function firstLineFor(markdown: string, prefix: string) {
  return markdown
    .split("\n")
    .find((line) => line.trim().startsWith(prefix))
    ?.trim()
    .replace(prefix, "")
    .trim();
}

function section(markdown: string, heading: string) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);

  if (start === -1) return "";

  const sectionLines: string[] = [];

  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    sectionLines.push(line);
  }

  return sectionLines.join("\n").trim();
}

function bulletBlocks(sectionText: string) {
  const blocks: string[] = [];
  let current: string[] = [];

  for (const line of sectionText.split("\n")) {
    if (line.startsWith("- ")) {
      if (current.length > 0) blocks.push(current.join("\n"));
      current = [line];
    } else if (current.length > 0 && (line.startsWith("  ") || line.trim() === "")) {
      current.push(line);
    }
  }

  if (current.length > 0) blocks.push(current.join("\n"));
  return blocks;
}

function escapeRegExp(input: string) {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isFieldLine(line: string) {
  return /^\s*- [^:]+:\s*/.test(line);
}

function valueFrom(block: string, label: string) {
  const lines = block.split(/\r?\n/);
  const pattern = new RegExp(`^\\s*- ${escapeRegExp(label)}:\\s*(.*)$`);
  const start = lines.findIndex((line) => pattern.test(line));

  if (start === -1) return "";

  const firstValue = lines[start].match(pattern)?.[1]?.trim();
  const parts = firstValue ? [firstValue] : [];

  for (const line of lines.slice(start + 1)) {
    if (isFieldLine(line) || line.startsWith("- ")) break;

    const value = line.trim();
    if (value) parts.push(value);
  }

  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function plainText(text: string) {
  return text
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function signalFromBlock(block: string): BuilderSignal {
  const first = block.split(/\r?\n/)[0].replace(/^- (?:Signal:\s*)?/, "");
  const fallbackTitle = first.match(/^\*\*(.+?)\*\*/)?.[1]
    || first.match(/^\[([^\]]+)\]/)?.[1]
    || first.split(/\.\s/)[0];
  return {
    title: plainText(fallbackTitle || valueFrom(block, "Signal")),
    why: plainText(valueFrom(block, "Why it matters") || block.replace(/^- /, "")),
    source: valueFrom(block, "Source")
      || extractUrls(block).join(" "),
  };
}

function parseSignals(markdown: string) {
  const topSignals = bulletBlocks(section(markdown, "Top Signals"))
    .map(signalFromBlock)
    .filter((item) => item.title);

  const lateHeadings = markdown.split(/\r?\n/)
    .filter((line) => line.startsWith("## Late-Breaking AI Signal"))
    .map((line) => line.slice(3));
  const lateSignals = lateHeadings.flatMap((heading) => {
    const content = section(markdown, heading);
    const blocks = bulletBlocks(content);
    return (blocks.length > 0 ? blocks : [content])
      .filter((block) => block.trim())
      .map(signalFromBlock);
  });

  return { signals: [...lateSignals, ...topSignals], summarySignal: topSignals[0] || lateSignals[0] };
}

function parseItems(markdown: string, heading: string, titleLabel: string, descriptionLabels: string[]) {
  return bulletBlocks(section(markdown, heading))
    .map((block) => {
      const title = valueFrom(block, titleLabel) || block.split("\n")[0]?.replace(/^- /, "").trim();
      const description =
        descriptionLabels.map((label) => valueFrom(block, label)).find(Boolean)
        || plainText(block.replace(/^- /, ""));
      const source = valueFrom(block, "Source")
        || extractUrls(block).join(" ");

      return { title, description, source };
    })
    .filter((item) => item.title);
}

function tableCells(line: string) {
  const row = line.trim();
  if (!row.startsWith("|") || !row.endsWith("|")) return [];
  return row.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function parseRepositoryTable(markdown: string) {
  const lines = section(markdown, repositoryHeading).split("\n");
  const start = lines.findIndex((line, index) => {
    const headings = tableCells(line);
    const separator = tableCells(lines[index + 1] ?? "");
    return headings[0] === "Repository" && headings.at(-1) === "Why study it"
      && separator.length === headings.length && separator.every((cell) => /^:?-{3,}:?$/.test(cell));
  });
  const items: BuilderItem[] = [];
  if (start === -1) return { items, markdown: "" };

  const headings = tableCells(lines[start]);
  for (const line of lines.slice(start + 2)) {
    const cells = tableCells(line);
    const title = plainText(cells[0] ?? "");
    const [source] = extractUrls(cells[0] ?? "");
    if (cells.length !== headings.length || !title || !source) break;
    const metrics = headings.slice(1, -1).map((label, index) => `${label} ${cells[index + 1]}`);
    const description = [plainText(cells.at(-1) ?? ""), ...metrics].filter(Boolean).join(" · ");
    items.push({ title, description, source });
  }

  return { items, markdown: items.length ? lines.slice(start, start + 2 + items.length).join("\n") : "" };
}

function parseContext(markdown: string, repositoryTable: string) {
  const context: BuilderFeed["context"] = [];
  const intro = markdown.split(/^## /m)[0].replace(/^# .+\n/, "").trim();
  if (intro) {
    context.push({ title: "Snapshot", paragraphs: [plainText(intro)], sources: [] });
  }
  const structured = new Set([
    "Top Signals", "X Builder Notes", repositoryHeading, "Launch Radar",
    "Builder Takeaways",
  ]);
  for (const match of markdown.matchAll(/^## (.+)$/gm)) {
    const title = match[1].trim();
    let content = section(markdown, title);
    if (title === repositoryHeading && repositoryTable) content = content.replace(repositoryTable, "");
    const isLate = title.startsWith("Late-Breaking AI Signal");
    if (isLate && bulletBlocks(content).length === 0) continue;
    if (structured.has(title) || isLate) {
      for (const block of bulletBlocks(content)) content = content.replace(block, "");
    }
    const paragraphs = content.split(/\n\s*\n/)
      .map((paragraph) => plainText(paragraph.replace(/^- /gm, "")))
      .filter(Boolean);
    if (paragraphs.length) {
      context.push({
        title,
        paragraphs,
        sources: extractUrls(content),
      });
    }
  }
  return context;
}

function parseTakeaways(markdown: string) {
  return bulletBlocks(section(markdown, "Builder Takeaways"))
    .map((block) => block.replace(/^- /, "").replace(/\n\s+/g, " ").trim())
    .filter(Boolean);
}

function feedPaths() {
  if (!existsSync(feedsRoot)) return [];

  return readdirSync(feedsRoot, { recursive: true, encoding: "utf8" })
    .filter(
      (entry): entry is string =>
        /^\d{4}\/\d{2}\/\d{4}-\d{2}-\d{2}\.md$/.test(entry),
    )
    .map((entry) => path.join(feedsRoot, entry))
    .sort();
}

function parseFeed(filePath: string): BuilderFeed {
  const markdown = readFileSync(filePath, "utf8");
  const fileName = path.basename(filePath, ".md");
  const title = markdown.match(/^# (.+)$/m)?.[1]?.trim() || "George's Builder Radar";
  const { signals, summarySignal } = parseSignals(markdown);
  const repositoryTable = parseRepositoryTable(markdown);
  const date = fileName.match(/\d{4}-\d{2}-\d{2}/)?.[0] || fileName;
  const summary =
    summarySignal?.why ||
    firstLineFor(markdown, "Updated") ||
    "A public-safe builder digest from George's morning routine.";

  return {
    id: slugify(fileName),
    title,
    date,
    status: "archive",
    summary,
    sourcePath: path.relative(process.cwd(), filePath),
    markdown,
    signals,
    xNotes: parseItems(markdown, "X Builder Notes", "Account / post", [
      "Public-safe read",
    ]),
    repos: [
      ...parseItems(markdown, repositoryHeading, "Repo", ["Why builders should care", "What it does"]),
      ...repositoryTable.items,
    ],
    launches: parseItems(markdown, "Launch Radar", "Product / launch", [
      "Signal",
      "Wedge",
    ]),
    takeaways: parseTakeaways(markdown),
    context: parseContext(markdown, repositoryTable.markdown),
  };
}

export const feeds = feedPaths()
  .map(parseFeed)
  .sort((left, right) => right.date.localeCompare(left.date))
  .map((feed, index) => ({
    ...feed,
    status: index === 0 ? "latest" as const : "archive" as const,
  }));

export const latestFeed = feeds[0];

export function feedById(id: string) {
  return feeds.find((feed) => feed.id === id);
}

export const allSources = Array.from(
  new Set(
    feeds.flatMap((feed) => [
      ...feed.signals.map((item) => item.source),
      ...feed.xNotes.map((item) => item.source),
      ...feed.repos.map((item) => item.source),
      ...feed.launches.map((item) => item.source),
    ]).filter(Boolean),
  ),
);

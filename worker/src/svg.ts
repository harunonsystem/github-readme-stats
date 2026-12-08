import type {
  StatsData,
  ThemeName,
  TopLangsData,
  TopLangsLayout,
} from "./types.ts";

interface ThemePalette {
  bg: string;
  title: string;
  text: string;
  icon: string;
  border: string;
}

const THEMES: Record<ThemeName, ThemePalette> = {
  merko: {
    bg: "#0a0f0b",
    title: "#abd200",
    text: "#68b587",
    icon: "#b7d364",
    border: "#e4e2e2",
  },
};

export const FALLBACK_LANG_COLOR = "#858585";
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function sanitizeHexColor(color: string | null | undefined): string {
  if (typeof color === "string" && HEX_COLOR_RE.test(color)) {
    return color;
  }
  return FALLBACK_LANG_COLOR;
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0";
  if (n >= 1000) {
    return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(n));
}

export function formatLowerBoundNumber(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0+";
  if (n >= 1000) {
    const flooredTenths = Math.floor(n / 100) / 10;
    return `${flooredTenths.toFixed(1).replace(/\.0$/, "")}k+`;
  }
  return `${Math.floor(n)}+`;
}

function charUnits(ch: string): number {
  const code = ch.codePointAt(0) ?? 0;
  if (code > 0x2e7f) return 1.25;
  if ("ilI1!.,:;|'` ".includes(ch)) return 0.45;
  if ("WM".includes(ch)) return 1.05;
  if ("mwQGOCDU@#%".includes(ch)) return 0.9;
  if (ch >= "A" && ch <= "Z") return 0.8;
  return 0.62;
}

function textUnits(text: string): number {
  let total = 0;
  for (const ch of Array.from(text)) {
    total += charUnits(ch);
  }
  return total;
}

export function truncateText(text: string, maxUnits: number): string {
  const chars = Array.from(text);
  const outChars: string[] = [];
  let used = 0;
  const ellipsisUnits = 1.0;

  for (const ch of chars) {
    const w = charUnits(ch);
    if (used + w > maxUnits) {
      while (outChars.length > 0 && used + ellipsisUnits > maxUnits) {
        const removed = outChars.pop();
        if (removed !== undefined) {
          used -= charUnits(removed);
        }
      }
      return `${outChars.join("")}…`;
    }
    outChars.push(ch);
    used += w;
  }
  return text;
}

interface StatRow {
  label: string;
  value: string;
  iconPath: string;
}

const STAT_ICONS = {
  stars:
    "M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z",
  commits:
    "M11.93 8.5a4.002 4.002 0 0 1-7.86 0H.75a.75.75 0 0 1 0-1.5h3.32a4.002 4.002 0 0 1 7.86 0h3.32a.75.75 0 0 1 0 1.5Zm-1.43-.75a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z",
  prs: "M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z",
  issues:
    "M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z",
  contributed:
    "M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8Z",
  lock: "M4 4a4 4 0 0 1 8 0v2h.25c.966 0 1.75.784 1.75 1.75v5.5A1.75 1.75 0 0 1 12.25 15h-8.5A1.75 1.75 0 0 1 2 13.25v-5.5C2 6.784 2.784 6 3.75 6H4Zm8.25 3.5h-8.5a.25.25 0 0 0-.25.25v5.5c0 .138.112.25.25.25h8.5a.25.25 0 0 0 .25-.25v-5.5a.25.25 0 0 0-.25-.25ZM10.5 6V4a2.5 2.5 0 1 0-5 0v2Z",
};

export function renderStatsCard(
  data: StatsData,
  options: { showIcons: boolean; theme: ThemeName },
): string {
  const palette = THEMES[options.theme];
  const width = 450;
  const innerWidth = width - 50;
  const headerFontSize = 18;
  const titleSuffix = "'s GitHub Stats";
  const rawDisplayName = data.displayName || data.username;
  const suffixUnits = textUnits(titleSuffix);
  const maxNameUnits = Math.max(1, innerWidth / headerFontSize - suffixUnits);
  const fullTitleText = `${escapeXml(rawDisplayName)}${titleSuffix}`;
  const clippedTitleText = `${escapeXml(truncateText(rawDisplayName, maxNameUnits))}${titleSuffix}`;

  const rows: StatRow[] = [
    {
      label: "Total Stars Earned:",
      value: formatNumber(data.totalStars),
      iconPath: STAT_ICONS.stars,
    },
    {
      label: "Total Commits:",
      value: data.commitsTruncated
        ? formatLowerBoundNumber(data.totalCommits)
        : formatNumber(data.totalCommits),
      iconPath: STAT_ICONS.commits,
    },
  ];

  if (typeof data.privateContribs === "number") {
    rows.push({
      label: "Private Contribs:",
      value: formatNumber(data.privateContribs),
      iconPath: STAT_ICONS.lock,
    });
  }

  rows.push(
    {
      label: "Total PRs:",
      value: formatNumber(data.totalPRs),
      iconPath: STAT_ICONS.prs,
    },
    {
      label: "Total Issues:",
      value: formatNumber(data.totalIssues),
      iconPath: STAT_ICONS.issues,
    },
    {
      label: "Contributed to:",
      value: formatNumber(data.contributedTo),
      iconPath: STAT_ICONS.contributed,
    },
  );

  const height = 70 + rows.length * 25;
  const labelX = options.showIcons ? 25 : 0;
  const valueX = 240;

  const rowsSvg = rows
    .map((row, idx) => {
      const y = idx * 25;
      const iconSvg = options.showIcons
        ? `<svg x="0" y="0" width="16" height="16" viewBox="0 0 16 16" fill="${palette.icon}"><path fill-rule="evenodd" d="${row.iconPath}"/></svg>`
        : "";
      return `<g transform="translate(0, ${y})">${iconSvg}<text x="${labelX}" y="12.5" class="stat bold">${escapeXml(row.label)}</text><text x="${valueX}" y="12.5" class="stat bold">${escapeXml(row.value)}</text></g>`;
    })
    .join("");

  return [
    `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="card-title">`,
    `<title id="card-title">${fullTitleText}</title>`,
    `<style>`,
    `.header { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.title}; }`,
    `.stat { font: 600 14px 'Segoe UI', Ubuntu, 'Helvetica Neue', Sans-Serif; fill: ${palette.text}; }`,
    `.bold { font-weight: 700; }`,
    `</style>`,
    `<defs><clipPath id="stats-title-clip"><rect x="0" y="-20" width="400" height="28"/></clipPath></defs>`,
    `<rect x="0.5" y="0.5" rx="4.5" height="${height - 1}" width="${width - 1}" fill="${palette.bg}" stroke="${palette.border}" stroke-opacity="1"/>`,
    `<g transform="translate(25, 35)" clip-path="url(#stats-title-clip)"><text x="0" y="0" class="header">${clippedTitleText}</text></g>`,
    `<g transform="translate(25, 60)">${rowsSvg}</g>`,
    `</svg>`,
  ].join("");
}

export function renderTopLangsCard(
  data: TopLangsData,
  options: { layout: TopLangsLayout; theme: ThemeName },
): string {
  const palette = THEMES[options.theme];
  const width = 360;
  const languages = data.languages;
  const rowsCount = Math.max(1, Math.ceil(languages.length / 2));
  const height = languages.length === 0 ? 120 : 105 + rowsCount * 24;
  const barWidth = width - 50;
  const colGap = 16;
  const colWidth = (barWidth - colGap) / 2;
  const colStep = colWidth + colGap;
  const langNameX = 15;
  const pctReservedWidth = 48;
  const langNameMaxWidth = colWidth - langNameX - pctReservedWidth;
  const langNameMaxUnits = langNameMaxWidth / 11;

  if (languages.length === 0) {
    return [
      `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="langs-title">`,
      `<title id="langs-title">Most Used Languages</title>`,
      `<style>`,
      `.header { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.title}; }`,
      `.lang-name { font: 400 11px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.text}; }`,
      `</style>`,
      `<rect x="0.5" y="0.5" rx="4.5" height="${height - 1}" width="${width - 1}" fill="${palette.bg}" stroke="${palette.border}"/>`,
      `<g transform="translate(25, 35)"><text x="0" y="0" class="header">Most Used Languages</text></g>`,
      `<g transform="translate(25, 70)"><text x="0" y="0" class="lang-name">No language data available.</text></g>`,
      `</svg>`,
    ].join("");
  }

  let currentX = 0;
  const barSegments = languages
    .map((lang, idx) => {
      const segWidth =
        idx === languages.length - 1
          ? Math.max(0, barWidth - currentX)
          : (lang.percentage / 100) * barWidth;
      const color = sanitizeHexColor(lang.color);
      const rect = `<rect x="${currentX.toFixed(2)}" y="0" width="${segWidth.toFixed(2)}" height="8" fill="${color}"/>`;
      currentX += segWidth;
      return rect;
    })
    .join("");

  const legendItems = languages
    .map((lang, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = col * colStep;
      const y = row * 24;
      const color = sanitizeHexColor(lang.color);
      const displayLang = truncateText(lang.name, langNameMaxUnits);
      const pctText = `${lang.percentage.toFixed(2)}%`;
      return `<g transform="translate(${x}, ${y})"><circle cx="5" cy="6" r="5" fill="${color}"/><text x="${langNameX}" y="10" class="lang-name" clip-path="url(#lang-col-${col}-clip)">${escapeXml(displayLang)}</text><text x="${colWidth}" y="10" text-anchor="end" class="lang-name">${pctText}</text></g>`;
    })
    .join("");

  return [
    `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="langs-title">`,
    `<title id="langs-title">Most Used Languages</title>`,
    `<style>`,
    `.header { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.title}; }`,
    `.lang-name { font: 400 11px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.text}; }`,
    `</style>`,
    `<defs>`,
    `<clipPath id="progress-clip"><rect x="0" y="0" width="${barWidth}" height="8" rx="4"/></clipPath>`,
    `<clipPath id="lang-col-0-clip"><rect x="${langNameX}" y="-4" width="${langNameMaxWidth}" height="20"/></clipPath>`,
    `<clipPath id="lang-col-1-clip"><rect x="${langNameX}" y="-4" width="${langNameMaxWidth}" height="20"/></clipPath>`,
    `</defs>`,
    `<rect x="0.5" y="0.5" rx="4.5" height="${height - 1}" width="${width - 1}" fill="${palette.bg}" stroke="${palette.border}"/>`,
    `<g transform="translate(25, 35)"><text x="0" y="0" class="header">Most Used Languages</text></g>`,
    `<g transform="translate(25, 55)">`,
    `<g clip-path="url(#progress-clip)">${barSegments}</g>`,
    `</g>`,
    `<g transform="translate(25, 80)">${legendItems}</g>`,
    `</svg>`,
  ].join("");
}

export function renderErrorCard(
  title: string,
  message: string,
  theme: ThemeName = "merko",
): string {
  const palette = THEMES[theme];
  const width = 450;
  const height = 120;
  const safeTitle = escapeXml(title);
  const safeMessage = escapeXml(message);

  return [
    `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="err-title">`,
    `<title id="err-title">${safeTitle}</title>`,
    `<style>`,
    `.header { font: 600 16px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.title}; }`,
    `.msg { font: 400 13px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${palette.text}; }`,
    `</style>`,
    `<rect x="0.5" y="0.5" rx="4.5" height="${height - 1}" width="${width - 1}" fill="${palette.bg}" stroke="${palette.border}"/>`,
    `<g transform="translate(25, 40)"><text x="0" y="0" class="header">${safeTitle}</text></g>`,
    `<g transform="translate(25, 72)"><text x="0" y="0" class="msg">${safeMessage}</text></g>`,
    `</svg>`,
  ].join("");
}

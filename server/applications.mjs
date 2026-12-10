import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { applicationsDir } from "./config.mjs";

// 선택 기능: SOLOS_APPLICATIONS_DIR이 설정된 경우 연도별 지원 현황표와 README의 "다음 할 일"을 읽기만 한다.
const ENDED = /불합격|포기|미제출|취소|지원 안 함|메모만/;
const plain = (s) =>
  s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "")
    .trim();
const clip = (s, n = 280) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export const applicationsEnabled = () => Boolean(applicationsDir());

function nextTodo(base, readme) {
  const file = resolve(base, readme);
  const rel = relative(base, file);
  if (rel.startsWith("..") || isAbsolute(rel) || !existsSync(file)) return null;
  const m = readFileSync(file, "utf8").match(/^- 다음 할 일: (.*)$/m);
  return m ? clip(plain(m[1])) : null;
}

export function readApplications() {
  const dir = applicationsDir();
  if (!dir) return { enabled: false, years: [] };
  const root = resolve(dir);
  if (!existsSync(root)) return { enabled: true, years: [] };
  const years = [];
  for (const year of readdirSync(root)
    .filter((y) => /^\d{4}$/.test(y))
    .sort()
    .reverse()) {
    const base = join(root, year);
    const readme = join(base, "README.md");
    if (!existsSync(readme)) continue;
    const rows = [];
    let table = false;
    for (const line of readFileSync(readme, "utf8").split("\n")) {
      if (/^\| 기업 \| 직무 \| 마감 \| 상태 \|/.test(line)) table = true;
      else if (table && line.startsWith("|")) {
        if (/^\|[-| ]+\|$/.test(line)) continue;
        const [company, role, deadline, status] = line
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim());
        const link = company.match(/^\[(.+?)\]\((.+?)\)$/);
        rows.push({
          company: link ? link[1] : company,
          role: plain(role),
          deadline,
          status: plain(status),
          ended: ENDED.test(status),
          next: link ? nextTodo(base, link[2]) : null,
          path: link
            ? relative(root, dirname(resolve(base, link[2])))
            : null,
        });
      } else if (table && rows.length) break;
    }
    if (rows.length) years.push({ year, rows });
  }
  return { enabled: true, years };
}

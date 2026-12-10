export type Kind = "task" | "event" | "watch" | "someday";
export type Area = {
  id: string;
  name: string;
  sort: number;
  color: string;
  gcal_color_id: string | null;
};
export type Project = {
  id: string;
  name: string;
  description: string;
  status: "active" | "paused" | "done";
  color: string;
  area_id: string | null;
};
export type Item = {
  id: string;
  title: string;
  description: string;
  project_id: string | null;
  area_id: string | null;
  kind: Kind;
  status: "todo" | "doing" | "done";
  priority: "low" | "normal" | "high";
  due_date: string | null;
  start_at: string | null;
  end_at: string | null;
  start_date: string | null;
  end_date: string | null;
  next_check: string | null;
  links: string[];
  deleted_at: string | null;
  gcal_color?: string | null; // 구글 캘린더에 보이는 색 (연결된 항목만)
  created_at: string;
  updated_at: string;
};
export type Workspace = {
  areas: Area[];
  projects: Project[];
  tasks: Item[];
  trash: Item[];
  unread: number; // 받은함에서 안 읽은 메시지
};
export type ServerInfo = {
  dataDir: string;
  dbPath: string;
  port: number;
  features: {
    applications: boolean;
  };
};
export type Upload = {
  name: string;
  path: string; // 호스트에서의 전체 경로. 에이전트가 이 경로로 읽는다
  size: number;
  created_at: string;
};
export type MessageFile = { id: string; name: string; size: number };
export type Message = {
  id: string;
  title: string;
  body: string;
  created_at: string;
  read_at: string | null;
  files: MessageFile[];
};
export type Application = {
  company: string;
  role: string;
  deadline: string;
  status: string;
  ended: boolean;
  next: string | null;
  path: string | null;
};
export type Draft = Partial<Item>;
export type Modal =
  | { type: "item"; item?: Item; draft?: Draft }
  | { type: "project"; project?: Project; area?: string | null };

import { createContext, useContext } from "react";
import type { Dict, Lang } from "./i18n";
import type {
  Area,
  Item,
  Modal,
  Project,
  ServerInfo,
  Workspace,
} from "./types";

export type App = {
  data: Workspace;
  info: ServerInfo;
  today: string;
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: Dict;
  areaName: (area: Area | undefined | null) => string;
  area: (id: string | null) => Area | undefined;
  color: (t: Item) => string; // 구글 캘린더와 같은 색
  project: (id: string | null) => Project | undefined;
  open: (m: Modal) => void;
  go: (route: string) => void;
  reload: () => Promise<void>; // 데이터를 다시 읽는다(알림 없이)
  mutate: (
    path: string,
    method: string,
    body?: unknown,
    message?: string,
  ) => Promise<any>;
};
export const AppContext = createContext<App>(null!);
export const useApp = () => useContext(AppContext);

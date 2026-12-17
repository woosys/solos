# solos

**Solo + OS** — 내 PC에서 돌아가는 Claude Code·Codex·agy `tmux` 세션을 **모바일 채팅과 실시간 관제판**으로 다루고, 할 일·구글 캘린더·푸시 알림·에이전트 받은함을 로컬 SQLite 하나로 통합한 **1인 셀프호스트 개인 AI OS**입니다.

[English](README.md) · [한국어](README.ko.md)

[![CI](https://github.com/woosys/solos/actions/workflows/ci.yml/badge.svg)](https://github.com/woosys/solos/actions/workflows/ci.yml)
![Node.js 24+](https://img.shields.io/badge/node-%3E%3D24.0-339933)
![SQLite](https://img.shields.io/badge/database-SQLite%20(built--in)-003B57)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

## 미리보기

<table>
  <tr>
    <td width="72%" valign="top">
      <img src="docs/screenshots/ko/dashboard-desktop.png" alt="solos 세션 관제판" />
      <br /><sub><b>세션 관제판</b> — 답 대기·작업 중·대기 자동 분류, 2줄 미리보기, 팀원 세션 묶기, 호스트 디스크·RAM·GPU 상태</sub>
    </td>
    <td width="28%" valign="top">
      <img src="docs/screenshots/ko/chat-mobile.png" alt="solos 모바일 에이전트 채팅" />
      <br /><sub><b>모바일 에이전트 채팅</b> — 마크다운 표·코드, 진행 메모/도구 접기, 작업 중 <b>⚡ 바로</b> 보내기</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <details>
        <summary>더 많은 화면 보기 (오늘 대시보드 · 모바일 웹 tmux · 캘린더 · 에이전트 받은함 · 카테고리 설정)</summary>
        <br />
        <p><img src="docs/screenshots/ko/today-desktop.png" alt="solos 오늘 대시보드" /><br /><sub><b>오늘 화면</b> — 밀린 것 · 오늘 · 이번 주 · 다가오는 마감 · 확인할 것 · 받은함 배지</sub></p>
        <p><img src="docs/screenshots/ko/terminal-mobile.png" alt="solos 모바일 tmux 터미널" width="320" /><br /><sub><b>모바일 웹 tmux</b> — xterm.js 직접 연결 + 터치 키 바 + 꾹 눌러 줄 잇기 복사</sub></p>
        <p><img src="docs/screenshots/ko/calendar-desktop.png" alt="solos 캘린더" /><br /><sub><b>주 단위 캘린더</b> — 여러 날 이어진 막대 &amp; 구글 캘린더 2-way 색 연동</sub></p>
        <p><img src="docs/screenshots/ko/inbox-desktop.png" alt="solos 받은함" /><br /><sub><b>에이전트 받은함</b> — <code>solos send</code>로 전달된 메시지와 첨부 파일</sub></p>
        <p><img src="docs/screenshots/ko/settings-desktop.png" alt="solos 카테고리 설정" /><br /><sub><b>카테고리 관리</b> — 설정 화면에서 이름·색(구글 11색)·순서 편집 및 추가/삭제</sub></p>
      </details>
    </td>
  </tr>
</table>

```text
  [휴대폰 PWA / PC 브라우저]            [AI 에이전트: Claude Code · Codex · agy]
       │  Tailscale Serve (비공개)                │  solos CLI + 로컬 대화 기록
       ▼                                          ▼
  ┌────────────────────────────────────────────────────────────────────────────┐
  │                       solos (127.0.0.1:8790 · SQLite)                      │
  │   모바일 에이전트 채팅 · 세션 관제판 · 웹 tmux · 할 일 · 일정 · 푸시 · 받은함   │
  └──────────────────────────┬──────────────────────────────┬──────────────────┘
                             │ 양방향 동기화                 │ tmux + JSONL 읽기
                             ▼                              ▼
                      [구글 캘린더]               [로컬 tmux & 에이전트 기록]
```

## 왜 solos인가요?

- **폰에서 CLI 에이전트와 채팅처럼 대화**: 모바일에서 작은 터미널 스크롤백과 씨름하는 대신, `tmux`에서 돌아가는 Claude Code·Codex·agy의 로컬 JSONL 대화 기록을 읽어 마크다운 표·코드·진행 메모 접기까지 지원하는 채팅 화면으로 보여 줍니다. 원하면 버튼 한 번으로 실제 `xterm.js` 터미널로 전환할 수 있습니다.
- **여러 에이전트 세션을 관제판 한 화면에서 관리**: 모든 `tmux` 세션을 **답 대기 · 작업 중 · 대기**로 자동 분류하고, 마지막 답의 질문과 번호 선택지를 2줄 평문으로 요약합니다. `<메인>-claude` / `<메인>-codex` / `<메인>-gemini` 팀원 세션은 메인 카드 아래에 접어 두고, 호스트의 디스크·RAM·GPU 상태도 한 줄로 보여 줍니다.
- **작업 중인 에이전트에 바로 끼어들기 (⚡ 바로)**: 평소 전송으로 큐에 쌓거나, 작업 중에 **⚡ 바로** 버튼(PC에서는 `Ctrl/Cmd+Enter`)으로 에이전트별 즉시 전달 키(Claude Code `Enter` + `Ctrl+X Ctrl+S`, Codex `Enter`, agy `Alt+M`)를 보낼 수 있습니다. `Esc` 중단 버튼도 지원합니다.
- **100% 내 PC, Docker 마운트 없이 네이티브 실행**: Node.js 24 내장 SQLite(`node:sqlite`) 하나로 호스트에서 바로 실행되므로, 실제 `tmux` 세션과 로컬 에이전트 기록(`~/.claude`, `~/.codex`, `~/.gemini`)에 복잡한 컨테이너 설정 없이 연결됩니다.
- **기본 비공개 보안 설계**: `127.0.0.1` loopback에만 바인딩되며, 외부 모바일 접속은 Tailscale Serve 비공개 포트 + 소유자 헤더(`SOLOS_OWNER_LOGIN`) + Origin/CSRF 검증을 거칩니다.

## 핵심 기능

1. **모바일 에이전트 채팅 & 바로 보내기**
   - `tmux` 안에서 실행 중인 **Claude Code** (`~/.claude/sessions`), **Codex** (`~/.codex/sessions`), **agy** (`~/.gemini/antigravity-cli`) 지원.
   - `tmux`에 붙지 않고 기록 파일 끝에서부터 필요한 만큼만 거꾸로 읽어 긴 세션에서도 화면이 느려지지 않습니다.
   - HTML 문자열을 만들지 않는 XSS 안전 AST 마크다운 렌더러(표·코드 블록·목록·인용·안전한 링크만 허용).
   - 답장은 `tmux load-buffer` / `paste-buffer -p`(괄호 붙여넣기)로 안전하게 입력하며, 일반 셸 세션에는 명령 실행을 막기 위해 전송을 거절(`409`)합니다.
   - 작업 중 **⚡ 바로** 전송, `Esc` 중단, `📎` 파일 업로드 후 커서 위치에 경로 자동 삽입 지원.
2. **세션 관제판 & 호스트 상태**
   - `답 대기` → `작업 중` → `대기` 자동 정렬, 상태별 필터 칩, mtime/크기 기반 캐시로 빠른 2줄 미리보기.
   - `<메인>-claude`, `<메인>-codex`, `<메인>-gemini` 팀원 세션 접기/펼치기 및 작업 중/답 대기 상태 점 표시.
   - 로컬 호스트 `/` 디스크·RAM·선택적 NVIDIA GPU(`nvidia-smi`, 30초 캐시) 상태 바.
3. **모바일 최적화 웹 `tmux` 터미널**
   - 기존 `tmux` 세션 붙기 및 새 세션 생성 지원 (Linux systemd 환경에서는 `systemd-run --user`로 격리 생성, macOS/비-systemd 환경에서는 `tmux` 직접 실행).
   - 모바일 키 바(`📎`, 붙여넣기, `A−`/`A+`, `Esc`, `Tab`, `⇧Tab`, `^C`, `^B`, 방향키, `⏎`), iOS 한글 조합 보정, 0.5초 꾹 눌러 여는 줄 잇기 복사 화면.
4. **할 일 · 구글 캘린더 양방향 동기화 · 푸시 · 받은함**
   - 오늘 대시보드, 주 단위 캘린더, 카테고리 관리(웹에서 추가·이름/색·순서 변경·삭제), 30일 휴지통, 원클릭 SQLite 백업, 한국어/영어 UI 내장.
   - 구글 캘린더 5분 주기 양방향 동기화(변경 시 10초 뒤 반영, 대량 삭제 감지 시 자동 일시정지 안전장치).
   - `solos notify` (실행한 `tmux` 세션으로 바로 열리는 웹 푸시), `solos send -f` (최대 200MB 파일 첨부 받은함), `solos files` (폰 업로드 파일 경로 조회).

## 지원 플랫폼

| 플랫폼 | 웹 · 할 일 · 캘린더 · 푸시 | CLI (`solos`) | 웹 `tmux` & 모바일 채팅 | 백그라운드 서비스 |
|---|---|---|---|---|
| **Linux** (Ubuntu, Debian 등) | 완전 지원 | 완전 지원 | 완전 지원 (`/proc` + `systemd-run`) | `systemd --user` |
| **macOS** (Apple Silicon / Intel) | 완전 지원 | 완전 지원 | 완전 지원 (`ps`/`lsof` + `tmux`) | `launchd` LaunchAgent |
| **Windows (WSL2)** *(권장)* | 완전 지원 | 완전 지원 | 완전 지원 (`/proc` + `tmux`) | `systemd --user` (또는 수동) |
| **Windows (네이티브)** | 부분 지원 (`node server/start.mjs`) | `node cli/solos.ts` | 미지원 (`tmux` 없음) | 수동 실행 |

> **Windows 사용자 안내:** Claude Code · Codex · `tmux` 웹 터미널과 모바일 채팅까지 전부 쓰려면 **WSL2 (Ubuntu)** 안에서 설치하는 것을 권장합니다.

## 빠른 시작

### 사전 준비
- **Node.js 24 이상** (`node -v`)
- **`tmux`** (세션 관제판·모바일 채팅·웹 터미널에 필요)
- **`tailscale`** (선택, 모바일 원격 PWA 접속에 필요)

### 방법 A: 1줄 설치 (Linux · macOS · WSL2)

```bash
curl -fsSL https://raw.githubusercontent.com/woosys/solos/main/scripts/install.sh | bash
solos setup
```

### 방법 B: 직접 클론 후 설치

```bash
git clone https://github.com/woosys/solos.git
cd solos
./scripts/install.sh
solos setup
```

`solos setup`이 포트·데이터 폴더·Tailscale 소유자 계정·자동 실행 서비스 파일(`systemd` / `launchd`)을 한 번에 만들어 줍니다.

### 방법 C: 로컬에서 바로 실행

```bash
npm ci
npm run build
npm start
# 브라우저에서 http://127.0.0.1:8790 열기
```

상태 점검은 언제든 아래 명령으로 확인할 수 있습니다:

```bash
solos doctor
```

## 휴대폰 PWA & Tailscale 연결

`solos`는 보안상 `127.0.0.1`에만 열립니다. 내 기기끼리만 연결되는 [Tailscale Serve](https://tailscale.com/kb/1312/serve)(공개 Funnel 아님)로 연결하세요:

1. `solos setup` 실행 시 Tailscale 원격 접속을 켜고 본인 Tailscale 로그인 계정(`SOLOS_OWNER_LOGIN`)과 Tailscale HTTPS 주소(`SOLOS_PUBLIC_URL`)를 입력합니다.
2. 안내된 명령으로 `solos` 백그라운드 서비스를 켭니다.
3. Tailscale Serve 비공개 포트를 연결합니다:

```bash
tailscale serve --bg --https=8444 http://127.0.0.1:8790
```

4. 휴대폰에서 `https://<내-호스트>.<tailnet>.ts.net:8444` 접속:
   - **iOS (Safari)**: 공유 → **홈 화면에 추가** → 추가된 앱 실행 → **설정 → 이 기기 알림 켜기**.
   - **Android (Chrome)**: 메뉴 → **앱 설치** → **설정 → 이 기기 알림 켜기**.

## AI 에이전트 연동 (`CLAUDE.md` / `AGENTS.md`)

아래 명령으로 에이전트 설정 파일에 바로 붙여넣을 지침을 출력할 수 있습니다:

```bash
solos init-agent        # 한국어 스니펫
solos init-agent --en   # 영문 스니펫
```

자주 쓰는 CLI 명령:

```bash
solos                                              # 오늘 화면
solos ls -c 커리어 | --week | --watch | --someday
solos add "v0.2 릴리즈" -c 프로젝트 --due 내일 --high
solos add "주간 미팅" --event -c 연구 --at "내일 14:00" --until 15:00
solos done <id> · undo · edit · rm · restore · show
solos find "벤치마크"
solos notify "학습 완료" "정확도 94.3%"
solos send "초안 검토" "PDF 확인 부탁해요" -f ./draft.pdf
solos files                                        # 폰에서 올린 파일 경로 보기
```

모든 조회/수정 명령에 `--json`을 붙이면 JSON으로 출력됩니다.

## 구글 캘린더 연결 (선택)

1. Google Cloud Console에서 **Google Calendar API**를 활성화하고 **OAuth 2.0 데스크톱 앱** 클라이언트를 생성합니다.
2. 내려받은 JSON 파일을 `~/.config/solos/google-client.json` (또는 `$SOLOS_CONFIG_DIR/google-client.json`)에 저장합니다.
3. 서버 PC 브라우저에서 `http://127.0.0.1:8790/#/settings`를 열어 **구글 계정 연결 → 시험 실행 → 동기화 켜기** 순서로 활성화합니다.

## 환경변수 설정

전체 예시는 [`.env.example`](.env.example)을 참고하세요. 환경변수 또는 `~/.config/solos/solos.env`에서 자동으로 읽습니다.

| 이름 | 기본값 | 설명 |
|---|---|---|
| `PORT` | `8790` | loopback 포트 (`127.0.0.1`) |
| `SOLOS_DATA_DIR` | `data` | `workspace.sqlite`, `files/`, `uploads/` 저장 폴더 |
| `SOLOS_CONFIG_DIR` | `~/.config/solos` | `solos.env` 및 Google OAuth 토큰 폴더 |
| `SOLOS_OWNER_LOGIN` | 없음 | Tailscale 원격 접속 시 허용할 소유자 `LoginName` |
| `SOLOS_PUBLIC_URL` | `https://localhost` | 웹 푸시 VAPID subject용 HTTPS 주소 |
| `SOLOS_URL` | `http://127.0.0.1:<PORT>` | `solos` CLI가 접속할 서버 주소 |
| `SOLOS_LANG` | `ko` | 초기 DB 기본 카테고리 언어 (`ko` 또는 `en`, 웹 UI는 브라우저 언어 자동 감지) |
| `SOLOS_AREAS` | 기본 8개 카테고리 | 초기 카테고리 커스텀 JSON 배열 또는 JSON 파일 경로 |
| `SOLOS_CHAT_HOME` | `$HOME` | `.claude`, `.codex`, `.gemini` 대화 기록을 찾을 홈 경로 재지정 |
| `SOLOS_NVIDIA_SMI` | `nvidia-smi` | 호스트 GPU 상태 바에서 사용할 `nvidia-smi` 경로 재지정 |
| `SOLOS_GCAL_CALENDAR_ID` | `primary` | 동기화 대상 구글 캘린더 ID |
| `SOLOS_GCAL_LABEL` | 없음 | 설정 화면에 표시할 캘린더 라벨 (선택) |
| `SOLOS_GCAL_SINCE_DAYS` | `365` | 첫 구글 캘린더 동기화 시 과거 조회 일수 |
| `SOLOS_APPLICATIONS_DIR` | 비활성 | 마크다운 지원 현황표 읽기 전용 연동 폴더 (선택) |

## 개발 · 테스트 · 제거

```bash
npm test         # 전체 테스트 85개 (임시 폴더·독립 tmux 소켓에서 실행)
npm run build    # TypeScript 검사 + 프로덕션 빌드
npm run dev      # Vite 개발 서버 (:5174 → :8790 API·WS 프록시)
```

제거 (기본적으로 데이터와 설정은 보존되며, `--purge`를 붙이면 함께 삭제됩니다):

```bash
./scripts/uninstall.sh
```

## 라이선스

[MIT](LICENSE)

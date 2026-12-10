# solos

**Solo + OS** — 할 일·일정·구글 캘린더·모바일 푸시/받은함·파일 전송·웹 `tmux` AI 에이전트 터미널을 로컬 SQLite 하나로 통합한 **1인 셀프호스트 개인 AI OS**입니다.

[English](README.md) · [한국어](README.ko.md)

## 미리보기

<table>
  <tr>
    <td width="72%" valign="top">
      <img src="docs/screenshots/ko/today-desktop.png" alt="solos 오늘 대시보드" />
      <br /><sub><b>오늘 화면</b> — 밀린 것 · 오늘 · 이번 주 · 다가오는 마감 · 확인할 것 · 받은함 배지</sub>
    </td>
    <td width="28%" valign="top">
      <img src="docs/screenshots/ko/terminal-mobile.png" alt="solos 모바일 tmux 터미널" />
      <br /><sub><b>모바일 웹 tmux</b> — 실시간 에이전트 세션 + 터치 키 바</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <details>
        <summary>더 많은 화면 보기 (캘린더 · 에이전트 받은함 · 카테고리 설정)</summary>
        <br />
        <p><img src="docs/screenshots/ko/calendar-desktop.png" alt="solos 캘린더" /><br /><sub><b>주 단위 캘린더</b> — 여러 날 이어진 막대 &amp; 구글 캘린더 2-way 색 연동</sub></p>
        <p><img src="docs/screenshots/ko/inbox-desktop.png" alt="solos 받은함" /><br /><sub><b>에이전트 받은함</b> — <code>solos send</code>로 전달된 메시지와 첨부 파일</sub></p>
        <p><img src="docs/screenshots/ko/settings-desktop.png" alt="solos 카테고리 설정" /><br /><sub><b>카테고리 관리</b> — 설정 화면에서 이름·색(구글 11색)·순서 편집 및 추가/삭제</sub></p>
      </details>
    </td>
  </tr>
</table>

```text
  [휴대폰 PWA / PC 브라우저]            [AI 에이전트: Claude Code · Codex · Gemini]
      │  Tailscale Serve (비공개)                    │  solos CLI (로컬 API)
      ▼                                              ▼
  ┌───────────────────────────────────────────────────────────────────────────┐
  │                       solos (127.0.0.1:8790 · SQLite)                     │
  │      할 일 · 일정 · 신경 쓸 것 · 언젠가 · 받은함 · 업로드 · 푸시 · 웹 tmux      │
  └───────────────────────────┬───────────────────────────────┬───────────────┘
                              │ 양방향 동기화                    │ pty 연결
                              ▼                               ▼
                       [구글 캘린더]                    [로컬 tmux 세션]
```

## 왜 solos인가요?

- **100% 내 PC, 클라우드 종속 0%**: Node.js 24 내장 SQLite(`node:sqlite`) 하나로 동작합니다. 외부 DB·별도 서버비·타인 서버에 내 데이터를 맡길 필요가 없습니다.
- **사람과 AI 에이전트가 같은 정본을 공유**: 웹/모바일 PWA와 CLI(`solos`)가 동일한 SQLite DB를 사용합니다. Claude Code·Codex·Gemini가 직접 할 일을 기록하고, 작업이 끝나면 폰으로 알림·결과 파일을 보낼 수 있습니다.
- **폰에서 내 PC 에이전트를 바로 조작**: 브라우저/PWA에서 로컬 `tmux` 세션에 그대로 붙습니다. iOS 한글 조합 보정, 터치 스크롤, 0.5초 꾹 눌러 줄바꿈을 자동으로 이어 복사하는 복사 화면, `📎` 파일 업로드 후 프롬프트 경로 자동 입력까지 지원합니다.
- **기본 비공개 보안 설계**: `127.0.0.1` loopback에만 바인딩되며, 외부 모바일 접속은 Tailscale Serve 비공개 포트 + 소유자 헤더(`SOLOS_OWNER_LOGIN`) + Origin/CSRF 검증을 거칩니다.

## 핵심 기능

1. **할 일 · 일정 · 신경 쓸 것 · 언젠가**
   - 오늘 대시보드(밀린 것 · 오늘 · 이번 주 · 다가오는 마감 · 확인할 때 된 것 · 분류 안 됨), 주 단위 캘린더, 카테고리별 프로젝트 필터, 30일 휴지통, 원클릭 SQLite 온라인 백업.
   - **웹 설정 화면**에서 카테고리를 자유롭게 추가·이름/색(구글 11색) 편집·순서 변경·삭제할 수 있으며, `SOLOS_AREAS` 환경변수로 초기값을 지정할 수도 있습니다.
   - **한국어 / 영어(ko·en)** 다국어 UI 내장 (브라우저 언어 자동 감지 + 설정 화면 즉시 전환).
2. **구글 캘린더 완전 양방향 동기화**
   - 5분 주기 `syncToken` 동기화 + 항목 변경 시 10초 뒤 즉시 반영.
   - 마감일이 있는 할 일은 종일 일정으로 동기화되며, 완료 시 제목 앞에 `✓ `가 붙습니다.
   - 안전장치: 한 번에 5개 이상 삭제가 감지되면 동기화를 자동 일시정지하고 폰에 푸시 알림을 보내 확인받습니다.
3. **모바일 최적화 웹 `tmux` 터미널**
   - 기존 `tmux` 세션 붙기 및 새 세션 생성 지원 (Linux systemd 환경에서는 서비스 재시작 시 세션이 죽지 않도록 `systemd-run --user`로 격리 생성, macOS/비-systemd 환경에서는 `tmux` 직접 실행).
   - 모바일 키 바(`📎`, 붙여넣기, `A−`/`A+`, `Esc`, `Tab`, `⇧Tab`, `^C`, `^B`, 방향키, `⏎`) 및 0.5초 꾹 눌러 여는 스마트 복사 화면.
4. **에이전트 ↔ 폰 양방향 알림 · 받은함 · 올린 파일**
   - `solos notify "제목" "본문"` — 웹 푸시 알림 발송 (`tmux` 안에서 실행하면 알림을 눌렀을 때 해당 세션 터미널로 바로 이동).
   - `solos send "제목" "본문" -f 파일` — 메시지·파일(최대 200MB)을 받은함으로 전송하고 푸시 알림.
   - `solos files` — 폰에서 올린 사진·파일 경로 조회.

## 지원 플랫폼

| 플랫폼 | 웹 · 할 일 · 캘린더 · 푸시 | CLI (`solos`) | 웹 `tmux` 터미널 | 백그라운드 서비스 |
|---|---|---|---|---|
| **Linux** (Ubuntu, Debian 등) | 완전 지원 | 완전 지원 | 완전 지원 (`systemd-run` 격리) | `systemd --user` |
| **macOS** (Apple Silicon / Intel) | 완전 지원 | 완전 지원 | 완전 지원 (`tmux`) | `launchd` LaunchAgent |
| **Windows (WSL2)** *(권장)* | 완전 지원 | 완전 지원 | 완전 지원 (`tmux`) | `systemd --user` (또는 수동) |
| **Windows (네이티브)** | 부분 지원 (`node server/start.mjs`) | `node cli/solos.ts` | 미지원 (`tmux` 없음) | 수동 실행 |

> **Windows 사용자 안내:** Claude Code · Codex · `tmux` 웹 터미널까지 전부 쓰려면 **WSL2 (Ubuntu)** 안에서 설치하는 것을 권장합니다.

## 빠른 시작

### 사전 준비
- **Node.js 24 이상** (`node -v`)
- **`tmux`** (선택, 웹 터미널 기능에 필요)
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
solos add "릴리즈 준비" -c 프로젝트 --due 내일 --high
solos add "랩미팅" --event -c 연구 --at "내일 14:00" --until 15:00
solos done <id> · undo · edit · rm · restore · show
solos find "면접"
solos notify "학습 완료" "정확도 94.2%"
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
| `SOLOS_GCAL_CALENDAR_ID` | `primary` | 동기화 대상 구글 캘린더 ID |
| `SOLOS_GCAL_LABEL` | 없음 | 설정 화면에 표시할 캘린더 라벨 (선택) |
| `SOLOS_GCAL_SINCE_DAYS` | `365` | 첫 구글 캘린더 동기화 시 과거 조회 일수 |
| `SOLOS_APPLICATIONS_DIR` | 비활성 | 마크다운 지원 현황표 읽기 전용 연동 폴더 (선택) |

## 개발 · 테스트 · 제거

```bash
npm test         # 전체 테스트 (임시 폴더·독립 tmux 소켓에서 실행)
npm run build    # TypeScript 검사 + 프로덕션 빌드
npm run dev      # Vite 개발 서버 (:5174 → :8790 API·WS 프록시)
```

제거 (기본적으로 데이터와 설정은 보존되며, `--purge`를 붙이면 함께 삭제됩니다):

```bash
./scripts/uninstall.sh
```

## 라이선스

[MIT](LICENSE)

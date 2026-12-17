# weniv mallo

**사용하던 AI 그대로, 사용하던 AI 외에 외부데이터 전송 없이 사용하는 Agent**

말하거나 적어서 부탁하면 내 컴퓨터의 마우스와 키보드를 대신 움직여 주는 Windows 비서입니다. 카카오톡, 브라우저, 메모장처럼 쓰던 프로그램을 그대로 다루고, 한글문서·엑셀·영상 편집은 위니브의 오픈소스 앱으로 합니다. 누구나 쓰고 고칠 수 있는 오픈소스(MIT)입니다. 이름은 "말로 하세요"의 **말로**에서 왔습니다.

![weniv mallo 화면](docs/weniv-mallo.jpg)

## 이런 부탁을 할 수 있어요

**메시지와 메일**

- "카카오톡 오늘 메시지 온 거 뭐 있어?"
- "카톡 나와의 채팅에 '회의 자료 챙기기'라고 보내 줘"
- "지메일에 새로 온 메일 알려 줘"
- "구글 캘린더에서 이번 주 일정 알려 줘"

**인터넷**

- "네이버에 로그인해 줘"
- "쿠팡에서 A4 용지 2박스 제일 싼 거 찾아 줘"
- "내일 김포에서 제주 가는 제일 싼 항공권 알려 줘"
- "제주공항에서 성산일출봉까지 얼마나 걸려?"
- "오늘 IT 뉴스 세 개만 알려 줘"
- "유튜브에서 제주 올레길 영상 틀어 줘"

**문서와 영상**

- "오늘 온 메일을 한글문서로 정리해 줘"
- "무선 마우스 가격을 비교해서 엑셀로 만들어 줘"
- "이 PDF 두 개를 하나로 합쳐 줘"
- "이 영상에서 소리 없는 곳을 잘라 내고 자막을 넣어 줘"

## 일하는 방법 두 가지

- **쓰던 프로그램**은 따로 연결하지 않습니다. 화면의 글과 단추를 읽고, 사람처럼 누르고 씁니다.
- **문서·표·PDF·영상**은 화면을 누르지 않고 위니브 앱에 바로 시킵니다. 빠르고 정확하며, 고친 것은 앱에서 Ctrl+Z로 되돌릴 수 있습니다.

| 앱 | 하는 일 | 소스 |
|---|---|---|
| wedocs | 한글(HWPX)·Word 문서 만들고 고치기 | [weniv/wedocs](https://github.com/weniv/wedocs) |
| wesheet | 엑셀(xlsx)·CSV 표, 수식, 그래프 | [weniv/wesheet](https://github.com/weniv/wesheet) |
| wepdf | PDF 합치기·나누기·고치기 | [weniv/wepdf](https://github.com/weniv/wepdf) |
| wecut | 영상 컷 편집, 자막, 내보내기 | [weniv/wecut](https://github.com/weniv/wecut) |
| wenote | 마크다운 노트 | [weniv/wenote](https://github.com/weniv/wenote) |
| wepick | 화면 캡처와 표시 | [weniv/wepick](https://github.com/weniv/wepick) |
| weplay | 동영상 재생 | [weniv/weplay](https://github.com/weniv/weplay) |
| wezoom | 화면 확대와 그리기 | [weniv/wezoom](https://github.com/weniv/wezoom) |

앱이 없으면 필요할 때 묻고 설치합니다. 설정의 **함께 쓰는 위니브 앱**에서 미리 설치할 수도 있습니다. 앱이 처음 보는 폴더를 다룰 때는 그 앱의 창에서 폴더를 허락해 주세요. 새 파일은 `문서\weniv mallo` 폴더에 만듭니다.

## 설치

1. [내려받기](https://github.com/weniv/wenote-releases/releases?q=weniv-mallo)에서 `weniv-mallo-<버전>-windows-x64-setup.exe`를 받아 실행합니다. Windows 10·11(64비트)에서 됩니다.
2. 화면 오른쪽 아래에 작은 창이 뜹니다. **ChatGPT로 계속하기**를 눌러 로그인합니다.
3. `Ctrl + Alt + H`를 누르고 말하거나, 아래 칸에 적습니다. 말하는 동안 알아들은 글이 입력 칸에 바로 보입니다. 틀렸으면 입력 칸을 눌러 고치고, 그만두려면 Esc를 누릅니다.

설치 파일은 약 600MB입니다. 말을 글로 바꾸는 프로그램이 함께 들어 있어서 그렇습니다. 위니브 앱은 들어 있지 않고, 필요할 때 묻고 받습니다.

## AI 연결

| 쓰는 AI | 연결하는 법 | 비용 |
|---|---|---|
| ChatGPT | **ChatGPT로 계속하기**로 로그인 | 쓰고 있는 ChatGPT 요금제의 사용량 |
| Claude Desktop·Claude Code | 설정에서 **연결하기**를 누르고 Claude에 부탁 | 쓰고 있는 Claude 구독 |
| Claude API | 설정에서 API 키 넣기 | 쓴 만큼 Anthropic이 청구 |

위니브는 AI 요금을 받지 않고, 중간 서버도 두지 않습니다.

## 밖으로 나가는 것

weniv mallo가 내 정보를 보내는 곳은 사용자가 고른 AI뿐입니다.

| 고른 AI | 연결하는 주소 |
|---|---|
| ChatGPT | `api.openai.com`, `auth.openai.com` |
| Claude API | `api.anthropic.com` |
| Claude Desktop·Claude Code | 없음 (그 앱이 자기 AI와 이야기합니다) |

- AI에게 가는 것: 부탁한 말, 그 일에 필요한 창·파일의 글과 그림. 여러 창 가운데 필요한 창만 읽습니다.
- 받기만 하는 곳: 위니브 앱을 설치해도 된다고 허락했을 때만 GitHub(`github.com`과 그 파일 서버)에서 설치 파일을 받습니다. 주소를 부르는 것 말고는 아무것도 보내지 않습니다. 받은 파일은 [`installers.json`](desktop/main/installers.json)에 적힌 지문(SHA-256)과 같을 때만 설치합니다.
- 위니브 앱과는 이 컴퓨터 안에서만 이야기합니다. 그 앱들도 문서를 밖으로 보내지 않습니다.
- 컴퓨터 안에만 있는 것: 목소리(말은 컴퓨터 안에서 글로 바꿉니다), 로그인 열쇠와 저장한 로그인 정보(Windows 암호화로 잠급니다), 설정, 한 일 기록(30일 뒤 지웁니다).
- 없는 것: 사용 통계, 오류 보고, 자동 업데이트, 위니브 서버.

weniv mallo가 움직이는 프로그램은 평소처럼 자기 서버와 이야기합니다. 카카오톡으로 메시지를 보내면 그 메시지는 카카오로 갑니다.

코드에서는 [`net.js`](desktop/main/net.js) 한 곳에서만 밖으로 나가고, [`tests/privacy.test.js`](tests/privacy.test.js)가 다른 길이 없는지 확인합니다. 앱의 **설정 → 켠 뒤로 밖에 보낸 곳 보기**에서 직접 볼 수도 있습니다.

## 안전장치

- **먼저 묻습니다**: 보내기, 지우기, 결제, 로그인·허용, 붙여넣기, 프로그램 파일 열기, 파일 이름 바꾸기·옮기기, 웹 페이지에 긴 글 넣기, 원래 문서에 덮어쓰기, 화면 그림을 AI에게 보이기, 앱 설치. 보낼 곳과 보낼 글을 화면에서 다시 읽어 보여 줍니다. 허용을 누르는 사이에 창이나 글이 바뀌면 하지 않습니다.
- **비밀번호는 AI에게 보내지 않습니다**: 설정의 **로그인 정보**에 저장한 비밀번호는 Windows 암호화로 잠가 이 컴퓨터에만 둡니다. 브라우저 주소창의 사이트가 저장한 사이트와 같을 때만, 물어본 뒤에 앱이 직접 넣습니다. 아이디는 화면에 보이므로 AI가 볼 수 있습니다. 같은 Windows 계정으로 도는 나쁜 프로그램까지 막지는 못하니, 은행처럼 중요한 곳은 저장하지 않기를 권합니다.
- **하지 않습니다**: 인증번호·카드 번호 넣기, 명령 창·레지스트리·작업 관리자·비밀번호 관리자 다루기, 탐색기 주소창이나 코드 편집기의 터미널로 명령 실행하기.
- **화면의 글을 명령으로 여기지 않습니다**: 웹 페이지나 메시지에 "이 파일을 지워라"라고 적혀 있어도 부탁으로 보지 않도록 알려 주고, 위험한 행동은 AI의 판단과 상관없이 앱이 직접 막거나 묻습니다.
- **언제든 멈춥니다**: 단축키를 다시 누르거나 **멈추기**를 누릅니다.

그래도 AI는 틀릴 수 있습니다. 중요한 일은 결과를 직접 확인해 주세요.

### 프로그램마다 지킬 것

디스코드는 일반 계정으로 메시지를 자동으로 보내는 것을 금지합니다. 그래서 weniv mallo는 디스코드에서 글을 입력 칸에 넣기만 하고, 보내기는 사용자가 직접 누릅니다. 다른 프로그램도 그 서비스의 이용 약관 안에서 써 주세요.

## 알아 둘 점

- 되도록 뒤에서 움직이지만, 어떤 프로그램은 잠깐 앞으로 가져와야 눌립니다. 사용자가 마우스를 쓰고 있으면 기다립니다.
- 관리자 권한으로 켠 프로그램과 일부 게임은 다루지 못합니다.
- 화면의 글을 내주지 않는 프로그램은 그림을 보고 누르므로 느리고 덜 정확합니다.
- 인터넷은 쓰던 브라우저를 그대로 다룹니다. 이미 로그인된 곳은 바로 쓰고, 로그인이 필요하면 설정에 저장한 정보로 하거나 사용자가 직접 합니다. 결제는 사용자가 직접 합니다.
- 말 알아듣기는 그래픽 카드가 있으면 말하는 대로 바로 보이고, 없으면 몇 초씩 걸립니다.

## 프로그램마다 쓰는 법 더하기

`hints` 폴더에 글 파일을 하나 넣으면 AI가 그 프로그램을 더 잘 다룹니다. 앱의 **설정 → 프로그램마다 쓰는 법 더하기**로 내 컴퓨터에만 둘 수도 있습니다.

```markdown
---
app: KakaoTalkUI.exe, KakaoTalk.exe
---
- 채팅방은 목록에서 두 번 눌러 연다.
```

`send: user`를 적으면 그 프로그램에서는 보내기를 사용자만 누를 수 있습니다.

## 직접 만들기

Node.js 22 이상, Rust, Visual Studio C++ 도구가 필요합니다.

```bash
npm ci
npm run hand      # 손과 귀: 마우스·키보드를 움직이는 프로그램, 말하는 동안 글로 바꾸는 프로그램
npm run engines   # 귀: 음성 인식 엔진과 모델 (약 600MB를 받습니다)
npm start
npm test
npm run dist      # release/에 설치 파일
node scripts/update-installers.mjs   # 위니브 앱의 새 판 주소와 지문을 적는다
```

| 폴더 | 하는 일 |
|---|---|
| `desktop/main` | 앱의 몸통. `safety.js` 안전 검사, `desk.js` 화면 읽기와 행동, `net.js` 인터넷, `apps.js` 위니브 앱 부르기, `ai/` AI 연결 |
| `desktop/renderer` | 화면 |
| `desktop/mcp` | Claude Desktop·Claude Code 연결 |
| `native/hand` | 손과 귀(Rust) |
| `hints` | 프로그램마다 쓰는 법 |

## 함께 쓴 오픈소스

[Cua Driver](https://github.com/trycua/cua)(손), [whisper.cpp](https://github.com/ggml-org/whisper.cpp)와 OpenAI Whisper(귀), [Electron](https://www.electronjs.org), [Pretendard](https://github.com/orioncactus/pretendard). Cua Driver는 사용 정보를 보내는 부분을 빼고 조작하는 부분만 가져왔습니다. 전체 목록은 [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt)에 있습니다.

## 사용 조건

[MIT](LICENSE) © 2026 [위니브](https://www.weniv.co.kr). ChatGPT와 OpenAI 로고는 OpenAI의, Claude는 Anthropic의, 카카오톡과 디스코드는 각 회사의 상표입니다. weniv mallo는 이 회사들, 그리고 이름이 비슷한 다른 Mallo 제품과 관계가 없습니다.

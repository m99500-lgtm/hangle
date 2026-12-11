# Hangle — 한국어 감각으로 AI를 다듬다

검증된 파이오니어가 **한국어 속뜻 판정**과 **사투리·신조어 표준어 풀이** 작업을 하고, 채택된 답에 Pi로 보상받는 앱입니다.
의뢰 기업에는 결과 데이터와 **품질 리포트**(합의율, 검증 정확도, 제외 건수)를 함께 납품합니다.

## 들어 있는 기능
| 영역 | 기능 |
|---|---|
| 작업자 | Pi 로그인(서버에서 Pi에 직접 확인), 지침과 좋은 예·나쁜 예·애매한 예, 자격 테스트(80% 통과, 하루 3번), 작업 화면, '판단 불가' 선택지 |
| 품질 | 여러 명 교차 작업 + 과반수 확정, 골드(검증) 문항 12% 몰래 섞기, 너무 빠른 제출 자동 제외, 정확도 60% 미만이면 일시 정지, 등급(브론즈·실버·골드) |
| 신뢰 | 건당 보상·작업자 몫(%) 공개, 반려 이유 공개, 이의 신청(항목당 1번), 지급 내역, 공개 통계, 패스프레이즈 요구 없음 |
| 관리자 | 프로젝트 등록·수정(지침 버전 기록), 의견이 갈린 항목 최종 판정, 표준어 풀이 채택/반려, 이의 신청 처리, 결과 JSON/CSV + 품질 리포트, 정산 기록 |

## 파일 구조
```
api/            서버 (Vercel 서버리스 함수)
  _lib.js       저장소·인증·등급·채점 (공용)
  _work.js      다수결·확정·채택 처리 (공용)
  _samples.js   샘플 프로젝트 2개
  auth.js projects.js qualify.js task.js me.js stats.js admin.js
public/         화면
  index.html app.js style.css   작업자 화면
  admin.html admin.js           관리자 화면 (/admin.html)
  terms.html privacy.html       약관·개인정보처리방침
  validation-key.txt            Pi 도메인 인증 키
dev-server.js   내 컴퓨터 테스트용 (Vercel에는 필요 없음)
```

## 배포 순서 (Daykeeper와 같은 방식)
1. **GitHub**: 새 저장소 `hangle`을 만들고 이 폴더의 파일을 모두 올립니다.
2. **Vercel**: Add New → Project → `hangle` 저장소 Import → Framework Preset은 **Other** 그대로 → Deploy.
3. **Upstash Redis 연결**: Vercel 프로젝트 → Storage → Upstash for Redis 연결.
   (환경변수 `KV_REST_API_URL`, `KV_REST_API_TOKEN` 또는 `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` 중 하나가 자동으로 생기면 OK)
4. **환경변수 추가**: Settings → Environment Variables
   - `ADMIN_KEY` = 나만 아는 긴 비밀번호 (8자 이상, 관리자 화면 입장용)
   - `DEV_MODE`는 **넣지 마세요** (테스트용 가짜 로그인이 열립니다)
5. 환경변수를 넣은 뒤 **Redeploy**.
6. **Pi 개발자 포털**: 새 앱 Hangle(Mainnet) 생성 → App URL에 Vercel 주소 입력 → 도메인 인증 키를
   `public/validation-key.txt`에 붙여넣고 GitHub에 올림 → 자동 재배포 후 인증.
   (서버 코드에 키를 따로 적지 않았으니, 디부타데스 때처럼 옛 키가 덮어쓰는 문제는 없어요)
7. `https://내주소/admin.html` → ADMIN_KEY 입력 → **샘플 프로젝트 불러오기** → Pi Browser에서 작업 화면 확인.

## 내 컴퓨터에서 먼저 돌려 보기
```
DEV_MODE=1 ADMIN_KEY=test-admin-key node dev-server.js
```
- 작업자 화면: http://localhost:3000/?dev=로저 (이름을 바꾸면 다른 작업자로 들어가요)
- 관리자 화면: http://localhost:3000/admin.html (키: test-admin-key)
- 내 컴퓨터에서는 메모리에 저장되므로 서버를 끄면 데이터가 사라져요.

## 보상 지급 방식 (현재)
지금은 **관리자가 Pi 지갑에서 직접 보내고**, 관리자 화면에서 '지급 완료'로 기록하는 방식입니다.
앱이 자동으로 Pi를 보내는 기능(App-to-User 결제)은 앱 지갑 비밀 키를 서버에 둬야 해서, 실제 의뢰가 들어온 뒤 안전하게 붙이는 것을 권장합니다.

## 알아 둘 한계
- 작업자가 아주 많아 동시에 몰리면 기록이 겹칠 수 있어요(보상 금액은 겹치지 않게 따로 계산). 의뢰 규모가 커지면 보강이 필요해요.
- 한 프로젝트의 항목이 수천 개를 넘으면 저장 구조를 나눠야 해요. 지금 구조는 수백 개 규모에 맞춰져 있어요.

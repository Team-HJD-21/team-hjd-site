# 발행 장애와 안전한 수동 복구

2027년 1월 1일 한국 시각 기준입니다. 기존 정오 목표와 D1/Resend 발송 경로를 유지하며 당일 발행을 우선합니다.

## 조직명 변경 후 연결 확인

발행이나 모니터가 HTTP 401로 거부되면 메일을 다시 보내지 말고 GitHub와 Cloudflare의 저장소 연결을 먼저 확인합니다.

1. `gh api repos/Team-HJD/team-hjd-site --jq '[.full_name,.owner.id,.id]'`에서 조직 ID `183283930`과 저장소 ID `1403035183`을 대조합니다. 다른 ID라면 중단합니다. 이름만 바뀌었다면 `tech/src/github-identity.mjs`의 이름, 회귀 검사의 예상값, 안내 링크, 두 GPT 예약의 실제 프롬프트와 로컬 origin을 함께 갱신합니다.
2. GitHub가 서명한 ID 포함 subject와 저장소, main 브랜치, 워크플로 파일, 이벤트 검사를 유지합니다. 예전 조직명이나 리디렉션을 추가 허용하지 않습니다. 원고 검사는 실제 Actions의 저장소 이름과 ID도 대조합니다.
3. 최신 main에 대한 Validate newsletter와 Cloudflare Pages의 **운영** 배포 성공을 확인합니다. 아래 `receipt_issue_id` 읽기 전용 경로에서 공개된 원래 호의 집계를 확인합니다. release와 service_notice는 생략되어야 합니다. 발송을 시험 목적으로 재실행하지 않습니다.
4. 최신 checkout에서 로컬 관리 도구를 다시 열어 당일 조회를 실행합니다. monitor-newsletter.yml의 암호화된 보고서가 로컬에서 정상 복호화되는지 확인합니다. 개별 주소와 OIDC 토큰은 로그에 남기지 않습니다.

## 무엇을 보완했나요?

main의 원고 검사가 성공하면 발행 worker를 자동으로 시작합니다. GPT의 별도 사전 기동 요청 커밋은 더 이상 필수 조건이 아닙니다. 11:57을 놓쳐도 같은 날 유효한 scheduled 원고를 계속 처리하며 12:30 중단 규칙은 제거했습니다. 정오 예비 예약 외에 매시 47분(12:47~22:47), 23:17·37·47 KST에도 재점검합니다. 다음 날의 자동 실행이 전날 호를 바꾸어 보내지는 않습니다. 스케줄러 지연 자체를 고친 것으로 해석하지 않습니다.

GitHub Actions 실행 생성, runner 시작, 원고 검사, 상태 커밋, Cloudflare 배포, Resend 수락, 받은편지함 도착은 서로 다른 단계입니다. `Record trigger diagnostics`에서 이벤트 종류와 실제 cron 문자열·UTC 시각·run ID·attempt를 기록합니다. `workflow_dispatch` 또는 승인 파일 `push` 성공을 실제 `schedule` 성공으로 보고하지 않습니다.

## 사용자가 GPT 대화에서 긴급 작업을 직접 요청한 경우

[긴급 운영 안내](GPT_OPERATOR.md)에서 호별 상태 조회, 당일 미시도 대상 복구, 공지와 사과문 절차를 확인하세요. 정기 점검과 구분합니다. 실제 실행은 같은 운영자가 미리보기 결과와 최종 문안을 확인하고 해당 건의 승인 코드를 명시한 때에만 진행합니다. 명령 파일은 공개 저장소에 남습니다. 개인 정보와 비공개 초안은 입력하지 마세요.

## 먼저 확인할 사항

오늘의 `issues.json`, 발행 workflow의 최신 attempt, 운영 `/publication.json`과 발송 집계를 함께 확인합니다. 진행 중인 발행 작업이 있으면 새 요청을 쌓지 않습니다. 이미 정상 처리됐다면 재발행하지 않습니다. `queued`, `remaining`, `unresolved`를 구분합니다. `remaining=0`만으로 발송 성공이라고 판정하지 않습니다.

`uncertain`, `pending`, `rejected`, `quota` 기록이 있으면 기존 receipt를 지우거나 새로운 호 ID로 다시 보내지 않습니다. Resend 기록과 오류를 운영자가 확인할 때까지 자동 반복을 중지합니다. 현재 복구는 **아직 시도하지 않은 수신자만** 처리하며, 기록이 남은 실패 건을 강제 재전송하지 않습니다.

## 정규 발행의 남은 대상은 언제 자동으로 처리하나요?

[당일 처리 조건](DAILY_RELIABILITY.md)을 확인하세요. 새 정규 자동 발행 커밋에 있는 `Newsletter-Day`의 원래 날짜·ID·버전과 Git 변경 내역이 일치하면 같은 날의 후속 자동 실행이 먼저 원장을 읽습니다. 미시도만 남고 예산이 충분하면 전체 빌드와 웹·원장 대조 후 그 대상만 처리합니다. 발송 전에 웹 확인이 지연된 경우도 포함합니다. 기존 발송 job의 수동 재실행은 이 처리를 시작하는 방법이 아닙니다.

자동 처리가 이미 진행 중이면 해당 실행을 추적하세요. 원장에 결과 불명·대기·거절·한도 기록이 있거나 집계가 불완전하면 멈추고 원인을 확인하세요. 시도한 사람을 다시 보내는 기능은 없습니다. 수동 승인 발행·기존 호·이전 날짜·공지로 자동 처리 범위를 넓히지 않습니다. 아래 수동 절차는 별도의 유효한 승인 범위에서만 사용합니다.

## 긴 호 ID에서 503이 났다면

과거 조회는 호 ID가 43바이트 이상이면 D1 검색 패턴 제한을 넘었습니다. [재현 결과](RELIABILITY_AUDIT_20261229.md)를 확인해 주세요. 수정된 조회는 원래 ID를 그대로 사용합니다. 짧은 ID로 다시 만들면 기존 발송 기록과 분리되므로 금지합니다.

## 먼저 읽기 전용으로 조회해 주세요

GitHub Actions에서 **Publish newsletter at noon KST → Run workflow → main**을 엽니다. `dry_run=true`를 유지하고 `receipt_issue_id` 하나에 기존 공개 호 ID를 입력합니다. 다른 입력은 전부 기본값입니다. 실행된 job이 `receipt_audit`이고 `release`와 `service_notice`가 skipped인지 확인합니다. 같은 작업은 운영자 CLI에서도 실행할 수 있습니다.

```sh
gh workflow run publish-newsletter.yml --repo Team-HJD/team-hjd-site --ref main -f dry_run=true -f receipt_issue_id=EXISTING-ISSUE-ID
```

조회 시 통신 오류나 일시적인 HTTP 500·502·503·504가 발생하면 5초 뒤, 이어서 15초 뒤에 최대 두 번 다시 읽습니다. 권한 거부, 버전 불일치, 정상 응답은 이 조회 재시도 대상에서 제외합니다. 수락 기록 조회가 성공해도 `remaining>0`이면 운영 조치가 필요하므로 작업 결과가 실패로 남습니다. 실제 발송 POST는 반복하지 않습니다.

이 조회는 기존 main 발행 OIDC로 `/api/internal/check`만 호출합니다. 공개 호의 ID·날짜·콘텐츠 버전과 보관 범위를 대조합니다. D1 스키마 생성이나 만료 정리도 수행하지 않습니다. 발송 API에 검사 옵션을 직접 보내지 마세요. 30일이 지난 기록, 공개 버전 불일치, 조회 실패를 0건으로 처리하지 않습니다.

|결과|조치|
|---|---|
|기록이 있고 remaining=0, unresolved=0|수락 및 취소 수를 구분해 종료합니다. 새로 보내지 않습니다.|
|remaining>0, unresolved=0|누락 가능성입니다. 첫 시도 시점·동의 범위와 제공자 상태를 대조합니다. 정규 자동 처리 조건과 실행 여부부터 확인합니다. 수동 복구는 명시적으로 승인된 당일 미시도 대상만 아래 순서로 진행합니다.|
|unresolved>0 또는 응답 유실|시도를 멈춥니다. 운영자가 비공개 모니터 및 제공자 기록으로 확인합니다. pending·uncertain·rejected·quota를 지우거나 새 ID를 만들지 않습니다.|
|기록 없음|조회 시점의 가입자 수만으로 과거 대상이나 무발송을 단정하지 않습니다. 이전 POST 여부, 발행일, 동의와 운영자 승인을 확인합니다.|
|실행 없음·예약 중지·cancelled·필수 단계 skipped|성공으로 보고하지 않습니다. 최신 SHA와 실행 중 여부, 승인 만료, 실패 단계와 알림 설정을 점검합니다.|

`manifest_fetch`·`manifest_decode`는 운영 글 확인, `receipt_read`·`receipt_validate`는 기록 조회 및 검증, `remaining_read`·`usage_read`는 대상과 한도 조회, `snapshot_changed`는 조회 중 원장 변경, `receipt_snapshot`·`aggregate`는 DB 집계, `reserve`·`quota`·`consent`·`message_store`는 발송 준비, `provider_fetch`·`provider_ambiguous`·`provider_decode`는 제공자 응답 불명, `provider_rejected`는 거절, `receipt_store`는 수락 뒤 기록 저장 단계입니다. HTTP 503만으로 원인을 정하지 않습니다. 발송 응답이 유실되면 워크플로가 읽기 전용 확인을 시도하고 원래 실패는 유지합니다. 구버전에서 실패한 run을 재실행하면 구버전 코드가 사용될 수 있습니다.

## 방법 A: GitHub Run workflow

Actions → **Publish newsletter at noon KST** → Run workflow → `main`에서 다음을 지정합니다.

- `dry_run=true`: 검사만 수행합니다. 웹 상태와 메일을 변경하지 않습니다.
- `allow_late`: 이전 요청과의 호환 필드입니다. true/false 어느 값이든 유효한 당일 원고는 11:57 이후 당일 끝까지 처리할 수 있습니다. 다른 날짜를 허용하는 옵션은 아닙니다.
- `confirm_recovery=true`: 지정한 당일 호의 수동 복구를 명시적으로 확인합니다. 기본값은 false입니다. 검사 실행에도 대상 복구 확인을 입력합니다.
- `recovery_issue_id`: 실제 존재하는 오늘 호의 원래 ID.
- `recovery_date`: 오늘의 한국 날짜 `YYYY-MM-DD`.
- `recovery_reason`: 운영자가 승인한 이유, 10~300자의 한 줄. 개인정보·키를 넣지 않습니다.

호별 집계, 웹 상태 및 검사 단계가 실패한 이유까지 대조합니다. `remaining>0`으로 점검 작업이 실패한 경우에도 다른 오류가 없고 미시도 대상 복구가 별도로 승인된 경우에만 동일한 당일 ID로 새 `dry_run=false` 요청을 만듭니다. `receipt_issue_id`와 `service_notice_id`는 비워 둡니다. 대상이 어제·내일, draft·sample이거나 오늘 이미 다른 글이 공개됐다면 거절합니다. 자정이 지난 뒤 전날 글을 자동 복구하지 않습니다.

## 방법 B: 연결 도구에 workflow_dispatch가 없을 때

저장소에 쓰기 권한을 가진 운영자는 **별도 커밋 하나**로 `tech/operations/release-request.json`만 추가·수정할 수 있습니다. 이 파일의 main push가 같은 발행 workflow를 시작합니다. 코드를 변경하는 커밋이나 PR 브랜치 push는 발송 승인이 아닙니다. 브랜치 보호를 해제하거나 force push하지 않습니다. 보호 규칙에 막히면 pending으로 보고하고 운영자가 절차에 따라 처리합니다.

```json
{
  "version": 1,
  "requestId": "recovery-YYYYMMDD-unique-id",
  "date": "YYYY-MM-DD",
  "issueId": "EXISTING-ISSUE-ID",
  "reason": "운영자가 승인한 당일 누락 발행 복구 사유입니다.",
  "requestedAt": "YYYY-MM-DDTHH:mm:ss+09:00",
  "expiresAt": "YYYY-MM-DDTHH:mm:ss+09:00",
  "allowLate": true,
  "dryRun": true,
  "confirm": "publish-and-send-once",
  "expectedBaseSha": "요청 커밋 바로 전 main의 40자리 SHA"
}
```

이 예시는 실행 가능한 실제 요청이 아닙니다. 타임스탬프를 실제 시각으로 바꾸고 만료는 작성 시각부터 **최대 1시간**으로 제한합니다. 요청 실행 시점도 같은 한국 날짜여야 합니다. 처음에는 `dryRun=true`로 검사하고, 결과가 정상일 때 새 requestId·시각·최신 expectedBaseSha를 가진 **새 별도 커밋**에 `dryRun=false`를 넣습니다.

서버가 아니라 GitHub workflow가 다음을 검사합니다: 정확한 저장소·main·push, 강제 push 아님, 승인 base와 event.before 일치, 이벤트 SHA와 checkout HEAD 일치, 해당 요청 파일만 변경됨, 유효기간과 정확한 글 ID·날짜. main이 먼저 바뀌면 오래된 승인은 실패하며 다시 최신 HEAD로 승인해야 합니다. 요청 파일은 정적 빌드 공개 산출물에 포함하지 않습니다. 다만 Git은 공개이므로 주소·키·수신자 목록은 절대 넣지 않습니다.

cron 실행은 이 요청 파일을 **읽지도 않습니다.** 남아 있는 오래된 요청으로 다음 날 메일이 다시 나가지 않습니다. 새 요청·다른 run ID라도 메일 중복 방지 키는 계속 **원래 호 ID + 구독자 ID**입니다.

## 처리 순서와 경계

1. 원고·메타데이터와 복구 조건을 검사합니다.
2. 새 공개라면 원고를 빌드한 후 기존 ID·date·slug를 보존해 `published`와 실제 `publishedAt`만 기록합니다. 다른 main 변경이 생기면 비강제 push가 실패하고 메일 단계로 진행하지 않습니다.
3. Cloudflare 운영 `/publication.json`의 원래 ID·날짜·제목·기사 URL이 검증한 원고와 같고 실제 기사의 HTTP 200 HTML과 내용 버전이 맞는지 확인합니다. 일반 신규 발행의 push가 실제로 성공한 직후에는 같은 실행에서 최대 15분 동안 배포를 확인합니다. 처음 2분은 10초, 이후에는 45초 간격입니다. 기존 공개 호와 명시적 복구에는 6분 상한을 유지합니다. 한 번의 웹 검증마다 매니페스트와 기사를 합해 최대 60회 GET만 허용합니다. 서울 날짜나 승인 범위가 바뀌면 진행하지 않습니다. 웹 확인 결과는 워크플로에서 별도 단계와 요약으로 기록합니다.
4. 웹 공개 확인 뒤 기존 Actions OIDC로 운영 구독 서비스의 인증·DB·메일 연결을 확인하고 발송 API를 호출합니다. 메일 연결과 웹 공개의 상태를 따로 확인합니다. 허용 목록에 있는 오류 코드만 집계 실패 진단에 남깁니다. 발송 완료 집계가 없을 때는 기존 수신 기록과 제공자 기록을 대조합니다.
5. 활성·인증·동의 완료 대상 중 **발송 기록 없는 대상만** 처리합니다. 기록을 삭제하거나 덮어쓰지 않습니다.
6. `remaining`·`unresolved`와 각 실패 집계를 확인하고 허용된 집계 필드만 로그에 남깁니다. 발송 POST 응답이 유실되면 이 실행에서 POST를 자동 재시도하지 않습니다. 웹 공개, API 수락과 실제 수신을 따로 보고합니다. 정상처럼 보여도 받은편지함 도착을 추정하지 않습니다.

이 경로는 임의 주소 테스트 메일 API가 아닙니다. 운영 호의 정상 수신 대상만 처리합니다. 개인 단독 진단 기능이 생겼다고 보고하지 않습니다. 반복 실행은 동일 수신자에게 같은 호를 추가 발송하기 위한 용도가 아닙니다.

## 12:07 ChatGPT 점검의 보조 실행

발행 실행이 `waiting_for_live_issue` 단계라면 `waitingOn`과 `nextMs`로 어떤 파일을 기다리는지 확인해 주세요. 정오를 넘겨도 원래 실행이 배포를 기다리는 동안에는 추가 복구 요청을 만들지 않습니다. `Delivery progress is inconsistent`는 중복 예약 또는 발송 집계가 진전되지 않았다는 신호입니다. 다음 묶음 발송을 멈추고 원장의 읽기 전용 조회 결과와 대조합니다.

유효한 당일 scheduled 원고와 CI 성공이 확인됐고 자동 실행이 누락됐으며 진행 중 실행이 없다면 기존 권한과 승인 범위 안에서만 방법 A 또는 B의 dry run부터 확인합니다. published 호는 자동 재전송하지 않습니다. 같은 날에는 오후·저녁에도 처리합니다. 별도 요청 커밋은 기존 명시적 대상·사유·유효기간 검사를 유지합니다. 승인·쓰기·브랜치 보호로 막히면 사용자에게 실제 상태를 알립니다.

예약 조회가 정상이라는 것과 이 보조 경로가 무인으로 성공했다는 것은 다릅니다. 실제 예약 실행에서 쓰기 승인이 필요한지도 별도로 검증해야 합니다. 이 보조 경로는 GitHub cron과 다른 push 이벤트를 사용하지만 GitHub Actions 전체 장애나 Cloudflare·메일 제공자 장애까지 독립적으로 해결하지는 못합니다.

## 검증 명령

```sh
node --test tech/scripts/release.test.mjs
cd tech
npm run validate
npm run test:content
npm run test:subscriptions
npm run build:cloudflare
```

회귀검사는 정상 시간창, 승인된 야간 복구, 승인 만료, 날짜 변경, 다른 글·여러 후보·draft·sample 거부, cron의 승인 무시, 잘못된 브랜치·변경 파일·stale HEAD 거부와 dry-run 기본값을 포함합니다. 기존 구독 검사에서 발송 중복 방지를 확인합니다.

## 공식 근거

- [GitHub 예약 이벤트의 지연·누락 조건](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- [GitHub 수동 workflow 실행](https://docs.github.com/actions/managing-workflow-runs/manually-running-a-workflow)
- [GitHub branch/path 필터](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)
- [Resend 중복 방지 키](https://resend.com/docs/dashboard/emails/idempotency-keys)

## 실행 완료와 진단 기록

WORKFLOW_COMPLETION.md를 함께 확인합니다. 원고 검사·회사 배포·발행·모니터는 역할에 맞게 기동하고, 실패 후에도 독립 검사와 최종 진단 저장을 수행합니다. workflow-result artifact는 업무 단계 스냅샷이며 마지막 phase=final 로그/summary에 업로드 결과까지 기록합니다. 이 단계 결과만으로 공개·메일 성공이라 판단하지 않습니다.

## 만료된 2026-12-27 한정 복구 기록

아래 내용은 과거 검증용입니다. 다시 사용하지 않습니다. 12월 26~29일 호 재전송과 과거 공지의 재사용은 허용되지 않습니다.

기존 방법 B의 격리된 main push에만 `date: "2026-12-27"`, `priorIssueDate: "2026-12-26"`, `issueId: "note-2026-12-26-shared-flow-field"`, `allowLate: true`를 사용합니다. 승인 시작 및 종료는 27일 KST, 최대 1시간, 먼저 dryRun=true입니다. 원래 공개 호 내용 해시 2bb1def8c7780295f27f71cc146b4d155864cf178e85ef3db942452cc1d07b8b 및 26일 11:57 KST cutoff를 고정합니다. 서버는 기존 서명 검증을 통과한 push 토큰의 SHA에 있는 승인 파일을 확인합니다. 기존 receipt와 현재 활성/동의 조건을 유지하며 unresolved 또는 한도 부족 시 전송하지 않습니다. dry-run의 실제 운영 공개 및 집계 확인 뒤에만 새 requestId와 최신 base의 별도 승인 push를 실행합니다. 날짜가 지나면 예외는 무효입니다. 사과 안내는 기존 workflow_dispatch 전용으로 이 경로에 포함되지 않습니다. 이 PR 자체는 발송 승인이 아닙니다.

이 예외는 정규 구독 발송용 OIDC 서명·audience·저장소 ID·main·workflow 검증을 그대로 사용하고 push SHA에 있는 고정 승인 파일을 추가로 검증합니다. 20초 미만 남은 승인으로는 새로운 제공자 요청을 시작하지 않습니다. 운영 안내 메일은 별도의 승인 ID와 workflow_dispatch 이벤트 검증이 있어 기존 push로 전환하지 않습니다. 향후 별도 안내 요청 경로가 필요하다면 기존 operator dispatch와 동등한 신뢰 정책, exact notice allowlist, isolated commit SHA, 별도 명시적 승인 및 수신 대상/receipt/한도 검증을 설계하고 승인받아야 합니다. 이번 변경에서는 새 인증 경로나 권한을 추가하지 않습니다.

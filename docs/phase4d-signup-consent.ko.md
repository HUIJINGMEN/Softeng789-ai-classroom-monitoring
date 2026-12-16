# Phase 4D: 가입 동의, 승인 대기 중 촬영, 한 번에 승인

[English](phase4d-signup-consent.md)

## 범위와 담당

Phase 4D는 Phase 4C(upstream PR #40, `f09b2a0`) 위에서 백엔드와 프론트엔드를 나눠 다시 만들었습니다.
예전 4D는 upstream PR #38 이전 코드를 기준으로 했기 때문에 병합하지 않고 동작만 옮겨 왔습니다. 2판(v2)은
upstream PR #41(`ae473db`: 자체 호스팅 비전 API와 그 가입 카메라)을 두 부분에 병합하고 동기화 결정 S1–S4를
따릅니다.

| 부분 | 구현 | 리뷰 | 브랜치(v1 → v2) |
| --- | --- | --- | --- |
| 백엔드와 V15 마이그레이션 | Codex | Claude (코드·보안 리뷰) | `codex-feat/signup-consent` → `codex-feat/signup-consent-v2` |
| 프론트엔드 | Claude | Codex | `claude-feat/signup-consent` → `claude-feat/signup-consent-v2` |
| 통합, UI 확인, 이 가이드 | Claude | Codex | `dojun-feat/signup-consent` → `dojun-feat/signup-consent-v2` |

Phase 4D가 추가하는 것:

- 가입할 때 학생과 주 보호자의 약관·개인정보 처리방침 동의
- 가입할 때 얼굴 출석과 수동 출석 중 선택, 18세 미만 학생을 위한 별도 얼굴 경로
- 보호자 동의 뒤 승인 대기 중 촬영
- Level, 수업, 보호자 확인, 사진 결정을 한 번에 처리하는 관리자 승인
- 가입과 승인 대기 중 촬영이 함께 쓰는 PR #41 카메라. 교사 감독 등록은 자체 카메라를 유지하고 준비 상태
  확인 뒤에만 엽니다.
- v2의 작은 동작 안내 개선 세 가지(U1–U3)

Phase 4C 규칙은 그대로입니다. 18세 미만 학생의 얼굴은 학생 본인 동의, 주 보호자의 얼굴 데이터 동의,
`MINOR_FACE_ENABLED`가 모두 있어야 처리합니다. 얼굴 처리를 거부하거나 철회해도 수업 이용은 같고 수동
출석이 남습니다.

## 결정

| | 결정 |
| --- | --- |
| E1 | PR #40 head인 `f09b2a0`에서 시작했습니다. #40 리뷰 수정은 4D 브랜치로 병합해 옵니다. v2는 PR #41(`ae473db`)을 merge commit으로 병합합니다. |
| S1 | 모든 자가 가입과 계정 활성화(claim)는 성인·미성년자 모두 사진 없이 수동 출석을 고를 수 있습니다. 새 성인은 얼굴을 골라야 했던 E2를 대신합니다. |
| S2 | `MINOR_FACE_ENABLED` 기본값은 PR #41대로 `false`이고, 운영 환경은 법률 검토 전까지 꺼 둡니다. 꺼져 있으면 미성년자는 수동 출석으로 가입하고, 승인 뒤 플래그가 켜지면 Phase 4C 동의 패널로 신청합니다. 로컬 기본값을 `true`로 둔 E3를 대신합니다. |
| S3 | 가입과 승인 대기 중 촬영은 PR #41 카메라를 기준으로 합니다. `local`에서만 가이드를 쓰던 E4를 대신합니다. "촬영 가이드"를 보세요. |
| S4 | OpenVINO는 성인 전용입니다. OpenVINO에서는 플래그가 켜져 있어도 미성년자에게 얼굴 동의 요청, 촬영, 사진 제출, 얼굴 승인이 없습니다. 가입과 보호자의 가입 허락은 그대로 진행됩니다. |
| M2 | 보호자 확인은 이메일 확인(`EMAIL_ATTESTATION`)으로 충분하며, 미성년자 얼굴 사진에도 적용합니다. 프로토타입용이며 출시 전에 다시 확인합니다. |
| 계약 10번 | 승인 대기 중인 미성년자는 주 보호자가 아직 활동하지 않았다면 얼굴 동의를 잃지 않고 주 보호자 정보를 고칠 수 있습니다. "주 보호자 정보 고치기"를 보세요. |

## 가입

`GET /api/auth/registration-options`에 `termsVersion`(`terms-v1`), `privacyVersion`(`privacy-v1`),
`minorFaceEnabled`, `minorNoticeVersion`(현재 provider의 Phase 4C 미성년자 고지)이 추가됩니다. PR #41부터
`provider`는 `openvino`일 수도 있습니다. 아래 "미성년자 얼굴 가능"은 플래그가 켜져 있고, provider가 `local`
또는 CARES이며, 얼굴 등록이 구성된 경우를 뜻합니다.

모든 자가 가입과 계정 활성화는 현재 약관과 개인정보 처리방침에 동의해야 합니다. 요청에는 `level`과
`classOfferingIds`가 없어야 합니다. Level은 승인 전까지 정해지지 않고, 계정 활성화는 학교가 정한 Level과
수업을 유지합니다. `attendanceMode`가 없는 요청은 거절합니다.

| 학생 | `attendanceMode` | 동의와 사진 |
| --- | --- | --- |
| 성인, 새 자가 가입 또는 계정 활성화 | `FACE` 또는 `MANUAL` | `FACE`(얼굴 등록을 쓸 수 있을 때만): 본인 동의, `adultConfirmed=true`, 현재 성인 고지, 사진 7장. `MANUAL`: 얼굴 동의와 사진 없음 |
| 미성년자, 새 자가 가입 또는 계정 활성화, 미성년자 얼굴 가능 | `FACE_LATER` 또는 `MANUAL` | `FACE_LATER`: 현재 미성년자 고지에 대한 본인 동의, `adultConfirmed=false`, 사진 없음 |
| 미성년자, 미성년자 얼굴 불가(플래그 꺼짐, OpenVINO, 얼굴 미구성) | `MANUAL` | 동의와 사진 없음. 가입 화면에 지금은 18세 미만이 얼굴 출석을 쓸 수 없다고 표시 |

얼굴 단계에는 수동 출석으로 가는 링크("Prefer not to use face photos?"와 카메라의 "Use manual attendance")가
있어서 가입 화면을 떠나지 않고 바꿀 수 있습니다.

`POST /api/auth/account-links/inspect`는 유효한 `STUDENT_REGISTRATION` 링크에 `existingAccount`를
돌려줍니다. 학교가 만든 계정의 링크면 `true`, 새 이메일이면 `false`입니다. S1부터 가입 화면은 어느 쪽이든
수동 출석을 보여 줍니다. 서버는 가입 요청 때 계정 연결을 다시 확인합니다.

## 보호자 방문

주 보호자(1번)는 `GUARDIAN_VERIFICATION` 메일을 한 통 받습니다. 메일은 학생이 요청할 때만 보냅니다. 한 번
방문으로 다음을 기록합니다.

- 방문자가 부모 또는 법정 보호자라는 확인(`guardianAttested`)
- `guardian-signup-v1`에 따른 가입 허락
- 현재 약관과 개인정보 처리방침 동의
- 얼굴 동의가 제안된 경우(`faceConsentOffered`: `FACE_LATER`인 미성년자, 미성년자 얼굴 가능, 본인 동의가
  철회되지 않음) 현재 provider의 Phase 4C 보호자 고지(`guardianFaceNoticeVersion`)에 대한 동의 또는 거부. 둘 중 하나를
  꼭 골라야 합니다.

동의하면 현재 주 보호자 revision에 Phase 4C `GuardianFaceConsent` grant(`GUARDIAN_VERIFICATION_LINK`)를
추가합니다. 거부하면 가입 허락은 남고 등록은 수동 출석으로 바뀌어 계속 진행됩니다. 가입 허락은 얼굴 동의를
뜻하지 않습니다. 잘못된 링크는 모두 같은 400을 돌려주고, 검증에 실패하면 링크를 소모하지 않습니다.

인증된 주 보호자를 유지한 채 활성화한 계정은 대기 화면의 "Email my main guardian about face attendance"로
보호자에게 얼굴 동의를 요청할 수 있습니다.

## 승인 대기 중 촬영

`GET /api/auth/students/{id}/registration-attendance`에 `captureAllowed`와 `faceSetup`이 추가됩니다.

| `faceSetup` | 뜻 |
| --- | --- |
| `NONE` | 수동 출석 |
| `AWAITING_GUARDIAN` | 미성년자가 주 보호자의 가입 허락과 얼굴 동의를 기다림 |
| `READY_TO_CAPTURE` | 촬영할 수 있고 기다리는 사진이 없음 |
| `PHOTOS_PENDING` | 사진 7장이 학교의 확인을 기다림 |
| `PHOTOS_EXPIRED` | 사진(성인 또는 미성년자)이 확인 전에 만료됨 |

미성년자의 `captureAllowed`에는 다음이 모두 필요합니다: 승인 대기, 미성년자 얼굴 가능, 철회되지 않은 본인 동의,
현재 revision에 대한 주 보호자 이메일 인증·가입 허락·보호자 확인, 현재 provider의 보호자 고지로 받은 열린
Phase 4C grant. 관계 확인은 승인 때 합니다. 이 조건을 갖춘 미성년자는 기다리는 사진을 바꾸거나 만료 뒤 다시
촬영할 수도 있습니다. 성인은 사진이 만료된 뒤에만 다시 촬영할 수 있습니다.

얼굴 경로를 더 이상 끝낼 수 없으면(미성년자 얼굴 불가 상태의 미성년자, 얼굴 등록이 꺼진 상태의 성인) 대기
화면이 그렇다고 알리고, 촬영 버튼을 숨기고, 수동 출석을 안내합니다. 끝낼 수 없는 얼굴 경로를 기다리라고 하지
않습니다. 미성년자에게는 주 보호자의 가입 허락이 아직 필요한지 알려 줍니다. 아직 인증하지 않은 보호자는
"Send main guardian verification"으로 허락하고, 이미 인증한 보호자에게는 메일을 다시 보내자고 하지 않습니다.
닫힌 경로에서는 서버가 그 요청을 거절하기 때문입니다.

학생은 대기 화면에서 가입과 같은 카메라로 촬영합니다.

- `POST .../registration-capture-check`: `image` 한 장. 가입 때와 같은 사진별 검사이며, OpenVINO에서는
  요구한 포즈도 검사합니다. 대기 중 검사는 공개 가입의 `adultConfirmed`를 보내지 않습니다.
- `POST .../registration-captures`: `metadata`, `images` 7장(합계 7 MiB), `consentGiven=true`, 현재 고지,
  성인은 `adultConfirmed=true`. 포즈 순서는 `front, slight_left, left, slight_right, right, chin_up,
  chin_down`입니다.
- 다시 제출하면 기다리던 사진을 바꿉니다. 아직 기다리는 사진을 바꾸면 첫 제출의 7일 기한이 그대로이고,
  만료된 뒤 다시 제출하면 새 제출 시각부터 7일입니다. 승인 때 쓰는 동의 시각은 마지막 제출 시각입니다.
- 횟수 제한: 사진 검사는 분당 학생 60, IP 60, 전체 120회, 제출은 시간당 학생 10, IP 30, 전체 120회입니다.
  서버 인스턴스별 메모리에서 셉니다. 넘으면 429 problem+json `Too many photo requests. Wait and try again.`을
  돌려주고 `Retry-After`는 없습니다.

대기 화면에서는:

- 제출이 413이나 429를 받으면 사진 7장을 그대로 두고 서버 안내를 보여 주며, 저절로 다시 보내지 않습니다.
- 사진을 지목한 422(`Capture N of 7 …`)는 그 사진만 다시 찍게 하고 서버의 상세 문구를 유지합니다.
- 제출이 409를 받으면 등록이 바뀌었다는 뜻입니다. 상태를 다시 읽고 더 이상 촬영할 수 없으면 카메라를 닫습니다.
- 사진별 검사가 401, 403, 409를 받으면 권한이 없어졌을 수 있으므로 카메라를 바로 닫고 상태를 다시 읽습니다.
  여전히 허용되면 찍어 둔 사진과 함께 다시 열고, 거절되거나 읽기에 실패하면 동의 체크와 사진을 지우며, 늦게
  온 검사 응답은 무시합니다.
- 그 밖의 사진별 검사 실패(429, 503 포함)는 학생이 다시 시작할 때까지 자동 촬영을 멈춥니다.

"Use manual attendance"(`PUT .../registration-attendance/manual`)는 가입 시점 동의를 끝내고 기다리던 사진을
지웁니다. v2에서는 먼저 확인창을 띄웁니다(U3).

## 주 보호자 정보 고치기

얼굴 경로에 있는 승인 대기 미성년자는 주 보호자의 이메일, 이름, 관계를 바꿀 수 있습니다. 전화번호만 바꾸면
revision이 그대로라 아래 내용이 적용되지 않습니다.

| 주 보호자가… | 저장하면 |
| --- | --- |
| 아직 활동하지 않음: 이메일 인증, 가입 허락, 보호자 확인, 약관 동의, Phase 4C grant(종료된 것 포함)가 없고 기다리는 사진도 없음 | 새 revision을 만듭니다. 예전 확인 링크는 같은 400으로 거절됩니다. 학생 본인 동의와 `FACE_LATER`는 유지되고 철회 기록도 남지 않습니다. 상태는 `AWAITING_GUARDIAN`이며, 새 보호자가 가입 허락과 얼굴 동의를 해야 촬영할 수 있습니다 |
| 이미 활동함 | 학생의 가입 얼굴 동의를 영구히 철회하고, 열린 grant를 닫고, 기다리던 사진을 지우고, 수동 출석으로 바꿉니다. 정보를 다시 고쳐도 복구되지 않습니다. 승인 뒤에는 Phase 4C 동의 패널로 다시 신청합니다 |

보조 보호자를 바꾸는 것은 어느 쪽에도 영향이 없습니다. 링크를 열어 보거나 메일을 요청한 것은 활동으로 보지
않습니다. 보호자 확인과 프로필 저장이 동시에 일어나면 먼저 커밋된 쪽이 이깁니다. 저장이 먼저면 예전 링크는
400, 보호자 확인이 먼저면 오래된 프로필 저장은 409입니다.

승인 대기 화면의 프로필 편집기는 등록 상태를 읽어서 저장 전에 어느 경우인지 알려 줍니다. 얼굴 출석이 끝나는
변경이거나, 보호자 정보와 상관없이 상태를 읽지 못했으면 "I understand that saving ends face attendance for this signup and deletes any
face photos waiting for the school"을 체크해야 저장할 수 있습니다. 저장으로 주 보호자의 revision이 바뀌면,
미성년자의 열린 카메라는 등록 상태를 다시 읽기 전에 바로 닫히고 찍은 사진도 버립니다. revision이 그대로인
저장(전화번호, 보조 보호자)은 카메라를 닫지 않습니다. 저장할 때마다 대기 화면이 등록 상태를 다시 읽고, 더 이상
촬영할 수 없으면 열려 있던 카메라를 닫습니다. 상태 응답이 촬영을 거부하면 프로필 조회가 늦거나 실패해도 그 즉시 카메라를 닫습니다.
촬영은 가장 최근 조회 결과로만 시작할 수 있습니다. 조회하는 동안은 "Checking your registration…"이 보이고,
조회가 실패하면 오류와 "Try again" 버튼이 나오며 조회에 성공할 때까지 촬영할 수 없습니다. 보호자 메일을 요청하면
"Verification email requested. Ask your guardian to check their inbox and spam folder."라고 알립니다. 서버는
요청을 접수(202)만 하기 때문입니다.

## 철회

Phase 4C의 모든 철회 경로(학생, 보호자 링크, 관리자 기록, 수동 출석 전환, 보호자가 활동한 뒤의 보호자 변경)는
같은 트랜잭션에서 가입 시점 동의도 끝내고 기다리던 사진을 지웁니다. 바뀌는 것이 없는 철회는 기록을 남기지
않습니다. 철회된 가입 동의는 되살아나지 않습니다.

## 한 번에 승인

관리자 대기 목록(`GET /api/admin/students/pending`)에 `faceSetup`과 `guardianCheck {required, currentStep:
DETAILS_REQUIRED | EMAIL_PENDING | SIGNUP_PERMISSION_PENDING | READY}`가 추가되고, upstream의
`requestedClasses`는 그대로 둡니다. 학생이 기존에 요청한 수업의 과목 코드 목록이며 없으면 빈 배열입니다. 대기 목록의
각 줄은 이를 "Requested classes"로 보여 주고(없으면 표시하지 않음), 승인 창도 보여 주며(없으면 "none"), 대기 목록
검색에도 씁니다. 실제 반은 관리자가 따로 골라 `classOfferingIds`로 보내며, 요청 과목으로 자동 입력하지 않습니다.
`GET /api/admin/students/{id}/registration-face`에 `photoRevision`이 추가됩니다.

`POST /api/admin/students/{id}/approve`:

```json
{ "identityConfirmed": true, "level": "LEVEL_1", "classOfferingIds": ["<open class>"],
  "guardianConfirmation": "EMAIL_ATTESTATION", "facePhotosApproved": true, "photoRevision": "7" }
```

- `classOfferingIds`는 최종 목록이며 열린 수업이 하나 이상 있어야 합니다. 빠진 기존 ACTIVE 수업은
  `WITHDRAWN`으로 남깁니다. 학생의 대표 course는 선택한 수업 중 수업 코드가 가장 앞선 것입니다.
- 보호자 확인이 필요하면 `guardianConfirmation`이 필수입니다: `EMAIL_ATTESTATION`, `PHONE`, `IN_PERSON`,
  `ENROLMENT_RECORD`. `EMAIL_ATTESTATION`은 현재 revision의 보호자 확인 기록이 있어야 하고, 없으면 학교가
  실제로 쓴 방법을 고릅니다.
- `facePhotosApproved=true`는 기다리는 사진 7장과 검토한 `photoRevision`이 필요합니다(없으면 400, 바뀌었으면
  409이므로 다시 불러와 검토). `false`는 기다리던 사진을 지우고 수동 출석으로 승인합니다.
- 모두 학생 잠금 아래 한 트랜잭션에서 처리하고 실패하면 함께 되돌립니다. 열린 grant가 있는 미성년자는 커밋
  직후부터 얼굴 출석을 쓸 수 있고, 그 전에는 쓸 수 없습니다.

승인 화면은 학생의 현재 Level과 수업(계정 활성화는 학교가 정한 값)을 불러오고, 이 값과 열린 수업을 불러오기
전에는 승인을 막습니다. 관리자 확인 체크는 고른 Level, 수업, 보호자 확인 방법, 사진 결정, 사진 버전에 묶여서
하나라도 바뀌면 풀립니다. 체크한 값으로 되돌려도 다시 체크해야 합니다. 대기 목록은 승인이나 거절보다 먼저 시작한 새로고침 결과를 버립니다. 기다리는
사진이 7장이 아니거나 화면이 모르는 얼굴 등록 상태면 "Face setup needs checking"으로 보고 승인을 막은 채
"Reload photos"를 보여 줍니다. 그래서 아무도 확인하지 않은 사진이 수동 출석 승인으로 지워지는 일이 없습니다.
빠르게 두 번 누르거나 Enter를 눌러도 승인이나 거절은 한 번만 보내고, 검토 창이 닫힌 뒤 Toast로 결과를
알립니다(U1, U2). 거절이 실패하면 거절 확인창 안에 이유를 보여 주고, 창을 닫거나 다른 학생을 고르면 지웁니다.

대기 목록은 `registration-options`도 한 번 읽습니다. 미성년자 얼굴을 쓸 수 없는 상태에서 동의나 사진을 기다리는
미성년자의 얼굴 단계, 또는 얼굴 등록이 꺼진 상태의 만료된 사진은 "Face attendance unavailable"로 보이고, 승인 창은
수동 출석으로 승인한다고 안내합니다. 이미 보낸 사진은 그대로 결정할 수 있습니다. 설정을 불러오기 전에는 평소
문구를 쓰되 "기다린다"고 하지 않습니다("No guardian face consent yet").

## 승인 알림 메일

미성년자 승인이 커밋되면, SMTP가 설정된 경우에만 서버가 백그라운드 실행기에서 인증된 주 보호자에게 메일을
한 번 보내 봅니다. 메일에는 링크가 없고 학생 표시 이름, 승인 사실, 얼굴 출석 사용 여부, 철회 방법만 들어
있습니다. 실패하거나 결과가 불확실해도 다시 보내지 않습니다. 연락처는 로그에 남기지 않습니다.

## 촬영 가이드

가입, 계정 활성화, 승인 대기 중 촬영이 PR #41 카메라(`RegistrationCamera`)를 함께 씁니다. 대기 화면은 자체
검사 경로를 넘기고 공개 가입의 동의 필드는 넘기지 않습니다.

- OpenVINO(성인 전용): 자동으로만 찍고 서버가 사진마다 포즈도 검사합니다. 고칠 수 있는 거부(흐림, 조명,
  포즈 등)는 잠시 뒤 다시 시도하며 포즈에는 방향 안내를 붙입니다. 요청이 실패하면 "Resume auto capture"를
  누를 때까지 자동 촬영을 멈춥니다. 수동 셔터는 없습니다.
- `local`: "Start auto capture"로 브라우저 안 가이드를 실행합니다. 자동 촬영이 돌지 않을 때는 "Capture
  photo"를 쓸 수 있습니다.
- CARES: 포즈 안내와 "Capture photo"를 쓰고 자동 촬영은 없습니다.
- 사진별 재촬영, "Cancel retake", "Retake all photos"는 모든 provider에서 됩니다. 최종 제출이 사진을
  지목하면(`Capture N of 7 …`, 422) 그 사진만 다시 엽니다.
- 카메라의 "Use manual attendance"는 가입 화면에서는 수동 출석으로 바꾸고, 대기 화면에서는 U3 확인창을 엽니다.
- 어느 쪽이든 서버가 모든 사진을 검사합니다. 어떤 가이드도 실제 사람인지 확인하지 않습니다.

교사 감독 등록은 PR #41 카메라와 API(`POST /api/vision/students/{id}/capture-check`, 변경 없음)를 그대로
씁니다. 카메라를 열기 전에 학생의 얼굴 프로필을 다시 읽습니다(`enrollmentReadiness`: 얼굴 출석 켜짐, 동의
유효). 준비되지 않은 프로필은 이유를 보여 주고 카메라를 열지 않습니다. 조회에 실패하면 "Try again"과 "Close
enrollment"만 보여 줍니다. 가입용 성인 확인이나 포즈 검사를 강제하지 않습니다.

## 동작 안내(v2)

v2는 아래 세 가지만 더합니다. 나머지 편의 기능은 Phase 4E로 넘깁니다.

- U1 결과 안내: 결과를 알아보기 어려운 동작은 요청이 끝난 뒤 버튼 옆 상태 문구나 화면의 Toast로 한 번만
  알립니다. 프로필 편집기는 "Profile saved."를 Save 옆에, 메일 결과를 메일 버튼 옆에 보여 줍니다. 메일 요청은
  "Verification email requested. Ask your guardian to check their inbox and spam folder."(학생 본인 메일은
  "Check your inbox and spam folder.")라고 알립니다. 서버는 접수(202)만 하므로 메일이 도착했다고 말하지
  않습니다. 관리자 보호자 검토는 "Relationship check recorded."를, 승인·거절은 검토 창이 닫힌 뒤 Toast를
  보여 줍니다. 실패하면 이유와 다시 시도할 방법을 유지합니다. 가입, 보호자 방문, 계정 활성화 지원은 이미
  화면이 바뀌거나 결과를 알려 주므로 더하지 않습니다.
- U2 진행 표시와 중복 요청 방지: 누른 버튼에 진행 문구("Saving…", "Requesting email…", "Submitting
  securely…", "Switching…", "Approving…", "Rejecting…")를 보여 주고, 버튼이나 Enter를 아무리 빨리 눌러도
  요청은 한 번만 보냅니다. 같은 동작과 충돌하는 동작만 잠급니다. 대기 화면의 보호자 메일과 수동 전환은 서로
  잠그지 않습니다. 실패하거나 시간이 초과되면 다시 시도할 수 있습니다. 서버 검사는 그대로입니다.
- U3 수동 전환 확인: 대기 화면에서 "Use manual attendance"(또는 카메라의 링크)를 누르면 기존 PUT 전에
  "Switch to manual attendance?" 확인창을 띄웁니다. 가입 얼굴 동의가 끝난다고 알리고, 기다리는 사진이 있을
  때만 ClassLens 대기 사진을 지운다고 말하며("Remove photos and switch"), 그때 CARES 연구실 서비스가 보관한
  사본은 여기서 지우지 못한다는 점을 덧붙입니다. Cancel, Esc, 닫기 버튼은 요청을 보내지 않고 확인은 한 번만
  보냅니다. 실패하면 확인창에 이유를 남기고 완료로 표시하지 않습니다. 첫 가입의 수동 선택과 다른 철회
  경로에는 확인창을 넣지 않습니다.

## 약관과 고지문

약관, 개인정보 처리방침, 학생과 보호자의 얼굴 고지문 화면 문구는 프론트엔드(`features/legal-notices`)가,
버전 문자열은 서버가 맡습니다. 문구는 "TEST ONLY" 자리표시가 있는 초안이며 출시 전에 법률 검토가 필요합니다.
미성년자는 보호자 동의와 감독 아래 쓴다는 점, 보호자 정보를 입력해도 메일이 가지 않는다는 점, CARES의 경우
사진을 연구실 서버로 보내 저장하며 ClassLens가 원격으로 지울 수 없다는 점을 적었습니다.

## 데이터베이스

`V15__signup_consent_flow.sql`:

- 출석 모드 CHECK에 `FACE_LATER`를 추가합니다.
- `signup_consents`를 만듭니다: 학생의 약관·개인정보 버전과 시각, 미성년자 가입 얼굴 고지·시각·최종 철회,
  보호자 revision·확인과 보호자의 약관·개인정보 동의. 각 묶음은 전부 있거나 전부 없어야 합니다.

현재 증빙만 보관하며 변경 이력을 모두 남기지는 않습니다. 기존 학생에게는 행을 만들지 않습니다. 로컬
legacy-webcam overlay에서는 같은 마이그레이션이 V16입니다.

## 알려진 한계

- M2: 이메일 확인만으로 미성년자 얼굴 사진을 쓸 수 있습니다. 출시 전에 다시 확인합니다.
- `MINOR_FACE_ENABLED`는 미성년자 얼굴 법률 검토 전까지 `application.yml`과 `application-production.yml`
  모두 `false`입니다(S2). 로컬이나 테스트 스택에서만 켭니다.
- 약관과 고지문은 초안입니다.
- CARES의 경우 연구실 서버에 저장된 사진은 철회해도 지워지지 않습니다.
- 예전 얼굴 등록 API는 이 규칙 밖에 있습니다(Phase 4C 알려진 한계).
- CARES에는 자동 촬영이 없습니다(S3).
- 촬영 횟수 제한은 서버 인스턴스별입니다.
- `VisionServiceTest.historyIsBoundedAndInvalidChangesDoNotLeaveEvents`는 두 기록의 시각이 같으면 실패할 수
  있습니다. 수정(`62db647`)은 이 브랜치에 없습니다.

## 검증

v2 프론트엔드, `claude-feat/signup-consent-v2`의 `396ca98`(이 기록 전 마지막 코드 커밋):

| 검사 | 결과 |
| --- | --- |
| `cd frontend && npm test` | 통과: 643건, 실패 0, 모듈 경계 검사 포함 |
| `cd frontend && npm run build`, `npx tsc --noEmit` | 통과 |
| 백엔드, AI 서비스, 스크립트 테스트 | Codex의 v2 인계와 v2 통합 확인에 기록 |

v1, PR #41 이전:

| 검사 | 결과 |
| --- | --- |
| `cd backend && mvn -q test` | 통과(Codex, `6ea422e`): 936건 중 927건 통과, 실패 0, 생략 9(PostgreSQL 필요 8, `CV_TEST_SERVICE_URL` 필요 1) |
| `cd frontend && npm test` | 통과(`f022480`): 602건, 실패 0, 모듈 경계 검사 포함 |
| `cd frontend && npm run build`, `npx tsc --noEmit` | 통과(`f022480`) |
| 스크립트 테스트 | Codex: 13건 통과, 알려진 Windows 오류 7건(`os.O_DIRECTORY`, 심볼릭 링크 권한) |
| `scripts/test-local-legacy-webcam-migrations.py` | 통과(Codex): 4건 |
| AI 서비스 테스트 | 실행 안 함: Phase 4D는 AI 서비스를 바꾸지 않음 |
| PostgreSQL 스키마 검사(`SignupConsentPostgresTest` 포함) | 여기서는 실행 안 함: Docker 필요(Ubuntu CI) |

## 통합 확인

아래는 v1 기록입니다. v2 확인은 교차 리뷰 뒤 `dojun-feat/signup-consent-v2`에서 하고 그때 여기에 기록합니다.

2026-12-14에 main checkout의 `dojun-feat/signup-consent`에서 확인했습니다. 스택은 `7d0fe47`의 코드(Codex
`6ea422e` + Claude `0620a75`)로 돌았고, `cddb6fe`는 테스트 수정 `82fddf8`만 더합니다. 데이터베이스는
`classroom_4b`(시작할 때 V15 적용), `CV_PROVIDER=local`, `MINOR_FACE_ENABLED`는 켜짐(기본값)이고, 계정 메일은
Brevo로 보냈습니다. 학생은 Chrome 시크릿 창에서 실제 웹캠으로 촬영했고, 보호자는 일반 Chrome 창에서 링크를
열었으며, 관리자 단계는 내장 브라우저에서 했습니다.

통합 트리 검사: `7d0fe47`에서 프론트엔드 테스트(602), `tsc`, 빌드 통과. `cddb6fe`에서
`SignupConsentFlowTest`(64) 통과.

| 흐름 | 결과 |
| --- | --- |
| 성인 가입: 자동 촬영 7장 후 승인 | 통과. Level, 수업, 사진 결정, 확인 체크가 모두 있어야 승인 버튼이 켜지고, Level을 바꾸면 확인 체크가 풀립니다. 학번 발급, 얼굴 프로필 활성, 메일 없음. |
| 미성년자 가입 → 보호자 메일 → 보호자 방문에서 동의 → 대기 중 촬영 → 승인(이메일 확인, 얼굴 켜기) | 통과. 보호자에게 "Face attendance is on." 메일이 왔습니다. |
| 보호자가 방문에서 얼굴 동의를 거부 | 통과. 수동 출석이 되고, 승인 메일에 얼굴 출석이 꺼졌다고 나옵니다. |
| 계약 10번: 보호자가 응답하기 전에 주 보호자 이메일 정정 | 통과. 학생 본인 동의가 남고, 새 보호자에게도 얼굴 선택지가 나옵니다. |
| 계약 10번: 정정 전 주소로 보낸 옛 링크 | 통과. 오류 화면. |
| 계약 10번: 보호자가 응답한 뒤 주 보호자 변경 | 통과. 저장 전에 경고와 확인 체크가 나오고, 저장하면 촬영 버튼이 사라지고 수동 출석으로 바뀌며 두 동의가 끝납니다. |
| 관리자가 사진을 불러온 뒤 사진 교체(390×844) | 통과. 409 안내와 함께 승인이 막히고, Reload photos가 사진 결정과 확인 체크를 풀며, 교체해도 첫 기한이 유지됩니다. |
| 학교가 만든 계정 활성화(Add student → Help activate account) | 통과. 이름, 비밀번호, 생년월일, 보호자를 다시 받고, 계정을 승인 대기로 돌리며 Level과 수업을 유지합니다. 18세 미만 생년월일은 보호자 경로로 가고, 성인은 7장을 찍어 승인됐습니다. |
| 관리자, 학생 본인, 보호자 메일 링크의 철회 | 통과. 모두 템플릿을 지우고 동의를 끝냈으며, 수업은 그대로입니다. |
| 승인된 미성년자의 Phase 4C 경로: 본인 동의 → 보호자 얼굴 동의 메일 → 가이드 카메라로 교사 감독 등록 | 통과. 등록됐고 본인 동의와 보호자 동의가 유효합니다. 교사 계정은 메일 방식(Create account → Activate your account → Staff)으로 활성화했습니다. |
| 크기 1440×1000, 1180×820, 820×1180, 440×956, 402×874, 390×844, 360×780 | 통과. 관리자 대기 목록과 검토 창, 사진 목록(휴대폰은 한 줄에 2장), 미성년자와 성인의 가입 1~4단계, 미성년자 얼굴 고지 창: 가로 넘침 없음, 잘림 없음, 버튼 접근 가능. |

실행 안 함:

- `MINOR_FACE_ENABLED=false` 가입: 건너뜀. 프론트엔드와 백엔드 테스트가 다룹니다.
- 대기 화면, 보호자 방문 페이지, 교사 등록 카메라의 크기별 확인: 로그인한 학생이나 유효한 링크가 필요합니다.
- 실제 휴대폰, 태블릿, Safari, CARES.

확인 중 찾은 것:

- 생년월일 안내가 아직 "18세 미만은 모두 수동 출석"이라고 했습니다. 이 기록과 함께 고쳤습니다.
- 공통 표 페이지 이동 영역이 휴대폰에서 760px 너비입니다. 카드가 잘라 내서 "Showing" 글자는 보이고, 여러 페이지일
  때의 페이지 버튼은 확인하지 않았습니다. Phase 4D에서 생긴 것이 아닙니다.
- 보호자가 방문에서 얼굴 동의를 거부하면 승인 전에는 바꿀 수 없습니다. 승인 뒤에는 Phase 4C 경로를 씁니다.
- 학생이 프로필에서 철회하면 철회 안내 바로 아래에 동의 양식이 나옵니다(Phase 4C 패널). 테스트 중 실수로 다시
  동의했고, 템플릿은 지워진 채였습니다.

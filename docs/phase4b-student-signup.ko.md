# Phase 4B: 학생 가입, 보호자, 학생 ID

[English](phase4b-student-signup.md)

## 범위와 역할

Phase 4B는 upstream main `836b1d7`(PR #38) 위에서 분담 작업으로 다시 만들었습니다.

| 부분 | 구현 | 리뷰 | 브랜치 |
| --- | --- | --- | --- |
| 백엔드, V13 마이그레이션, 오버레이 스크립트 | Codex | Claude | `codex-feat/student-signup-guardians` |
| 프론트엔드 | Claude | Codex | `claude-feat/student-signup-guardians` |
| 통합, UI 확인, 이 가이드 | Claude | Codex | `dojun-feat/student-signup-guardians` |

예전 Phase 4B 브랜치는 병합하지 않고 옮겨 왔습니다. 예전 버전은 직접 입력하는 학생 ID, 학생 ID 로그인,
보호자 한 명 구조였습니다. 이 버전은 PR #38 작성자와 합의한 내용을 따릅니다.

보호자 허락은 가입에 대한 허락일 뿐입니다. 생체정보 동의, 로컬 카메라 분석, 관찰 공유, 실시간 영상 공유를
대신하지 않습니다.

## 가입 정책

- 가입은 네 단계입니다: 계정, 본인 정보(생년월일 먼저), 부모 또는 보호자, 얼굴 사진. 얼굴 사진은 성인만
  찍습니다.
- 모든 가입에는 과거 날짜의 생년월일과 보호자 1-3명이 필요합니다. 1번이 주 보호자입니다. 성인도 주
  보호자를 입력합니다. PR #38 작성자와의 합의를 따른 것이며, 나중에 성인은 선택으로 바뀔 수 있습니다.
- 보호자마다 이름, 관계, 올바른 이메일, 전화번호(숫자 7-15자리)가 필요합니다. 보호자 이메일은 학생의
  로그인 이메일 및 연락용 이메일과 달라야 합니다. 대소문자와 앞뒤 공백은 무시하고 비교합니다. 주소가
  다르다고 보호자임이 증명되지는 않습니다.
- 가입하려면 연락처 정책 `registration-guardian-contact-v1`에 동의해야 합니다.
- 나이는 Pacific/Auckland 달력 날짜로 계산합니다. 만 18세 생일 당일부터 성인입니다. 2월 29일 생일은 Java
  `LocalDate.plusYears`를 따릅니다. 이는 이 프로젝트의 업무 기준이며, 법적 동의 연령에 대한 주장이
  아닙니다.
- 18세 미만 학생은 수동 출석으로 가입하고 사진을 찍지 않습니다. 성인 얼굴 파일럿은 미성년 생년월일을
  거절합니다.
- 로그인은 이메일만 씁니다. 학생 ID 로그인과 보호자 로그인은 없습니다.

## 가입, 인증, 승인

1. 직접 가입한 계정은 학생 ID 없이 `PENDING`으로 시작합니다. 대기 화면에는 "Issued on approval"이
   보입니다.
2. 대기 화면은 포털과 같은 프로필 편집기를 씁니다. 미성년자는 여기서 주 보호자에게 인증 메일을 보낼
   수 있습니다.
3. 보호자가 링크를 엽니다. 여는 것만으로는 아무것도 바뀌지 않습니다. 확인은 CSRF로 보호된 POST로
   하며, 가입 허락에 체크하고 안내문 `guardian-signup-v1`을 받아야 합니다.
4. 관리자는 가입 신청의 보호자 정보를 열어 관계를 따로 확인(`ENROLMENT_RECORD` 또는 `IN_PERSON`)한 뒤
   확정합니다. 확정하려면 주 보호자의 현재 리비전, 인증된 이메일, 가입 허락이 있어야 합니다.
5. 승인에는 생년월일이 필요합니다. 미성년자는 주 보호자의 이메일 인증, 가입 허락, 관계 확인도 모두
   필요합니다. 성인은 보호자 조건이 없습니다. 승인할 때 학생 ID가 발급됩니다.

인증 링크는 한 번만 쓸 수 있고 30분 뒤 만료됩니다. 링크는 학생과 주 보호자의 리비전에 묶여 있어서,
리비전이 바뀌면 아직 쓰지 않은 링크는 작동하지 않습니다. 형제가 보호자 이메일을 같이 써도 학생마다
링크와 확인 기록은 따로입니다.

보호자 인증 메일에는 한도가 두 가지 있습니다.

- 받는 주소마다: 시간당 3회(기존 계정 메일 한도)
- 학생마다: 3회, 그 뒤 1시간 대기

받는 주소 한도에 걸려 거절된 요청도 학생 한도 3회 중 1회를 씁니다. 그래서 보호자 주소를 같이 쓰는
형제는 대기에 더 빨리 걸립니다. 어느 한도든 넘으면 429 problem+json을 돌려주고, 프로필에 서버 메시지가
그대로 보입니다.

## 보호자 수정

대기 학생과 승인 학생은 같은 규칙을 따릅니다. 할 수 있는 것은 다음과 같습니다.

- 보호자 추가(최대 3명)
- 모든 보호자의 모든 항목 수정
- 보호자 2, 3 삭제

주 보호자는 지울 수 없고, 보호자는 최소 한 명 남아야 합니다.

저장하면 주 보호자의 기록된 확인이 다음과 같이 지워집니다.

| 주 보호자 변경 | 지워지는 것 |
| --- | --- |
| 새 이메일 | 이메일 인증, 가입 허락, 관계 확인 |
| 이미 기록된 이름이나 관계 변경 | 관계 확인만 |
| 전화번호 변경, 비어 있던 이름이나 관계 채우기 | 없음 |

새 이메일이나 기록된 이름·관계 변경은 주 보호자의 리비전도 바꿉니다. 학생이 저장하기 전에 프로필
편집기가 저장하면 지워질 확인을 알려 줍니다. 학생이 미성년자이고 주 보호자가 아직 인증 전이면, 이미 보낸
인증 메일이 더 이상 작동하지 않는다는 안내도 보입니다.

V13이 복사한 주 보호자에는 리비전이 없습니다. 학생이 다음에 프로필을 저장하면 리비전이 생기고, 어떤
확인도 지워지지 않습니다(`fcd5626`). 보호자 인증 메일과 관리자의 관계 확인에는 이 리비전이 필요하고,
이름과 관계도 채워져 있어야 합니다.

다음 중 하나에 해당하면 연락처 정책에 다시 동의해야 합니다.

- 주 보호자가 새로 생기거나 이메일이 바뀜
- 다른 보호자의 이메일이 저장된 이메일 목록에 없음

보호자 2, 3을 지우거나 순서를 바꾸는 것만으로는 다시 동의하지 않아도 됩니다. 동의가 필요하면 PUT에
`contactPolicyAccepted: true`와 `contactPolicyVersion: "registration-guardian-contact-v1"`이 담기고,
서버가 동의 시각을 기록합니다.

생년월일 규칙:

- 대기 학생은 과거 날짜를 유지해야 합니다.
- 생년월일이 없는 승인 학생은 비워 두거나 한 번 입력할 수 있습니다.
- 저장된 생년월일은 학생이 바꿀 수 없습니다.
- 계정에 얼굴 동의나 얼굴 등록 정보가 있으면 처음 입력하는 생년월일이 18세 미만일 때 거절됩니다.

## 관리자가 만든 학생과 계정 연결(claim)

관리자 생성:

- 학생은 관리자만 만들 수 있습니다(`POST /api/staff/students`). 교사에게는 Add student가 보이지
  않습니다.
- 가입 규칙대로 보호자 1-3명이 필요합니다. 인증, 허락, 확인 없이 저장되며 `signupChecksRequired`는
  false로 남습니다.
- 계정은 바로 `APPROVED`가 되고 학생 ID도 바로 발급됩니다.

학생은 같은 이메일과 메일함으로 받은 증명 링크로 가입해서 관리자가 만든 계정을 연결합니다. 연결하면:

- 계정이 `PENDING`으로 바뀌고 학생 ID, 레벨, 반 배정은 그대로 남습니다.
- 관리자가 입력한 보호자는 가입 때 입력한 보호자로 바뀝니다. 주 보호자가 그대로면 확인 기록도
  유지됩니다.
- `signupChecksRequired`가 true가 됩니다(사용자 결정, 2026-12-09). 그래서 승인에는 새 가입과 같은 확인이
  필요합니다.

이 변경 전에 연결된 계정은 `signupChecksRequired=false`로 남고, 소급 적용하지 않습니다.

## 학생 ID

- 형식: 오클랜드 날짜 `yyMMdd`와 세 자리 번호 `001`-`999`
- 관리자가 직접 가입을 승인하거나 학생을 만들 때 발급합니다. 기존 번호는 유지합니다.
- `student_number_issuer` 한 행을 학생 트랜잭션이 커밋될 때까지 잠가서, 승인과 관리자 생성이 같은
  번호를 내지 않습니다.
- 그날 비어 있는 가장 작은 번호를 씁니다. 같은 날 비워진 번호(삭제된 학생, 관리자의 ID 수정)는 다시
  발급될 수 있습니다. 고정된 리포트 스냅샷에는 예전 번호가 남아 있을 수 있습니다. 중복 방지는 현재 학생
  행끼리만 보장하며, 시간이 지나면 번호가 재사용될 수 있습니다.
- 하루 999개가 모두 쓰이면 발급은 503을 돌려줍니다.
- 예약 API, 매시간 정리 작업, 예약 테이블은 없앴습니다.

## API

| 엔드포인트 | 접근과 동작 |
| --- | --- |
| `GET /api/auth/signup/profile` | 학생 본인(PENDING 포함), no-store |
| `PUT /api/auth/signup/profile` | 학생 본인. `version`, `profile`, 선택 항목 `contactPolicyAccepted`와 `contactPolicyVersion`. 버전이 낡으면 409 |
| `POST /api/auth/signup/verification` | 학생 본인. `STUDENT_EMAIL` 또는 `GUARDIAN_VERIFICATION`. 202 |
| `POST /api/auth/account-links/inspect` | 공개, CSRF 보호. 링크 확인 |
| `POST /api/auth/account-links/confirm-contact` | 공개, CSRF 보호. `token`, `signupPermission`, `noticeVersion`. 204 |
| `GET /api/students/{id}/signup-profile` | 관리자만, no-store |
| `POST /api/students/{id}/guardian-confirmation` | 관리자만. `revision`, `method`, `relationshipConfirmed: true` |
| `POST /api/admin/students/{id}/approve` | 관리자만. 위의 승인 조건 적용 |
| `POST /api/staff/students` | 관리자만. multipart `registration` JSON에 `guardians` 추가 |

`StudentResponse`는 더 이상 `parentContacts`를 보내지 않습니다. 예약 엔드포인트에는 처리기가 없습니다.

## 데이터베이스와 배포

새 마이그레이션은 `V13__student_signup_guardians.sql` 하나입니다. 하는 일:

- `students.student_number`를 NULL 허용으로 바꿉니다.
- 프로필 열, `signup_checks_required`, `email_verified_at`, `profile_revision`을 추가합니다.
- `student_guardians`(1-3번)를 만들고, 학생마다 `student_parent_contacts`의 앞 세 행을 `contact_order`
  순서로 복사합니다.
  - 이메일은 소문자로 바꿉니다.
  - 이름, 관계, 리비전은 비워 둡니다.
  - 예전 테이블은 그대로 두며, 네 번째 이후 연락처도 남습니다.
- `account_links`에 대상 연결과 `STUDENT_EMAIL`, `GUARDIAN_VERIFICATION` 용도를 추가합니다.
- `student_number_issuer` 행을 넣고 `student_number_reservations`를 지웁니다.

Flyway가 V13이 조회하는 집계를 보여 주지 않을 수 있습니다. 마이그레이션 뒤 직접 실행해 숫자를
기록하세요.

```sql
SELECT count(*) AS students_with_more_than_three_legacy_contacts
FROM (
    SELECT student_id
    FROM student_parent_contacts
    GROUP BY student_id
    HAVING count(*) > 3
) excess;
```

예전 로컬 V7이 있는 데이터베이스에서는 `scripts/prepare-local-legacy-webcam-migrations.py`가 정식 V12를
로컬 V13으로, 정식 V13을 로컬 V14로 옮깁니다. PR #38 작성자의 데이터베이스는 rank 13이 정식 V12와
같습니다(체크섬 `-521208729`, 2026-12-08 확인). 그 데이터베이스는 절대 초기화하지 않습니다.

복사된 보호자는 학생이 프로필에서 이름과 관계를 채워야 합니다. 그 저장으로 복사된 주 보호자에
리비전도 생깁니다("보호자 수정" 참고). 일괄 백필은 없습니다.

## 알려진 한계

- 일부 승인 학생은 18세 미만 생년월일을 저장할 수 없습니다.
  - 계정에 얼굴 동의가 있고 저장된 생년월일이 없을 때 생깁니다.
  - 오류는 수동 출석으로 바꾸라고 안내하지만, 승인된 계정에는 그 전환 기능이 없습니다. 전환은 대기 중인
    가입 신청에만 있습니다.
  - 학생은 생년월일을 비워 둔 채 다른 정보는 저장할 수 있습니다.
- 학생별 한도와 받는 주소별 한도는 위에서 설명한 대로 함께 작동합니다.
- 위에서 설명한 대로 같은 날 학생 ID가 재사용될 수 있습니다.
- 세 번째 이후 보호자는 `student_parent_contacts`에만 남습니다.
- 보호자 확인은 미성년자에게만 의미가 있습니다. 성인의 보호자 정보는 기록만 되고 인증되지 않습니다.

## 검증

통합 브랜치의 자동 검사:

| 검사 | 결과 |
| --- | --- |
| `93ecc2c`에서 `cd backend && mvn -q test` | 통과: 818개 실행, 실패 0, 건너뜀 7(6개는 `schemaCheck.url`, 1개는 `CV_TEST_SERVICE_URL` 필요) |
| `cd frontend && npm test` | 통과: 541개, 모듈 경계 검사 포함 |
| `cd frontend && npm run build` | 통과 |
| 스크립트 테스트 | 13개 통과, 알려진 Windows 오류 7개(`os.O_DIRECTORY`, 심볼릭 링크 권한) |
| `scripts/test-local-legacy-webcam-migrations.py` | 통과: 4개 |
| AI 서비스 테스트 | 실행 안 함: Phase 4B는 AI 서비스를 바꾸지 않음 |
| PostgreSQL 스키마 검사 | 여기서는 실행 안 함: Docker 필요(Ubuntu CI) |

실제 메일, 데스크톱, 390px 실행 확인은 실행한 뒤 아래에 기록합니다.

## 통합 확인

아직 실행 전입니다. Flyway가 V1-V13을 적용하는 새 로컬 데이터베이스에서 실행합니다.

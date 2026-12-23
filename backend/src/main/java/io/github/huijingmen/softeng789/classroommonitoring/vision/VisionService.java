package io.github.huijingmen.softeng789.classroommonitoring.vision;

import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;
import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import io.github.huijingmen.softeng789.classroommonitoring.service.StaffAccessService;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionClock;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.function.Supplier;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class VisionService {
    public static final String NOTICE = "adult-pilot-cares-v1";
    /** Also discloses the encrypted local backup template kept when `cv.fallback-provider=local`. */
    public static final String BACKUP_NOTICE = "adult-pilot-cares-backup-v1";
    // Policy-only marker, never stored or sent to the gateway. A non-CARES model requires
    // the guardian's backup notice before enrollment can produce local backup templates.
    private static final String LOCAL_BACKUP_ENROLLMENT_MODEL = "local-enrollment";
    private final FaceProfileRepository profiles;
    private final PhotoReviewRepository reviews;
    private final CourseEnrollmentRepository enrollments;
    private final ClassroomSessionRepository sessions;
    private final AttendanceRecordRepository attendance;
    private final StaffAccessService access;
    private final VisionGateway gateway;
    private final VisionProviderPolicy provider;
    private final VisionCrypto crypto;
    private final ObjectMapper json;
    private final EntityManager em;
    private final TransactionTemplate tx;
    private final AttendanceReviewHistory history;
    private final VisionInferenceGate inferenceGate;
    private final VisionPayloadValidator validator;
    private final VisionPayloadRetention payloadRetention;
    private final GuardianFacePolicy facePolicy;
    private final GuardianFaceConsentRepository guardianConsents;
    private final RegistrationFaceRepository registrations;

    public VisionService(FaceProfileRepository profiles, PhotoReviewRepository reviews,
            CourseEnrollmentRepository enrollments, ClassroomSessionRepository sessions,
            AttendanceRecordRepository attendance, StaffAccessService access, VisionGateway gateway,
            VisionCrypto crypto, ObjectMapper json, EntityManager em, PlatformTransactionManager manager, AttendanceReviewHistory history,
            VisionProviderPolicy provider, VisionInferenceGate inferenceGate, VisionPayloadValidator validator,
            VisionPayloadRetention payloadRetention, GuardianFacePolicy facePolicy,
            GuardianFaceConsentRepository guardianConsents, RegistrationFaceRepository registrations) {
        this.provider = provider; this.facePolicy=facePolicy; this.guardianConsents=guardianConsents; this.registrations=registrations;
        this.history = history;
        this.profiles = profiles; this.reviews = reviews; this.enrollments = enrollments;
        this.sessions = sessions; this.attendance = attendance; this.access = access;
        this.gateway = gateway; this.crypto = crypto; this.json = json; this.em = em;
        tx = new TransactionTemplate(manager);
        this.inferenceGate = inferenceGate; this.validator = validator; this.payloadRetention = payloadRetention;
    }

    public record Profile(boolean enabled, boolean consentActive, boolean enrolled, Instant expiresAt, String noticeVersion,
            String provider, boolean localBackup, boolean minor, boolean ownConsentActive,
            boolean guardianConsentActive, boolean guardianLinkReady) {}
    public record Consent(boolean granted, boolean adultConfirmed, String noticeVersion) {}
    public record Decision(String faceId, UUID studentId, String status) {}
    public record ReviewRequest(boolean teacherConfirmed, List<Decision> decisions) {}
    public record ReviewResult(UUID id, String state, Instant expiresAt, JsonNode result) {}
    public record Snapshot(ArrayNode subjects, ArrayNode roster) {}
    public String providerName() { return provider.provider(); }
    /** The notice a student accepts now. */
    public String notice() { return provider.hasLocalBackup() ? BACKUP_NOTICE : NOTICE; }

    /** Read-only facade for kiosk eligibility and revision checks; no biometric material is returned. */
    public boolean kioskProfileMatches(UUID studentId, String revision) {
        return tx.execute(s -> em.createQuery(
                "select p.revision, p.modelVersion, p.noticeVersion, st.dateOfBirth "
                        + "from FaceProfile p, Student st where st.id = p.studentId and p.studentId = :id and "
                        + FaceProfile.READY_PREDICATE, Object[].class)
                .setParameter("id", studentId).setParameter("now", Instant.now())
                .getResultList().stream().anyMatch(row -> row[0].toString().equals(revision)
                        && eligibleFaceMetadata(studentId, (LocalDate) row[3], (String) row[2], (String) row[1])));
    }
    /** The shared face-ready query returns identifiers only, never template material. */
    public Set<UUID> faceReadyStudentIds(Collection<UUID> studentIds) {
        if (studentIds.isEmpty()) return Set.of();
        return tx.execute(s -> {
            Set<UUID> result = new HashSet<>();
            em.createQuery("select p.studentId, p.modelVersion, p.noticeVersion, st.dateOfBirth "
                            + "from FaceProfile p, Student st where st.id = p.studentId and p.studentId in :ids and "
                            + FaceProfile.READY_PREDICATE, Object[].class)
                    .setParameter("ids", studentIds).setParameter("now", Instant.now()).getResultList()
                    .stream().filter(row -> eligibleFaceMetadata((UUID) row[0], (LocalDate) row[3],
                            (String) row[2], (String) row[1]))
                    .forEach(row -> result.add((UUID) row[0]));
            return result;
        });
    }
    public Profile profile(UUID studentId) {
        return tx.execute(s -> {
            // Read metadata only: displaying permission never loads encrypted biometric material.
            var rows = em.createQuery("select case when " + FaceProfile.ACTIVE_PREDICATE
                            + " then true else false end, case when p.encryptedTemplates is not null "
                            + "then true else false end, p.expiresAt, p.modelVersion, p.noticeVersion "
                            + "from FaceProfile p where p.studentId = :id", Object[].class)
                    .setParameter("id", studentId).setParameter("now", Instant.now()).getResultList();
            var row = rows.isEmpty() ? null : rows.getFirst();
            String model = row == null ? null : (String) row[3];
            String recordedNotice = row == null ? null : (String) row[4];
            boolean minor = facePolicy.minor(studentId);
            boolean pilotAllows = !adultOnlyPilot() || eligibleAdult(em.find(Student.class, studentId));
            boolean own = row != null && (Boolean) row[0] && facePolicy.ownCovers(studentId, recordedNotice, model);
            boolean guardian = minor && facePolicy.guardianActive(studentId, model);
            boolean active = pilotAllows && own && (!minor || facePolicy.minorsEnabled() && guardian);
            return new Profile(gateway.enabled() && pilotAllows && (!minor || facePolicy.minorsEnabled()), active,
                    active && (Boolean) row[1], row == null ? null : (Instant) row[2], facePolicy.ownNotice(studentId),
                    provider.provider(), provider.hasLocalBackup(), minor, own, guardian, facePolicy.linkReady(studentId));
        });
    }
    private Profile profileView(FaceProfile p) { return profile(p.studentId); }
    public Profile consent(UUID studentId, Consent request) {
        if (request == null) throw new ResponseStatusException(BAD_REQUEST, "Consent choice is required.");
        return tx.execute(s -> {
            Student student = student(studentId);
            if (!request.granted()) { withdrawFace(studentId, "STUDENT", studentId); return profile(studentId); }
            FaceProfile p = profiles.findById(studentId).orElseGet(FaceProfile::new);
            if (request.granted()) {
                gateway.requireEnabled();
                requireEligible(student);
                boolean minor=facePolicy.minor(studentId);
                if (minor && !facePolicy.minorsEnabled()) throw new ResponseStatusException(BAD_REQUEST,
                        "Face processing for students under 18 is not enabled. Manual attendance is available.");
                String notice = facePolicy.ownNotice(studentId);
                if (request.adultConfirmed()==minor || !notice.equals(request.noticeVersion()))
                    throw new ResponseStatusException(BAD_REQUEST, minor
                            ? "Read the current minor face notice without confirming adult status."
                            : "Read the current notice and confirm you are an adult volunteer.");
                if (p.active() && notice.equals(p.noticeVersion)) return profileView(p);
                p.studentId = studentId; p.consentAt = Instant.now(); p.revokedAt = null;
                p.expiresAt = Instant.now().plus(30, ChronoUnit.DAYS); p.noticeVersion = notice;
            }
            p.revision = UUID.randomUUID(); p.eraseTemplate(); profiles.save(p);
            // Any pending candidate list involving this student is now stale and must be erased.
            payloadRetention.invalidate(studentId);
            return profileView(p);
        });
    }
    public Profile enroll(UUID teacher, UUID studentId, boolean confirmed, List<byte[]> images) {
        gateway.requireEnabled();
        if (!confirmed || images.size() != 7) throw new ResponseStatusException(BAD_REQUEST,
                "The teacher must check the student's identity and all seven live captures in person.");
        checkImages(images);
        UUID revision = tx.execute(s -> {
            access.requireStudentAccess(teacher, studentId);
            requireEligible(student(studentId));
            FaceProfile profile = activeProfile(studentId);
            requireEnrollmentNotice(studentId,profile.noticeVersion);
            if (facePolicy.minor(studentId) && !facePolicy.guardianActive(studentId,
                    provider.hasLocalBackup() ? LOCAL_BACKUP_ENROLLMENT_MODEL : null)) throw stale();
            return profile.revision;
        });
        JsonNode result = infer(() -> gateway.enroll(images));
        validateEnrollment(result);
        return tx.execute(s -> {
            access.requireStudentAccess(teacher, studentId);
            requireEligible(student(studentId));
            FaceProfile p = activeProfile(studentId);
            if (!revision.equals(p.revision) || !facePolicy.eligible(studentId,p.noticeVersion,
                    result.path("modelVersion").asText())) throw stale();
            p.encryptedTemplates = crypto.encrypt("template:" + studentId, result.path("templates").toString());
            p.modelVersion = result.path("modelVersion").asText(); p.enrolledBy = teacher;
            p.enrolledAt = Instant.now(); p.revision = UUID.randomUUID();
            payloadRetention.invalidate(studentId);
            profiles.save(p);
            return profileView(p);
        });
    }

    public List<Map<String, Object>> roster(UUID teacher, UUID sessionId) {
        return tx.execute(s -> {
            access.requireSessionAccess(teacher, sessionId);
            var roster = rosterStudents(sessionId);
            var ids = roster.stream().map(Student::getId).toList();
            // Select scalar consent metadata, including DOB, without loading template payloads.
            Instant now = Instant.now();
            Set<UUID> active = new HashSet<>();
            if (!ids.isEmpty()) em.createQuery("select p.studentId, p.noticeVersion, p.modelVersion, st.dateOfBirth from FaceProfile p, Student st where st.id=p.studentId and p.studentId in :ids and "
                    + FaceProfile.ACTIVE_PREDICATE, Object[].class).setParameter("ids", ids).setParameter("now", now)
                    .getResultList().stream().filter(row -> eligibleFaceMetadata((UUID) row[0], (LocalDate) row[3],
                            (String) row[1], (String) row[2]))
                    .forEach(row -> active.add((UUID) row[0]));
            Set<UUID> ready = faceReadyStudentIds(ids);
            return roster.stream().map(st -> Map.<String, Object>of(
                    "studentId", st.getId(), "name", st.getFullName(), "studentNumber", st.getStudentNumber(),
                    "consentActive", active.contains(st.getId()), "enrolled", ready.contains(st.getId()))).toList();
        });
    }

    public ReviewResult recognize(UUID teacher, UUID sessionId, UUID requestKey, byte[] image, boolean confirmed) {
        gateway.requireEnabled(); checkImages(List.of(image));
        if (!confirmed) throw new ResponseStatusException(BAD_REQUEST, "Confirm that everyone in this photo consented to capture and biometric processing.");
        String digest = digest(image);
        ReviewResult previous = tx.execute(s -> {
            access.requireSessionAccess(teacher, sessionId);
            return reviews.findByRequestedByAndRequestKey(teacher, requestKey).map(r -> {
                if (!r.sessionId.equals(sessionId) || !r.requestDigest.equals(digest))
                    throw new ResponseStatusException(CONFLICT, "Request key was already used for a different photo or session.");
                return toReviewResult(r);
            }).orElse(null);
        });
        if (previous != null) return previous;
        Snapshot snapshot = tx.execute(s -> snapshot(teacher, sessionId));
        JsonNode result = infer(() -> gateway.recognize(image, snapshot.subjects().toString()));
        validateRecognition(result, snapshot);
        return tx.execute(s -> {
            access.requireSessionAccess(teacher, sessionId);
            validateRoster(sessionId, snapshot.roster());
            PhotoReview review = new PhotoReview();
            review.id = UUID.randomUUID(); review.sessionId = sessionId; review.requestedBy = teacher;
            review.requestKey = requestKey; review.requestDigest = digest; review.state = "PENDING";
            review.createdAt = Instant.now(); review.expiresAt = Instant.now().plus(30, ChronoUnit.MINUTES);
            snapshot.roster().forEach(n -> review.subjectIds.add(UUID.fromString(n.path("studentId").asText())));
            ObjectNode payload = json.createObjectNode(); payload.set("recognition", result); payload.set("roster", snapshot.roster());
            review.encryptedResult = crypto.encrypt("review:" + review.id, payload.toString());
            reviews.saveAndFlush(review);
            return toReviewResult(review);
        });
    }
    public ReviewResult getReview(UUID teacher, UUID id) {
        return tx.execute(s -> {
            PhotoReview r = findReview(id, false); access.requireSessionAccess(teacher, r.sessionId);
            return toReviewResult(r);
        });
    }
    public ReviewResult review(UUID teacher, UUID id, ReviewRequest request) {
        validateDecisions(request);
        return tx.execute(s -> {
            PhotoReview r = findReview(id, false); access.requireSessionAccess(teacher, r.sessionId);
            // Lock the session row alone: FOR UPDATE over nullable graph joins fails in PostgreSQL.
            ClassroomSession session = em.find(ClassroomSession.class, r.sessionId);
            em.refresh(session, LockModeType.PESSIMISTIC_WRITE);
            access.requireSessionAccess(teacher, r.sessionId);
            em.refresh(r);
            checkExpiry(r);
            String decision = encode(request.decisions().stream().sorted(Comparator.comparing(Decision::faceId, Comparator.nullsFirst(String::compareTo))).toList());
            if ("REVIEWED".equals(r.state)) {
                if (decision.equals(crypto.decrypt("decision:" + id, r.encryptedDecision))) return toReviewResult(r);
                throw new ResponseStatusException(CONFLICT, "This photo has already been reviewed with different decisions.");
            }
            JsonNode payload = decode(crypto.decrypt("review:" + id, r.encryptedResult));
            validateRoster(r.sessionId, payload.path("roster"));
            em.refresh(r, LockModeType.PESSIMISTIC_WRITE);
            checkExpiry(r);
            Set<String> faces = new HashSet<>(); payload.path("recognition").path("faces").forEach(f -> faces.add(f.path("faceId").asText()));
            Set<String> seen = new HashSet<>(); Set<UUID> chosen = new HashSet<>();
            Map<UUID, JsonNode> roster = new HashMap<>(); payload.path("roster").forEach(p -> roster.put(UUID.fromString(p.path("studentId").asText()), p));
            for (Decision d : request.decisions()) {
                if (!faces.contains(d.faceId()) || !seen.add(d.faceId())) throw new ResponseStatusException(BAD_REQUEST, "Review every face exactly once.");
                if (d.studentId() == null) {
                    if (!"EXCLUDE".equals(d.status())) throw new ResponseStatusException(BAD_REQUEST, "Unmatched faces must be excluded.");
                    continue;
                }
                if (!roster.containsKey(d.studentId()) || !chosen.add(d.studentId()) || !Set.of("PRESENT", "LATE").contains(d.status()))
                    throw new ResponseStatusException(BAD_REQUEST, "Select each eligible student at most once and choose Present or Late.");
                AttendanceRecord record = attendance.findBySession_IdAndStudent_Id(r.sessionId, d.studentId()).orElse(null);
                String expected = roster.get(d.studentId()).path("attendanceVersion").asText();
                if (!attendanceVersion(record).equals(expected) || record != null && record.getStatus() != AttendanceRecord.AttendanceStatus.UNKNOWN)
                    throw new ResponseStatusException(CONFLICT, "Attendance already exists or changed. Use the manual attendance table to review existing marks.");
                if (record == null) record = new AttendanceRecord();
                record.setSession(session); record.setStudent(em.getReference(Student.class, d.studentId()));
                record.setStatus(AttendanceRecord.AttendanceStatus.valueOf(d.status())); record.setSource(AttendanceRecord.AttendanceSource.AI);
                record.setCheckInTime(Instant.now()); record.setCheckOutTime(null); record.setAbsenceNote(null); record.setAbsenceReason(null);
                attendance.saveAndFlush(record);
                history.record(r.sessionId, d.studentId(), teacher, "CLASSROOM_PHOTO_APPROVED", "UNKNOWN", d.status());
            }
            if (!seen.equals(faces)) throw new ResponseStatusException(BAD_REQUEST, "Review every detected face, including exclusions.");
            r.state = "REVIEWED"; r.reviewedBy = teacher; r.reviewedAt = Instant.now();
            r.encryptedDecision = crypto.encrypt("decision:" + id, decision); reviews.save(r);
            return toReviewResult(r);
        });
    }

    public Snapshot snapshot(UUID teacher, UUID sessionId) {
        access.requireSessionAccess(teacher, sessionId);
        ArrayNode subjects = json.createArrayNode(); ArrayNode roster = json.createArrayNode();
        List<Student> students = rosterStudents(sessionId);
        if (students.size() > 30) throw new ResponseStatusException(BAD_REQUEST, "The CPU pilot supports classes of up to 30 students.");
        // Inference needs templates; select eligible profiles in the same query so
        // readiness cannot be checked against a different snapshot from the payload.
        var readyProfiles = new HashMap<UUID, FaceProfile>();
        if (!students.isEmpty()) em.createQuery("select p from FaceProfile p where p.studentId in :ids and "
                + FaceProfile.READY_PREDICATE, FaceProfile.class)
                .setParameter("ids", students.stream().map(Student::getId).toList()).setParameter("now", Instant.now())
                .getResultList().forEach(p -> readyProfiles.put(p.studentId, p));
        for (Student student : students) {
            FaceProfile p = readyProfiles.get(student.getId());
            if ((adultOnlyPilot() && !eligibleAdult(student)) || !isUsableProfile(p)) continue;
            subjects.addObject().put("studentId", student.getId().toString()).put("modelVersion", p.modelVersion)
                    .set("templates", decode(crypto.decrypt("template:" + student.getId(), p.encryptedTemplates)));
            roster.addObject().put("studentId", student.getId().toString()).put("name", student.getFullName())
                    .put("studentNumber", student.getStudentNumber()).put("revision", p.revision.toString())
                    .put("attendanceVersion", attendanceVersion(attendance.findBySession_IdAndStudent_Id(sessionId, student.getId()).orElse(null)));
        }
        if (subjects.isEmpty()) throw new ResponseStatusException(BAD_REQUEST, "No consenting students have completed face enrollment for this class.");
        return new Snapshot(subjects, roster);
    }
    void validateRoster(UUID sessionId, JsonNode roster) {
        Set<UUID> active = new HashSet<>(); rosterStudents(sessionId).forEach(s -> active.add(s.getId()));
        UUID offeringId = sessions.findById(sessionId).orElseThrow().getCourseOffering().getId();
        List<JsonNode> ordered = new ArrayList<>(); roster.forEach(ordered::add);
        ordered.sort(Comparator.comparing(n -> n.path("studentId").asText()));
        for (JsonNode n : ordered) {
            UUID id = UUID.fromString(n.path("studentId").asText());
            requireEligible(student(id)); // Serializes consent changes and review commits on the student row.
            CourseEnrollment membership = enrollments.findByStudent_IdAndCourseOffering_Id(id, offeringId).orElseThrow(this::stale);
            em.refresh(membership, LockModeType.PESSIMISTIC_READ);
            if (membership.getStatus() != CourseEnrollment.EnrollmentStatus.ACTIVE) throw stale();
            FaceProfile p = activeProfile(id);
            if (!active.contains(id) || p.encryptedTemplates == null || !p.revision.toString().equals(n.path("revision").asText())) throw stale();
        }
    }
    private List<Student> rosterStudents(UUID sessionId) {
        ClassroomSession session = sessions.findById(sessionId).orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Session not found."));
        if (session.getCourseOffering() == null) throw new ResponseStatusException(BAD_REQUEST, "This session needs an assigned class.");
        if (session.getStatus() == ClassroomSession.SessionStatus.CANCELLED) throw new ResponseStatusException(BAD_REQUEST, "This session is cancelled.");
        // Fetch students in one query instead of initializing each enrollment's lazy student.
        return em.createQuery("select st from CourseEnrollment e join e.student st where e.courseOffering.id = :offering "
                + "and e.status = :status and st.status = 'ACTIVE' and st.approvalStatus = 'APPROVED' "
                + "order by st.lastName, st.firstName", Student.class)
                .setParameter("offering", session.getCourseOffering().getId())
                .setParameter("status", CourseEnrollment.EnrollmentStatus.ACTIVE).getResultList();
    }
    private Student student(UUID id) {
        Student s = em.find(Student.class, id, LockModeType.PESSIMISTIC_WRITE);
        if (s == null) throw new ResponseStatusException(NOT_FOUND, "Student not found.");
        em.refresh(s);
        return s;
    }
    private void requireEligible(Student s) {
        if (!"ACTIVE".equals(s.getStatus()) || !"APPROVED".equals(s.getApprovalStatus())) throw new ResponseStatusException(CONFLICT, "Only approved, active students can enroll.");
        if (adultOnlyPilot() && !eligibleAdult(s)) throw new ResponseStatusException(FORBIDDEN,
                "This face pilot is for adults only. Verify the date of birth before enrolling, or use manual attendance.");
    }
    private boolean adultOnlyPilot() { return VisionProviderPolicy.OPENVINO.equals(provider.provider()); }
    private static LocalDate adultCutoff() {
        LocalDate today = LocalDate.now(SessionClock.AUCKLAND);
        LocalDate cutoff = today.minusYears(18);
        // Match signup's birth.plusYears(18) convention for leap-day birthdays.
        return today.getMonthValue() == 2 && today.getDayOfMonth() == 28 && !today.isLeapYear() && cutoff.isLeapYear()
                ? cutoff.plusDays(1) : cutoff;
    }
    private static boolean eligibleAdult(Student student) {
        return student != null && eligibleAdultBirth(student.getDateOfBirth());
    }
    private static boolean eligibleAdultBirth(LocalDate birth) {
        return birth != null && !birth.isAfter(adultCutoff());
    }
    private boolean eligibleFaceMetadata(UUID id, LocalDate birth, String notice, String model) {
        return (!adultOnlyPilot() || eligibleAdultBirth(birth)) && facePolicy.eligible(id, birth, notice, model);
    }
    private FaceProfile activeProfile(UUID id) {
        FaceProfile p = profiles.findById(id).orElseThrow(this::stale);
        if (!p.active() || !facePolicy.eligible(id,p.noticeVersion,p.modelVersion)) throw stale();
        return p;
    }
    private ResponseStatusException stale() { return new ResponseStatusException(CONFLICT, "Consent, enrollment or the class roster changed. Capture a new photo after checking consent."); }
    String attendanceVersion(AttendanceRecord r) { return r == null ? "NONE" : r.getId() + ":" + r.getVersion(); }
    private PhotoReview findReview(UUID id, boolean lock) {
        PhotoReview r = lock ? em.find(PhotoReview.class, id, LockModeType.PESSIMISTIC_WRITE) : em.find(PhotoReview.class, id);
        if (r == null) throw new ResponseStatusException(NOT_FOUND, "Photo review not found.");
        return r;
    }
    private void checkExpiry(PhotoReview r) {
        if (!r.expiresAt.isAfter(Instant.now()) || r.encryptedResult == null)
            throw new ResponseStatusException(GONE, "This review expired. Take a new photo or use manual attendance.");
    }
    private ReviewResult toReviewResult(PhotoReview review) {
        checkExpiry(review);
        ObjectNode payload = (ObjectNode) decode(crypto.decrypt("review:" + review.id, review.encryptedResult));
        payload.path("roster").forEach(entry -> ((ObjectNode) entry).remove(List.of("revision", "attendanceVersion")));
        return new ReviewResult(review.id, review.state, review.expiresAt, payload);
    }
    public void purge() { payloadRetention.purge(); }
    private void validateDecisions(ReviewRequest request) {
        if (request == null || !request.teacherConfirmed() || request.decisions() == null || request.decisions().size() > 30)
            throw new ResponseStatusException(BAD_REQUEST, "Teacher confirmation and up to 30 face decisions are required.");
        for (Decision decision : request.decisions()) {
            if (decision == null || decision.faceId() == null || decision.faceId().isBlank() || decision.faceId().length() > 16
                    || decision.status() == null || !Set.of("PRESENT", "LATE", "EXCLUDE").contains(decision.status()))
                throw new ResponseStatusException(BAD_REQUEST, "Each face needs a valid identity or exclusion decision.");
        }
    }
    public JsonNode infer(Supplier<JsonNode> action) {
        return inferenceGate.execute(action);
    }
    public void checkImages(List<byte[]> images) {
        validator.checkImages(images);
    }
    void validateEnrollment(JsonNode result) {
        validator.checkEnrollmentResult(result);
    }
    boolean isUsableProfile(FaceProfile profile) {
        return profile != null && profile.active() && profile.encryptedTemplates != null
                && facePolicy.eligible(profile.studentId,profile.noticeVersion,profile.modelVersion);
    }
    void requireEnrollmentNotice(UUID id,String notice) {
        if (!facePolicy.enrollmentNotice(id,notice)) throw new ResponseStatusException(CONFLICT,
                "The face recognition notice has changed. The student must accept the current notice before enrollment.");
    }
    /** Shared withdrawal; caller may be a pending signup. No attendance or class records change. */
    public void withdrawFace(UUID id,String method,UUID actor) {
        tx.executeWithoutResult(status -> {
            Student student=student(id);
            boolean changed=student.isConsentGiven();
            var signup=em.find(SignupConsent.class,id);
            if (signup!=null) changed |= signup.withdraw();
            FaceProfile p=profiles.findById(id).orElse(null);
            if(p!=null && (p.revokedAt==null || p.encryptedTemplates!=null)) {
                changed=true; p.revokedAt=Instant.now(); p.eraseTemplate(); p.revision=UUID.randomUUID(); profiles.save(p);
            }
            var grants=guardianConsents.findByStudentIdAndWithdrawnAtIsNull(id);
            for(var grant:grants) { grant.withdraw(method,actor); changed=true; }
            var registration=registrations.findById(id).orElse(null);
            if(registration!=null && "PENDING".equals(student.getApprovalStatus())) {
                changed |= registration.encryptedPayload!=null || !"MANUAL".equals(registration.attendanceMode);
                registration.attendanceMode="MANUAL"; registration.encryptedPayload=null;
                registration.noticeVersion=null; registration.state="PENDING"; registrations.save(registration);
            }
            facePolicy.invalidateGrantLinks(id);
            changed |= payloadRetention.invalidate(id);
            student.setConsentGiven(false);
            if(changed) {
                var guardian=facePolicy.mainGuardian(id);
                guardianConsents.save(GuardianFaceConsent.withdrawal(id,guardian==null?null:guardian.getRevision(),
                        GuardianFacePolicy.WITHDRAWAL_NOTICE,method,actor));
            }
        });
    }
    public void validateRecognition(JsonNode result, Snapshot snapshot) {
        validator.checkRecognitionResult(result, snapshot.subjects());
    }
    private String digest(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch (Exception e) { throw new IllegalStateException(e); }
    }
    private String encode(Object value) { try { return json.writeValueAsString(value); } catch (Exception e) { throw new IllegalStateException(e); } }
    private JsonNode decode(String value) { try { return json.readTree(value); } catch (Exception e) { throw new IllegalStateException("Invalid encrypted vision payload."); } }
}

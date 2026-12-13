package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import io.github.huijingmen.softeng789.classroommonitoring.dto.*;
import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.repository.*;
import io.github.huijingmen.softeng789.classroommonitoring.vision.RegistrationFaceService;
import io.github.huijingmen.softeng789.classroommonitoring.service.RegistrationContactPolicy;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionClock;
import org.springframework.beans.factory.annotation.Autowired;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class StudentSignupProfiles {
    public static final String GUARDIAN_NOTICE = "guardian-signup-v1";
    private final StudentRepository students;
    private final StudentGuardianRepository guardians;
    private final EntityManager em;
    private final RegistrationFaceService registrationFaces;
    private final Clock clock;
    private final SignupConsentPolicy signup;
    private static final Set<String> METHODS=Set.of("EMAIL_ATTESTATION","PHONE","IN_PERSON","ENROLMENT_RECORD");
    @Autowired
    public StudentSignupProfiles(StudentRepository students, StudentGuardianRepository guardians, EntityManager em, RegistrationFaceService registrationFaces, SignupConsentPolicy signup) {
        this(students, guardians, em, registrationFaces, Clock.systemUTC(),signup);
    }
    StudentSignupProfiles(StudentRepository students, StudentGuardianRepository guardians, EntityManager em,
            RegistrationFaceService registrationFaces, Clock clock) {
        this(students,guardians,em,registrationFaces,clock,null);
    }
    private StudentSignupProfiles(StudentRepository students, StudentGuardianRepository guardians, EntityManager em,
            RegistrationFaceService registrationFaces, Clock clock,SignupConsentPolicy signup) {
        this.signup=signup;
        this.students=students; this.guardians=guardians; this.em=em; this.registrationFaces=registrationFaces;
        this.clock=clock;
    }
    public boolean minor(LocalDate birth) {
        return birth != null && birth.plusYears(18).isAfter(LocalDate.now(clock.withZone(SessionClock.AUCKLAND)));
    }
    public void validateRegistration(StudentProfileInput input, String attendanceMode, boolean faceConsent) {
        if (input == null || input.dateOfBirth() == null
                || !input.dateOfBirth().isBefore(LocalDate.now(clock.withZone(SessionClock.AUCKLAND))))
            throw new ResponseStatusException(BAD_REQUEST, "Enter a date of birth in the past.");
        if (minor(input.dateOfBirth()) && !"FACE_LATER".equals(attendanceMode) && (!"MANUAL".equals(attendanceMode) || faceConsent))
            throw new ResponseStatusException(BAD_REQUEST, "Students under 18 cannot submit adult face consent or photos at signup.");
    }
    public void validateContacts(StudentProfileInput input, String loginEmail) {
        if (input == null || input.guardians() == null || input.guardians().isEmpty() || input.guardians().size()>3)
            throw new ResponseStatusException(BAD_REQUEST, "Provide between one and three guardians.");
        for (var g : input.guardians()) {
            if (g == null || clean(g.name()).isEmpty() || clean(g.name()).length()>160
                    || clean(g.relationship()).isEmpty() || clean(g.relationship()).length()>80
                    || clean(g.email()).length()>254 || !clean(g.email()).matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+")
                    || clean(g.phone()).length()>32 || !clean(g.phone()).matches("\\+?[0-9 () .-]+")
                    || clean(g.phone()).replaceAll("[^0-9]", "").length()<7
                    || clean(g.phone()).replaceAll("[^0-9]", "").length()>15)
                throw new ResponseStatusException(BAD_REQUEST, "Each guardian needs a name, relationship, valid email and phone number.");
            if (clean(g.email()).equalsIgnoreCase(clean(loginEmail)) || clean(g.email()).equalsIgnoreCase(clean(input.contactEmail())))
                throw new ResponseStatusException(BAD_REQUEST, "Guardian email must differ from the student's login and contact emails.");
        }
    }

    public void register(Student student, StudentProfileInput input, boolean emailVerified, boolean selfSignup) {
        student.setSignupChecksRequired(selfSignup);
        if (emailVerified) student.setEmailVerifiedAt(Instant.now());
        if (input != null) apply(student, input, true);
    }
    @Transactional(readOnly=true)
    public StudentProfileResponse read(UUID id) { return response(find(id)); }

    @Transactional
    public StudentProfileResponse update(UUID id, UpdateSelfProfileRequest request) {
        Student student=lock(id);
        if (!Objects.equals(request.version(), student.getVersion()))
            throw new ResponseStatusException(CONFLICT, "Your profile changed. Reload it before saving.");
        if (student.getDateOfBirth()!=null && !Objects.equals(student.getDateOfBirth(), request.profile().dateOfBirth()))
            throw new ResponseStatusException(BAD_REQUEST, "Contact an administrator to correct your date of birth.");
        boolean firstBirth = student.getDateOfBirth()==null && request.profile().dateOfBirth()!=null;
        if ("PENDING".equals(student.getApprovalStatus()) || firstBirth)
            requireAdultFaceRegistration(student, request.profile().dateOfBirth());
        var current=guardians.findByStudentIdOrderByPosition(id);
        validateContacts(request.profile(), student.getUniversityEmail());
        if (requiresPolicy(current, request.profile().guardians())) {
            RegistrationContactPolicy.require(request.contactPolicyAccepted(), request.contactPolicyVersion());
            RegistrationContactPolicy.record(student);
        }
        apply(student, request.profile(), false);
        student.touchProfile();
        students.saveAndFlush(student);
        return response(student);
    }
    private void apply(Student student, StudentProfileInput input, boolean registration) {
        if (registration || !"APPROVED".equals(student.getApprovalStatus()))
            validateRegistration(input, "MANUAL", false);
        else if (input.dateOfBirth()!=null && !input.dateOfBirth().isBefore(LocalDate.now(clock.withZone(SessionClock.AUCKLAND))))
            throw new ResponseStatusException(BAD_REQUEST, "Enter a date of birth in the past.");
        validateContacts(input, student.getUniversityEmail());
        var current=guardians.findByStudentIdOrderByPosition(student.getId());
        var incoming=input.guardians();
        student.setDateOfBirth(input.dateOfBirth());
        student.setSchoolName(clean(input.schoolName())); student.setAddress(clean(input.address()));
        student.setPhone(clean(input.phone())); student.setContactEmail(clean(input.contactEmail()));
        for (int i=0; i<incoming.size(); i++) {
            int position=i+1;
            var row=current.stream().filter(g -> g.getPosition()==position).findFirst()
                    .orElseGet(() -> new StudentGuardian(student.getId(),position));
            var next=incoming.get(i);
            // Also repair contacts completed before null-revision initialization was supported.
            if (!same(row,next) || (position==1 && row.getRevision()==null)) {
                UUID previousRevision=row.getRevision();
                boolean editingMain=!registration && position==1 && previousRevision!=null;
                boolean keepDeferred=editingMain && "PENDING".equals(student.getApprovalStatus())
                        && minor(student.getDateOfBirth()) && signup.canKeepDeferredConsent(row);
                row.replace(clean(next.name()),clean(next.relationship()),
                        clean(next.email()).toLowerCase(Locale.ROOT),clean(next.phone()));
                guardians.save(row);
                if (editingMain && !previousRevision.equals(row.getRevision()) && !keepDeferred
                        && (minor(student.getDateOfBirth()) || signup.ownFace(student.getId()))) {
                    em.flush();
                    registrationFaces.guardianChanged(student.getId());
                }
            }
        }
        current.stream().filter(g -> g.getPosition()>incoming.size()).forEach(guardians::delete);
    }
    private boolean requiresPolicy(List<StudentGuardian> current, List<StudentProfileInput.GuardianInput> incoming) {
        var main=current.stream().filter(g -> g.getPosition()==1).findFirst().orElse(null);
        if (main==null || !clean(main.getEmail()).equalsIgnoreCase(clean(incoming.getFirst().email()))) return true;
        // Removing/reordering secondary contacts does not change their email or add a contact.
        var remaining=new ArrayList<>(current.stream().filter(g -> g.getPosition()>1)
                .map(g -> clean(g.getEmail()).toLowerCase(Locale.ROOT)).toList());
        for (int i=1; i<incoming.size(); i++)
            if (!remaining.remove(clean(incoming.get(i).email()).toLowerCase(Locale.ROOT))) return true;
        return false;
    }
    /** Staff creation has no DOB and does not opt into self-signup approval checks. */
    public void createStaffGuardians(Student student, List<StudentProfileInput.GuardianInput> contacts) {
        apply(student,new StudentProfileInput(null,null,null,null,null,contacts),false);
        student.setSignupChecksRequired(false);
    }
    private boolean same(StudentGuardian current, StudentProfileInput.GuardianInput incoming) {
        return Objects.equals(current.getName(),clean(incoming.name()))
                && Objects.equals(current.getRelationship(),clean(incoming.relationship()))
                && clean(current.getEmail()).equalsIgnoreCase(clean(incoming.email()))
                && Objects.equals(current.getPhone(),clean(incoming.phone()));
    }
    private void requireAdultFaceRegistration(Student student, LocalDate birth) {
        // The caller holds the same student row lock as registration-face approval/manual switching.
        if (!minor(birth)) return;
        if (Objects.equals(student.getDateOfBirth(),birth) && signup.ownFace(student.getId())) return;
        var registration = registrationFaces.summary(student.getId());
        // Only a completed approval is historical. Pending/expired applications (including
        // inconsistent approved-student/pending-review rows) must still switch to MANUAL.
        boolean completedApproval = "APPROVED".equals(student.getApprovalStatus())
                && "APPROVED".equals(registration.faceReviewState());
        // Inspect metadata only; guardian permission never authorizes the adult-only face pilot.
        if (student.isConsentGiven()
                || ("FACE".equals(registration.attendanceMode()) && !completedApproval)
                || !em.createQuery("select p.studentId from FaceProfile p where p.studentId=:id and "
                        +"(p.encryptedTemplates is not null or (p.consentAt is not null and p.revokedAt is null and p.expiresAt>:now))",UUID.class)
                        .setParameter("id",student.getId()).setParameter("now",Instant.now()).getResultList().isEmpty())
            throw new ResponseStatusException(BAD_REQUEST,
                    "APPROVED".equals(student.getApprovalStatus())
                    ? "In Profile, choose 'Use manual attendance and withdraw face-data consent' before saving this date of birth."
                    : "Switch to manual attendance on the pending registration before saving this date of birth or approving the registration.");
    }
    /** Final consistency check after the photo decision and any required relationship confirmation. */
    public void requireApproval(Student student) {
        requireAdultFaceRegistration(student, student.getDateOfBirth());
        if (student.isSignupChecksRequired() && student.getDateOfBirth()==null)
            throw new ResponseStatusException(BAD_REQUEST,"Date of birth is required before approval.");
        var check=guardianCheck(student);
        if (check.required() && (!"READY".equals(check.currentStep()) || guardians
                .findByStudentIdAndPosition(student.getId(),(short)1).orElseThrow().getRelationshipConfirmedAt()==null))
            throw new ResponseStatusException(BAD_REQUEST,"Guardian email, signup permission and independent relationship confirmation are required before approval.");
    }
    public PendingStudentResponse.GuardianCheck guardianCheck(Student student) {
        if (!student.isSignupChecksRequired() || !minor(student.getDateOfBirth()))
            return new PendingStudentResponse.GuardianCheck(false,"READY");
        var g=guardians.findByStudentIdAndPosition(student.getId(),(short)1).orElse(null);
        String step;
        if (g==null || g.needsCompletion() || g.getRevision()==null
                || g.getEmail().equalsIgnoreCase(student.getUniversityEmail())
                || g.getEmail().equalsIgnoreCase(clean(student.getContactEmail()))) step="DETAILS_REQUIRED";
        else if (g.getEmailVerifiedAt()==null) step="EMAIL_PENDING";
        else if (g.getSignupConsentedAt()==null) step="SIGNUP_PERMISSION_PENDING";
        else step="READY";
        return new PendingStudentResponse.GuardianCheck(true,step);
    }
    public void confirmAtApproval(Student student,UUID admin,String method) {
        if (student.isSignupChecksRequired() && student.getDateOfBirth()==null)
            throw new ResponseStatusException(BAD_REQUEST,"Date of birth is required before approval.");
        var check=guardianCheck(student);
        if (!check.required()) return;
        if (method==null || !METHODS.contains(method))
            throw new ResponseStatusException(BAD_REQUEST,"Choose a guardian confirmation method.");
        if (!"READY".equals(check.currentStep()))
            throw new ResponseStatusException(CONFLICT,"Guardian details, email verification and signup permission are required.");
        var g=guardians.findByStudentIdAndPosition(student.getId(),(short)1).orElseThrow();
        confirmRelationship(g,admin,method);
        em.flush();
    }
    private void confirmRelationship(StudentGuardian guardian, UUID admin,String method) {
        if ("EMAIL_ATTESTATION".equals(method) && !signup.attested(guardian.getStudentId(),guardian.getRevision()))
            throw new ResponseStatusException(CONFLICT,"A current guardian attestation is required for this method.");
        guardian.confirmRelationship(admin,method);
    }
    @Transactional
    public StudentProfileResponse confirmGuardian(UUID id, UUID admin, UUID revision, String method) {
        Student student=lock(id);
        var guardian=guardians.findByStudentIdAndPosition(id, (short) 1).orElseThrow(() -> new ResponseStatusException(BAD_REQUEST,"No guardian is recorded."));
        if (guardian.getRevision()==null || !guardian.getRevision().equals(revision)) throw new ResponseStatusException(CONFLICT,"Guardian details changed. Reload before confirming.");
        if (method==null || !METHODS.contains(method))
            throw new ResponseStatusException(BAD_REQUEST,"Choose a guardian confirmation method.");
        if (guardian.getEmailVerifiedAt()==null || guardian.getSignupConsentedAt()==null)
            throw new ResponseStatusException(CONFLICT,"The guardian must first verify their email and give signup permission.");
        confirmRelationship(guardian,admin,method); student.touchProfile(); em.flush();
        return response(student);
    }
    Student lock(UUID id) {
        // Inspection can have loaded an earlier student version. Lock while refreshing it.
        Student student=em.find(Student.class,id);
        if (student==null) throw new ResponseStatusException(NOT_FOUND,"Student not found.");
        em.refresh(student,LockModeType.PESSIMISTIC_WRITE);
        guardians.findByStudentIdOrderByPosition(id).forEach(em::refresh);
        requireActive(student); return student;
    }
    private Student find(UUID id) {
        Student student=students.findById(id).orElseThrow(() -> new ResponseStatusException(NOT_FOUND,"Student not found."));
        guardians.findByStudentIdOrderByPosition(id).forEach(em::refresh);
        requireActive(student); return student;
    }
    private void requireActive(Student student) {
        if (!"ACTIVE".equals(student.getStatus()) || "REJECTED".equals(student.getApprovalStatus()))
            throw new ResponseStatusException(FORBIDDEN,"This account cannot change its registration.");
    }
    private StudentProfileResponse response(Student s) {
        var views=guardians.findByStudentIdOrderByPosition(s.getId()).stream().map(g -> {
            boolean main=g.getPosition()==1;
            return new StudentProfileResponse.Guardian(g.getPosition(),g.getName(),g.getRelationship(),g.getEmail(),g.getPhone(),
                    g.needsCompletion(),main?g.getEmailVerifiedAt():null,main?g.getSignupConsentedAt():null,
                    main?g.getRelationshipConfirmedAt():null,main?g.getRevision():null);
        }).toList();
        return new StudentProfileResponse(s.getId(),s.getStudentNumber(),s.getFullName(),s.getUniversityEmail(),
            s.getDateOfBirth(),s.getSchoolName(),s.getAddress(),s.getPhone(),s.getContactEmail(),s.getVersion(),
            s.isSignupChecksRequired(),s.getEmailVerifiedAt(),views);
    }
    private static String clean(String value) { return value==null?"":value.trim(); }
}
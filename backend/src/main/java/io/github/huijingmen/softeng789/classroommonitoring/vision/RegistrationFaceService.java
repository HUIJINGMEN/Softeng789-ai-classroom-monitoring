package io.github.huijingmen.softeng789.classroommonitoring.vision;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import io.github.huijingmen.softeng789.classroommonitoring.dto.RegisterStudentRequest;
import io.github.huijingmen.softeng789.classroommonitoring.entity.Student;
import io.github.huijingmen.softeng789.classroommonitoring.service.FaceCaptureMetadataCodec;
import io.github.huijingmen.softeng789.classroommonitoring.service.ImageUploadService;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.function.Supplier;
import io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks.*;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class RegistrationFaceService {
    public static final String NOTICE = "registration-adult-pilot-cares-v1";
    /** Also discloses the encrypted local backup template kept when `cv.fallback-provider=local`. */
    public static final String BACKUP_NOTICE = "registration-adult-pilot-cares-backup-v1";
    public static final String VISUAL_API_NOTICE = "registration-adult-pilot-visual-api-v1";
    private static final List<String> POSES = List.of("front", "slight_left", "left", "slight_right", "right", "chin_up", "chin_down");
    private final RegistrationFaceRepository rows;
    private final FaceProfileRepository profiles;
    private final VisionService vision;
    private final VisionGateway gateway;
    private final VisionCrypto crypto;
    private final FaceCaptureMetadataCodec metadata;
    private final ImageUploadService images;
    private final ObjectMapper json;
    private final EntityManager em;
    private final VisionProviderPolicy provider;

    private final GuardianFacePolicy facePolicy;
    private final SignupConsentPolicy signup;
    private final TransactionTemplate tx;
    public RegistrationFaceService(RegistrationFaceRepository rows, FaceProfileRepository profiles,
            VisionService vision, VisionGateway gateway, VisionCrypto crypto, FaceCaptureMetadataCodec metadata,
            ImageUploadService images, ObjectMapper json, EntityManager em, VisionProviderPolicy provider,
            GuardianFacePolicy facePolicy, SignupConsentPolicy signup, TransactionTemplate tx) {
        this.facePolicy=facePolicy; this.signup=signup; this.tx=tx;
        this.rows = rows; this.profiles = profiles; this.vision = vision; this.gateway = gateway;
        this.crypto = crypto; this.metadata = metadata; this.images = images; this.json = json; this.em = em;
        this.provider = provider;
    }

    /** The registration notice a student accepts now. */
    public String notice() {
        if (usesVisualApi()) return VISUAL_API_NOTICE;
        return provider.hasLocalBackup() ? BACKUP_NOTICE : NOTICE;
    }

    private boolean usesVisualApi() { return VisionProviderPolicy.OPENVINO.equals(provider.provider()); }

    String capturePose(String requested) {
        if (!usesVisualApi()) return null;
        if (requested == null || !POSES.contains(requested))
            throw new ResponseStatusException(BAD_REQUEST, "Choose one of the seven registration poses.");
        return requested;
    }

    public record Prepared(String mode, String payload, Instant submittedAt) {}
    public record Summary(String attendanceMode, String faceReviewState, boolean captureAllowed, String faceSetup) {}
    public record Review(String attendanceMode, String state, Instant expiresAt, List<String> photos, String photoRevision) {}

    /** No account/class writes or DB transaction during image validation and inference. */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public Prepared prepare(RegisterStudentRequest request, String captureMetadata, List<MultipartFile> captures,
            boolean minor, boolean claim) {
        String mode = request.attendanceMode();
        if ("MANUAL".equals(mode)) {
            if (!claim && !minor)
                throw new ResponseStatusException(BAD_REQUEST,"If you do not want face recognition, ask the school. It creates your account with manual attendance.");
            if ((!claim && facePolicy.minorsEnabled()) || request.consentGiven() || captures != null && !captures.isEmpty())
                throw new ResponseStatusException(BAD_REQUEST,"Manual attendance is unavailable for this selection.");
            return new Prepared(mode,null,Instant.now());
        }
        if (minor) {
            if (!"FACE_LATER".equals(mode) || !facePolicy.minorsEnabled() || !request.consentGiven()
                    || !Boolean.FALSE.equals(request.adultConfirmed()) || !facePolicy.minorNotice().equals(request.noticeVersion())
                    || captures!=null && !captures.isEmpty())
                throw new ResponseStatusException(BAD_REQUEST,"Check the current minor face notice and consent. Do not submit photos at signup.");
            return new Prepared(mode,null,Instant.now());
        }
        if (!"FACE".equals(mode) || !request.consentGiven() || !Boolean.TRUE.equals(request.adultConfirmed())
                || !notice().equals(request.noticeVersion()))
            throw new ResponseStatusException(BAD_REQUEST,"Read the current registration notice and confirm adult consent.");
        gateway.requireEnabled();
        return preparePhotos(captureMetadata,captures);
    }

    private Prepared preparePhotos(String captureMetadata,List<MultipartFile> captures) {
        if (captures == null || captures.size() != 7 || captures.stream().mapToLong(MultipartFile::getSize).sum() > 7 * 1024 * 1024)
            throw new ResponseStatusException(BAD_REQUEST, "Seven webcam captures totaling at most 7 MB are required.");
        var entries = metadata.parseRequired(captureMetadata);
        if (entries == null || entries.size() != 7 || entries.stream().anyMatch(Objects::isNull)
                || !entries.stream().map(e -> e.pose()).toList().equals(POSES))
            throw new ResponseStatusException(BAD_REQUEST, "Complete all seven distinct capture prompts.");
        List<byte[]> normalized = captures.stream().map(images::normaliseToJpeg).toList();
        vision.checkImages(normalized);
        JsonNode result = vision.infer(() -> usesVisualApi() ? gateway.enrollRegistration(normalized) : gateway.enroll(normalized));
        if (result!=null && result.path("qualityPassed").isBoolean() && !result.path("qualityPassed").asBoolean())
            throw new ResponseStatusException(BAD_REQUEST,"Photo quality check failed. Retake the seven photos.");
        vision.validateEnrollment(result);
        var payload = json.createObjectNode();
        payload.set("enrollment", result);
        var photos = payload.putArray("photos");
        normalized.forEach(b -> photos.add("data:image/jpeg;base64," + Base64.getEncoder().encodeToString(b)));
        return new Prepared("FACE", payload.toString(), Instant.now());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void save(UUID studentId, Prepared prepared) {
        // A claimed roster record may have an older profile. New consent requires fresh approval.
        // AuthService records the new request consent after this withdrawal; do not restore old consent here.
        vision.withdrawFace(studentId,"STUDENT",studentId);
        // Withdrawal holds the student lock. A claim may replace an earlier completed review:
        // update that versioned row instead of persisting a second entity with the same ID.
        RegistrationFace row = rows.findById(studentId).orElseGet(RegistrationFace::new);
        row.reviewedAt = null; row.reviewedBy = null;
        row.noticeVersion = null; row.encryptedPayload = null;
        row.studentId = studentId; row.attendanceMode = prepared.mode(); row.state = "PENDING";
        row.submittedAt = prepared.submittedAt(); row.expiresAt = prepared.submittedAt().plus(7, ChronoUnit.DAYS);
        if (prepared.payload() != null) {
            row.noticeVersion = notice();
            row.encryptedPayload = crypto.encrypt("registration:" + studentId, prepared.payload());
        }
        rows.save(row);
    }

    @Transactional(readOnly = true)
    public Summary summary(UUID id) {
        var r=rows.findById(id).orElse(null);
        if(r==null) return new Summary("MANUAL","NOT_REQUESTED",false,"NONE");
        boolean allowed=captureAllowed(id,r);
        String state=effectiveState(r);
        String setup=switch(r.attendanceMode) {
            case "MANUAL" -> "NONE";
            case "FACE_LATER" -> allowed?"READY_TO_CAPTURE":"AWAITING_GUARDIAN";
            case "FACE" -> "EXPIRED".equals(state) ? "PHOTOS_EXPIRED" : "PENDING".equals(state) ? "PHOTOS_PENDING" : "NONE";
            default -> "NONE"; // Invalid mode remains visible in attendanceMode and cannot be approved.
        };
        return new Summary(r.attendanceMode,state,allowed,setup);
    }

    private boolean captureAllowed(UUID id,RegistrationFace r) {
        if (r==null) return false;
        var student=em.find(Student.class,id);
        if (student==null || !"ACTIVE".equals(student.getStatus()) || !"PENDING".equals(student.getApprovalStatus())) return false;
        if (!facePolicy.minor(id))
            return "FACE".equals(r.attendanceMode) && "EXPIRED".equals(effectiveState(r));
        return ("FACE_LATER".equals(r.attendanceMode) || "FACE".equals(r.attendanceMode)
                && facePolicy.minorNotice().equals(r.noticeVersion)
                && Set.of("PENDING","EXPIRED").contains(effectiveState(r))) && signup.captureConsented(id);
    }
    private record Binding(long revision,UUID guardianRevision,String withdrawalState,boolean minor) {}
    private Binding captureBinding(UUID id) {
        lockStudent(id);
        var r=rows.findById(id).orElse(null); if(r!=null) em.refresh(r);
        if(!captureAllowed(id,r)) throw new ResponseStatusException(CONFLICT,"Current student and guardian consent is required before capture.");
        var guardian=facePolicy.mainGuardian(id);
        if (guardian!=null) em.refresh(guardian);
        UUID revision=guardian==null ? null : guardian.getRevision();
        return new Binding(r.version,revision,facePolicy.binding(id,revision),facePolicy.minor(id));
    }
    /** Inference runs without a DB transaction; publication rechecks the locked consent snapshot. */
    @Transactional(propagation=Propagation.NOT_SUPPORTED)
    public <T> T withCapturePermission(UUID id,Supplier<T> action) {
        Binding binding=tx.execute(s -> captureBinding(id));
        T result=action.get();
        tx.executeWithoutResult(s -> {
            if(!binding.equals(captureBinding(id))) throw new ResponseStatusException(CONFLICT,"Consent or registration changed during capture.");
        });
        return result;
    }
    @Transactional(propagation=Propagation.NOT_SUPPORTED)
    public Summary submitCaptures(UUID id,Boolean consentGiven,String noticeVersion,Boolean adultConfirmed,
            String captureMetadata,List<MultipartFile> captures) {
        Binding binding=tx.execute(s -> captureBinding(id));
        if (!Boolean.TRUE.equals(consentGiven) || binding.minor()==Boolean.TRUE.equals(adultConfirmed)
                || !(binding.minor()?facePolicy.minorNotice():notice()).equals(noticeVersion))
            throw new ResponseStatusException(BAD_REQUEST,"Confirm consent under the current face notice before submitting captures.");
        gateway.requireEnabled();
        Prepared prepared;
        try { prepared=preparePhotos(captureMetadata,captures); }
        catch(ResponseStatusException error) {
            if(error.getStatusCode().value()==413 || error.getStatusCode().value()==422)
                throw new ResponseStatusException(BAD_REQUEST,"Use seven valid photos within the capture limits.");
            throw error;
        }
        return tx.execute(s -> {
            if(!binding.equals(captureBinding(id))) throw new ResponseStatusException(CONFLICT,"Consent or registration changed during capture.");
            var r=rows.findById(id).orElseThrow();
            // Replacing still-current photos must not restart their retention window.
            boolean retainExpiry="FACE".equals(r.attendanceMode) && "PENDING".equals(effectiveState(r))
                    && r.encryptedPayload!=null;
            r.attendanceMode="FACE"; r.noticeVersion=noticeVersion; r.state="PENDING";
            r.submittedAt=prepared.submittedAt();
            if(!retainExpiry) r.expiresAt=r.submittedAt.plus(7,ChronoUnit.DAYS);
            r.encryptedPayload=crypto.encrypt("registration:"+id,prepared.payload());
            r.reviewedAt=null; r.reviewedBy=null; rows.saveAndFlush(r);
            em.find(Student.class,id).setConsentGiven(true);
            return summary(id);
        });
    }

    @Transactional(readOnly = true)
    public Review review(UUID id) {
        Student student = em.find(Student.class, id);
        if (student == null || !"PENDING".equals(student.getApprovalStatus()))
            throw new ResponseStatusException(NOT_FOUND, "Pending registration not found.");
        RegistrationFace row = rows.findById(id).orElse(null);
        if (row == null) return new Review("MANUAL", "NOT_REQUESTED", null, List.of(), null);
        List<String> photos = new ArrayList<>();
        if ("FACE".equals(row.attendanceMode) && "PENDING".equals(effectiveState(row)) && row.encryptedPayload != null)
            payload(row).path("photos").forEach(n -> photos.add(n.asText()));
        return new Review(row.attendanceMode, effectiveState(row), row.expiresAt, photos, photos.isEmpty() ? null : row.version.toString());
    }

    /** Called inside the account decision transaction; the same lock serializes expiry and rejection. */
    @Transactional(propagation = Propagation.MANDATORY)
    public Student lockStudent(UUID id) {
        Student student = em.find(Student.class, id);
        if (student == null) throw new ResponseStatusException(NOT_FOUND, "Student not found.");
        em.refresh(student,LockModeType.PESSIMISTIC_WRITE);
        return student;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void approveReviewed(UUID id,UUID admin,boolean facePhotosApproved,String photoRevision) {
        var row=rows.findById(id).orElse(null);
        if (row!=null) em.refresh(row);
        if (!facePhotosApproved) {
            vision.withdrawFace(id,"ADMIN_MANUAL_APPROVAL",admin);
            if (row==null) return;
        } else {
            if (row==null || !row.version.toString().equals(photoRevision))
                throw new ResponseStatusException(CONFLICT,"The face photos changed after they were loaded. Reload and review them again.");
            if (!"FACE".equals(row.attendanceMode) || !"PENDING".equals(effectiveState(row)) || row.encryptedPayload==null)
                throw new ResponseStatusException(CONFLICT,"Seven current pending photos are required for face approval.");
            if (facePolicy.minor(id) && !signup.captureConsented(id))
                throw new ResponseStatusException(CONFLICT,"Current student and guardian face consents are required.");
            gateway.requireEnabled();
            var stored=payload(row);
            if (!stored.path("photos").isArray() || stored.path("photos").size()!=7)
                throw new ResponseStatusException(CONFLICT,"Seven current pending photos are required for face approval.");
            JsonNode result = stored.path("enrollment");
            if (!facePolicy.eligible(id,row.noticeVersion,result.path("modelVersion").asText()))
                throw new ResponseStatusException(CONFLICT,"The current face notices are required before approval.");
            vision.validateEnrollment(result);
            FaceProfile profile = profiles.findById(id).orElseGet(FaceProfile::new);
            profile.studentId = id; profile.revision = UUID.randomUUID();
            profile.consentAt = row.submittedAt; profile.expiresAt = row.submittedAt.plus(30, ChronoUnit.DAYS);
            profile.revokedAt = null; profile.noticeVersion = row.noticeVersion;
            profile.encryptedTemplates = crypto.encrypt("template:" + id, result.path("templates").toString());
            profile.modelVersion = result.path("modelVersion").asText(); profile.enrolledBy = admin; profile.enrolledAt = Instant.now();
            profiles.save(profile);
        }
        row.state = "APPROVED"; row.reviewedBy = admin; row.reviewedAt = Instant.now(); row.encryptedPayload = null;
        rows.save(row);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void reject(UUID id) {
        rows.findById(id).ifPresent(row -> { row.encryptedPayload = null; row.state = "REJECTED"; row.reviewedAt = Instant.now(); rows.save(row); });
    }

    @Transactional(propagation=Propagation.MANDATORY)
    public void guardianChanged(UUID id) {
        vision.withdrawFace(id,"GUARDIAN_CHANGED",null);
    }

    @Transactional
    public void useManual(UUID id) {
        Student student = lockStudent(id);
        if (!"PENDING".equals(student.getApprovalStatus())) throw new ResponseStatusException(CONFLICT, "Registration is no longer pending.");
        vision.withdrawFace(id,"STUDENT",id);
    }

    @Scheduled(fixedDelay = 60000)
    @Transactional
    public void purge() {
        for (RegistrationFace row : rows.findByStateAndExpiresAtBefore("PENDING", Instant.now())) {
            if (!"FACE".equals(row.attendanceMode)) continue;
            lockStudent(row.studentId); em.refresh(row);
            if ("EXPIRED".equals(effectiveState(row))) { row.encryptedPayload = null; row.state = "EXPIRED"; rows.save(row); }
        }
    }
    private String effectiveState(RegistrationFace row) {
        return "FACE".equals(row.attendanceMode) && "PENDING".equals(row.state) && !row.expiresAt.isAfter(Instant.now()) ? "EXPIRED" : row.state;
    }
    private JsonNode payload(RegistrationFace row) {
        try { return json.readTree(crypto.decrypt("registration:" + row.studentId, row.encryptedPayload)); }
        catch (Exception e) { throw new ResponseStatusException(CONFLICT, "Registration photos are unavailable. Switch to manual attendance."); }
    }
}

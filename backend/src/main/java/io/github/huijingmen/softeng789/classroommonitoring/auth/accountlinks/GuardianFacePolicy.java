package io.github.huijingmen.softeng789.classroommonitoring.auth.accountlinks;

import io.github.huijingmen.softeng789.classroommonitoring.entity.*;
import io.github.huijingmen.softeng789.classroommonitoring.vision.*;
import io.github.huijingmen.softeng789.classroommonitoring.service.SessionClock;
import jakarta.persistence.EntityManager;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Age, provider coverage and independent guardian permission, shared by every face-use path. */
@Component
public class GuardianFacePolicy {
    public static final String MINOR_LOCAL = "minor-face-local-v1";
    public static final String MINOR_CARES = "minor-face-cares-v1";
    public static final String MINOR_BACKUP = "minor-face-cares-backup-v1";
    public static final String GUARDIAN_LOCAL = "guardian-face-local-v1";
    public static final String GUARDIAN_CARES = "guardian-face-cares-v1";
    public static final String GUARDIAN_BACKUP = "guardian-face-cares-backup-v1";
    public static final String WITHDRAWAL_NOTICE = "guardian-face-withdrawal-v1";
    private final EntityManager em;
    private final VisionProviderPolicy provider;
    private final boolean minorsEnabled;
    public GuardianFacePolicy(EntityManager em, VisionProviderPolicy provider,
            @Value("${app.vision.minor-face-enabled:false}") boolean minorsEnabled) {
        this.em=em; this.provider=provider; this.minorsEnabled=minorsEnabled;
    }
    public boolean minorsEnabled() {
        return minorsEnabled && !VisionProviderPolicy.OPENVINO.equals(provider.provider());
    }
    public boolean minor(UUID id) {
        var student=em.find(Student.class,id);
        return student!=null && minor(student.getDateOfBirth(), LocalDate.now(SessionClock.AUCKLAND));
    }
    static boolean minor(LocalDate birth, LocalDate today) {
        return birth!=null && birth.plusYears(18).isAfter(today);
    }
    public String ownNotice(UUID id) {
        return minor(id) ? minorNotice() : provider.hasLocalBackup() ? VisionService.BACKUP_NOTICE : VisionService.NOTICE;
    }
    public String minorNotice() { return !provider.isCares() ? MINOR_LOCAL : provider.hasLocalBackup() ? MINOR_BACKUP : MINOR_CARES; }
    public String guardianNotice() { return !provider.isCares() ? GUARDIAN_LOCAL : provider.hasLocalBackup() ? GUARDIAN_BACKUP : GUARDIAN_CARES; }
    public String providerName() { return provider.provider(); }
    public boolean localBackup() { return provider.hasLocalBackup(); }
    private boolean noticeMatches(String notice, String local, String cares, String backup) {
        return !provider.isCares() ? local.equals(notice)
                : cares.equals(notice) || provider.hasLocalBackup() && backup.equals(notice);
    }
    private boolean covers(String model, String notice, String backup) {
        return model==null || provider.supports(model)
                && (!provider.hasLocalBackup() || VisionProviderPolicy.CARES_VERSION.equals(model) || backup.equals(notice));
    }
    public boolean ownNoticeMatches(UUID id, String notice) {
        return ownNoticeMatches(minor(id),notice);
    }
    private boolean ownNoticeMatches(boolean minor,String notice) {
        if (minor) return noticeMatches(notice,MINOR_LOCAL,MINOR_CARES,MINOR_BACKUP);
        if (notice!=null && (notice.startsWith("minor-face-") || notice.startsWith("guardian-face-"))) return false;
        // Keep upstream's legacy adult/local compatibility and CARES registration notices.
        return !provider.isCares() || VisionService.NOTICE.equals(notice) || RegistrationFaceService.NOTICE.equals(notice)
                || provider.hasLocalBackup() && adultBackup(notice);
    }
    public boolean ownCovers(UUID id, String notice, String model) {
        return ownCovers(minor(id),notice,model);
    }
    private boolean ownCovers(boolean minor,String notice,String model) {
        if (!ownNoticeMatches(minor,notice)) return false;
        if (minor) return covers(model,notice,MINOR_BACKUP);
        return model==null || provider.supports(model)
                && (!provider.hasLocalBackup() || VisionProviderPolicy.CARES_VERSION.equals(model) || adultBackup(notice));
    }
    private boolean adultBackup(String notice) {
        return VisionService.BACKUP_NOTICE.equals(notice) || RegistrationFaceService.BACKUP_NOTICE.equals(notice);
    }
    public boolean enrollmentNotice(UUID id,String notice) {
        return ownNoticeMatches(id,notice) && (!provider.hasLocalBackup()
                || (minor(id) ? MINOR_BACKUP.equals(notice) : adultBackup(notice)));
    }
    public StudentGuardian mainGuardian(UUID id) {
        return em.createQuery("select g from StudentGuardian g where g.studentId=:id and g.position=1",StudentGuardian.class)
                .setParameter("id",id).getResultList().stream().findFirst().orElse(null);
    }
    public boolean linkReady(UUID id) {
        var g=mainGuardian(id);
        return minor(id) && g!=null && g.getRevision()!=null && g.getEmailVerifiedAt()!=null
                && g.getRelationshipConfirmedAt()!=null;
    }
    public boolean guardianActive(UUID id,String model) {
        if (!linkReady(id)) return false;
        return currentGuardianNotices(id).stream()
                .anyMatch(n -> noticeMatches(n,GUARDIAN_LOCAL,GUARDIAN_CARES,GUARDIAN_BACKUP) && covers(model,n,GUARDIAN_BACKUP));
    }
    private List<String> currentGuardianNotices(UUID id) {
        return em.createQuery("select c.noticeVersion from GuardianFaceConsent c, StudentGuardian g "
                +"where c.studentId=:id and g.studentId=c.studentId and g.position=1 "
                +"and c.guardianRevision=g.revision and c.grantedAt is not null and c.withdrawnAt is null",String.class)
                .setParameter("id",id).getResultList();
    }
    /** Retention depends on permission, not on temporarily available providers or features. */
    public boolean enrollmentPermissionEnded(UUID id,String enrollmentNotice) {
        boolean minorEnrollment = enrollmentNotice != null && enrollmentNotice.startsWith("minor-face-");
        if (minor(id) != minorEnrollment) return true;
        if (!minorEnrollment) return false;
        return !linkReady(id) || currentGuardianNotices(id).isEmpty();
    }
    public boolean eligible(UUID id,String notice,String model) {
        return eligible(id,minor(id),notice,model);
    }
    /** Scalar roster/kiosk queries already have DOB; do not load a Student for each candidate. */
    public boolean eligible(UUID id,LocalDate birth,String notice,String model) {
        return eligible(id,minor(birth,LocalDate.now(SessionClock.AUCKLAND)),notice,model);
    }
    private boolean eligible(UUID id,boolean minor,String notice,String model) {
        return ownCovers(minor,notice,model) && (!minor || minorsEnabled() && guardianActive(id,model));
    }
    /** Called under the student lock, including a withdrawal before any consent/profile exists. */
    public void invalidateGrantLinks(UUID id) {
        em.createQuery("update AccountLink l set l.state='DISCARDED', l.version=l.version+1 "
                +"where l.subjectId=:id and l.purpose=:purpose and l.state in ('REQUESTED','DISPATCHED')")
                .setParameter("id",id).setParameter("purpose",AccountLinkPurpose.GUARDIAN_FACE_CONSENT).executeUpdate();
    }
    /** All currently listed guardians can reduce processing, regardless of verification/position. */
    public List<UUID> mailbox(String email) {
        return em.createQuery("select distinct g.studentId from StudentGuardian g where lower(trim(g.email))=:email",UUID.class)
                .setParameter("email",email.trim().toLowerCase(Locale.ROOT)).getResultList().stream().sorted().toList();
    }
    public String mailboxBinding(String email) {
        var ids=mailbox(email);
        return ids.isEmpty() ? null : AccountLinkSecrets.digest(WITHDRAWAL_NOTICE+ids.toString());
    }
    public String binding(UUID id, UUID guardianRevision) {
        var revisions=em.createQuery("select p.revision from FaceProfile p where p.studentId=:id",UUID.class)
                .setParameter("id",id).getResultList();
        long withdrawals=em.createQuery("select count(c) from GuardianFaceConsent c where c.studentId=:id and c.withdrawnAt is not null",Long.class)
                .setParameter("id",id).getSingleResult();
        return AccountLinkSecrets.digest(guardianRevision+":"+guardianNotice()+":"+withdrawals+":"
                +(revisions.isEmpty()?"NONE":revisions.getFirst()));
    }
}

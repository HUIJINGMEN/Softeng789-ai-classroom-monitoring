package io.github.huijingmen.softeng789.classroommonitoring.billing.service;

import io.github.huijingmen.softeng789.classroommonitoring.billing.domain.CoursePurchaseMode;
import io.github.huijingmen.softeng789.classroommonitoring.billing.domain.InvoiceStatus;
import io.github.huijingmen.softeng789.classroommonitoring.billing.domain.LearningEntitlementStatus;
import io.github.huijingmen.softeng789.classroommonitoring.billing.domain.LessonCredit;
import io.github.huijingmen.softeng789.classroommonitoring.billing.domain.LessonCreditStatus;
import io.github.huijingmen.softeng789.classroommonitoring.billing.domain.LessonPaymentCoverage;
import io.github.huijingmen.softeng789.classroommonitoring.billing.domain.ManualPaymentStatus;
import io.github.huijingmen.softeng789.classroommonitoring.billing.domain.StudentInvoice;
import io.github.huijingmen.softeng789.classroommonitoring.billing.domain.StudentLearningEntitlement;
import io.github.huijingmen.softeng789.classroommonitoring.billing.repository.ManualPaymentSubmissionRepository;
import io.github.huijingmen.softeng789.classroommonitoring.billing.repository.StudentLearningEntitlementRepository;
import io.github.huijingmen.softeng789.classroommonitoring.entity.ClassroomSession;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;

@Service
public class LessonPaymentCoverageService {
    private final StudentLearningEntitlementRepository entitlements;
    private final ManualPaymentSubmissionRepository submissions;

    public LessonPaymentCoverageService(
            StudentLearningEntitlementRepository entitlements,
            ManualPaymentSubmissionRepository submissions
    ) {
        this.entitlements = entitlements;
        this.submissions = submissions;
    }

    public Snapshot load(UUID studentId, List<LessonCredit> credits) {
        Map<UUID, List<StudentLearningEntitlement>> byOffering =
                entitlements.findByStudent_IdIn(List.of(studentId)).stream()
                        .filter(item -> item.getPurchaseMode() != CoursePurchaseMode.LESSON_PACKAGE)
                        .filter(item -> item.getStatus() != LearningEntitlementStatus.CANCELLED
                                && item.getStatus() != LearningEntitlementStatus.EXPIRED)
                        .filter(item -> item.getInvoice() != null)
                        .collect(Collectors.groupingBy(item -> item.getCourseOffering().getId()));
        Set<UUID> underReview = submissions
                .findByInvoice_Student_IdInAndStatusOrderBySubmittedAtAsc(List.of(studentId), ManualPaymentStatus.PENDING)
                .stream().map(item -> item.getInvoice().getId()).collect(Collectors.toUnmodifiableSet());
        Map<UUID, LessonPaymentCoverage> packageCoverage = new HashMap<>();
        for (LessonCredit credit : credits) {
            boolean eligible = switch (credit.getStatus()) {
                case EXPIRED, VOID -> false;
                default -> true;
            };
            if (!eligible) continue;
            LessonPaymentCoverage coverage = invoiceCoverage(
                    credit.getSessionPackage().getInvoice(),
                    credit.getStatus() != LessonCreditStatus.PENDING_PAYMENT,
                    underReview
            );
            if (credit.getOriginalSession() != null) {
                packageCoverage.merge(credit.getOriginalSession().getId(), coverage, LessonPaymentCoverageService::prefer);
            }
            if (credit.getCurrentSession() != null) {
                packageCoverage.merge(credit.getCurrentSession().getId(), coverage, LessonPaymentCoverageService::prefer);
            }
        }
        return new Snapshot(byOffering, underReview, packageCoverage);
    }

    public static final class Snapshot {
        private final Map<UUID, List<StudentLearningEntitlement>> byOffering;
        private final Set<UUID> underReview;
        private final Map<UUID, LessonPaymentCoverage> packageCoverage;

        private Snapshot(
                Map<UUID, List<StudentLearningEntitlement>> byOffering,
                Set<UUID> underReview,
                Map<UUID, LessonPaymentCoverage> packageCoverage
        ) {
            this.byOffering = byOffering;
            this.underReview = underReview;
            this.packageCoverage = packageCoverage;
        }

        public LessonPaymentCoverage forLesson(ClassroomSession session) {
            if (session.getStatus() == ClassroomSession.SessionStatus.CANCELLED) {
                return LessonPaymentCoverage.NOT_REQUIRED;
            }
            LessonPaymentCoverage result = packageCoverage.getOrDefault(session.getId(), LessonPaymentCoverage.NOT_COVERED);
            for (StudentLearningEntitlement item : byOffering.getOrDefault(session.getCourseOffering().getId(), List.of())) {
                if (!LessonEntitlementScope.matches(item, session)) continue;
                boolean activated = item.getStatus() == LearningEntitlementStatus.ACTIVE
                        || item.getStatus() == LearningEntitlementStatus.COMPLETED;
                result = prefer(result, invoiceCoverage(item.getInvoice(), activated, underReview));
            }
            return result;
        }
    }

    private static LessonPaymentCoverage invoiceCoverage(StudentInvoice invoice, boolean activated, Set<UUID> underReview) {
        if (invoice.getStatus() == InvoiceStatus.PAID && activated) return LessonPaymentCoverage.COVERED;
        if (!invoice.getStatus().isOpen()) return LessonPaymentCoverage.NOT_COVERED;
        return underReview.contains(invoice.getId())
                ? LessonPaymentCoverage.PAYMENT_UNDER_REVIEW
                : LessonPaymentCoverage.PAYMENT_DUE;
    }

    private static LessonPaymentCoverage prefer(LessonPaymentCoverage left, LessonPaymentCoverage right) {
        if (left == LessonPaymentCoverage.COVERED || right == LessonPaymentCoverage.COVERED) {
            return LessonPaymentCoverage.COVERED;
        }
        if (left == LessonPaymentCoverage.PAYMENT_UNDER_REVIEW || right == LessonPaymentCoverage.PAYMENT_UNDER_REVIEW) {
            return LessonPaymentCoverage.PAYMENT_UNDER_REVIEW;
        }
        return left == LessonPaymentCoverage.PAYMENT_DUE ? left : right;
    }
}

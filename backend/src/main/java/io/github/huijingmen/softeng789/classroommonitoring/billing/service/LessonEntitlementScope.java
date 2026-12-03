package io.github.huijingmen.softeng789.classroommonitoring.billing.service;

import io.github.huijingmen.softeng789.classroommonitoring.billing.domain.StudentLearningEntitlement;
import io.github.huijingmen.softeng789.classroommonitoring.entity.ClassroomSession;

final class LessonEntitlementScope {
    private LessonEntitlementScope() {
    }

    static boolean matches(StudentLearningEntitlement entitlement, ClassroomSession session) {
        if (!entitlement.getCourseOffering().getId().equals(session.getCourseOffering().getId())) return false;
        return switch (entitlement.getPurchaseMode()) {
            case PAY_PER_LESSON -> entitlement.getClassroomSession() != null
                    && entitlement.getClassroomSession().getId().equals(session.getId());
            case COURSE_ENROLMENT, MEMBERSHIP ->
                    (entitlement.getValidFrom() == null || !session.getDate().isBefore(entitlement.getValidFrom()))
                    && (entitlement.getValidTo() == null || !session.getDate().isAfter(entitlement.getValidTo()));
            // Package scope is determined by individual credit allocations, never the package dates alone.
            case LESSON_PACKAGE -> false;
        };
    }
}
